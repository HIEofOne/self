/**
 * Listening on this phone during an encounter (Documentation/Blinded_Notary_Spec.md §4.4): the microphone's audio as 16 kHz PCM, streamed straight to the speech service at the address MAIA gave (with a short-lived token), and each finished turn split into statements by voice.
 *
 * Nothing is recorded: the audio goes out in 100 ms pieces and is gone. The
 * screen is kept awake while listening, because a phone's browser stops the
 * microphone when the screen turns off or the page is put away.
 */

export interface HeardStatement { text: string; voice: string | null }
export type EndReason = 'stopped' | 'closed' | 'quiet' | 'hidden' | 'error';
export interface ListenerEvents {
  /** The turn being spoken now, not yet final. */
  partial?: (text: string, voice: string | null) => void;
  /** Finished statements, in order. */
  statements?: (items: HeardStatement[]) => void;
  /** The stream is open and audio is flowing. */
  started?: () => void;
  ended?: (reason: EndReason, detail?: string) => void;
}

interface Word { text?: string; speaker?: string; word_is_final?: boolean }
export interface Turn { transcript?: string; end_of_turn?: boolean; speaker_label?: string; words?: Word[] }

/** A voice label the service gave ("A", "B"); "UNKNOWN" (a turn under a second) is no voice. */
export const voiceOf = (v: unknown): string | null => (typeof v === 'string' && /^[A-Z]{1,2}$/.test(v) ? v : null);

/**
 * A finished turn as statements: one per run of words in the same voice
 * (a turn can change speaker part way), or the whole formatted turn when
 * one voice said it all.
 */
export function splitTurn(turn: Turn): HeardStatement[] {
  const whole = String(turn.transcript || '').replace(/\s+/g, ' ').trim();
  const words = (turn.words || []).filter((w) => w && w.word_is_final !== false && String(w.text || '').trim());
  const voiceOfWord = (w: Word) => voiceOf(w.speaker) ?? voiceOf(turn.speaker_label);
  const voices = new Set(words.map(voiceOfWord));
  if (voices.size <= 1) return whole ? [{ text: whole, voice: words.length ? voiceOfWord(words[0]) : voiceOf(turn.speaker_label) }] : [];
  const out: HeardStatement[] = [];
  for (const w of words) {
    const v = voiceOfWord(w);
    const last = out[out.length - 1];
    if (last && last.voice === v) last.text += ` ${String(w.text).trim()}`;
    else out.push({ text: String(w.text).trim(), voice: v });
  }
  return out.filter((s) => s.text);
}

const WORKLET = `
class MaiaPcm extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && ch.length) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor('maia-pcm', MaiaPcm);
`;

/** Float samples at `from` Hz as 16-bit PCM at `to` Hz, by linear interpolation; what is left over waits for the next piece. */
export class Resampler {
  private carry = new Float32Array(0);
  private pos = 0;
  constructor(private from: number, private to: number) {}
  push(input: Float32Array): Int16Array {
    const buf = new Float32Array(this.carry.length + input.length);
    buf.set(this.carry);
    buf.set(input, this.carry.length);
    const step = this.from / this.to;
    const out: number[] = [];
    while (this.pos + 1 < buf.length) {
      const i = Math.floor(this.pos);
      const s = Math.max(-1, Math.min(1, buf[i] + (buf[i + 1] - buf[i]) * (this.pos - i)));
      out.push(s < 0 ? s * 0x8000 : s * 0x7fff);
      this.pos += step;
    }
    const keep = Math.floor(this.pos);
    this.carry = buf.slice(keep);
    this.pos -= keep;
    return Int16Array.from(out);
  }
}

export class Listener {
  private ws: WebSocket | null = null;
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private node: AudioWorkletNode | null = null;
  private source: MediaStreamAudioSourceNode | null = null;
  private lock: { release: () => Promise<void> } | null = null;
  private resampler: Resampler | null = null;
  private pending: Int16Array[] = [];
  private pendingLen = 0;
  private done = false;
  private onVisibility = () => {
    if (document.visibilityState === 'hidden') this.finish('hidden');
    else void this.keepAwake();
  };

  private opening: Promise<void> | null = null;

  constructor(private events: ListenerEvents = {}, private sampleRate = 16000) {}

  /** What to tell, once MAIA knows which session this is. */
  on(events: ListenerEvents) { this.events = events; }

  /**
   * Open the microphone and the audio, from the tap itself. Call this
   * before anything is awaited in the tap's handler: a phone's browser
   * (WebKit, which every iPhone browser uses) asks for the microphone and
   * lets audio start only within the tap, and an await loses it.
   */
  open(): Promise<void> {
    if (this.opening) return this.opening;
    if (!navigator.mediaDevices?.getUserMedia) return (this.opening = Promise.reject(new Error('This browser can’t use the microphone.')));
    if (typeof AudioWorkletNode === 'undefined') return (this.opening = Promise.reject(new Error('This browser is too old to listen.')));
    // Both start now, synchronously; their promises are awaited later.
    const mic = navigator.mediaDevices.getUserMedia({
      audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true }
    });
    // The device's own rate: a microphone feeding a context at another rate fails in some browsers.
    // The Resampler brings it to the service's rate.
    this.ctx = new AudioContext();
    const resumed = this.ctx.resume().catch(() => undefined);
    this.opening = mic.then(async (stream) => {
      if (this.done) { stream.getTracks().forEach((tr) => tr.stop()); throw new Error('Listening stopped.'); }
      this.stream = stream;
      await resumed;
    });
    this.opening.catch(() => this.release());
    return this.opening;
  }

  /** Stream to the speech service at `url`, once the microphone is open (open() from the tap first). */
  async start(url: string) {
    await this.open();
    if (!this.ctx || !this.stream) throw new Error('Listening stopped.');
    if (this.ctx.state !== 'running') await this.ctx.resume();
    const blob = URL.createObjectURL(new Blob([WORKLET], { type: 'application/javascript' }));
    try { await this.ctx.audioWorklet.addModule(blob); } finally { URL.revokeObjectURL(blob); }
    this.source = this.ctx.createMediaStreamSource(this.stream);
    this.node = new AudioWorkletNode(this.ctx, 'maia-pcm');
    this.resampler = new Resampler(this.ctx.sampleRate, this.sampleRate);
    this.node.port.onmessage = (e: MessageEvent<Float32Array>) => this.onAudio(e.data);
    this.source.connect(this.node);
    await this.keepAwake();
    document.addEventListener('visibilitychange', this.onVisibility);

    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.binaryType = 'arraybuffer';
      this.ws = ws;
      let begun = false;
      ws.onmessage = (e) => {
        let m: { type?: string; error?: string } & Turn;
        try { m = JSON.parse(String(e.data)); } catch { return; }
        if (m.type === 'Begin') { begun = true; this.events.started?.(); resolve(); return; }
        if (m.type === 'Turn') {
          if (m.end_of_turn) {
            const items = splitTurn(m);
            if (items.length) this.events.statements?.(items);
            this.events.partial?.('', null);
          } else this.events.partial?.(String(m.transcript || ''), voiceOf(m.speaker_label));
          return;
        }
        if (m.type === 'Termination') { this.finish(this.done ? 'stopped' : 'quiet'); return; }
        if (m.error) this.finish('error', String(m.error));
      };
      ws.onerror = () => { if (!begun) reject(new Error('The speech service could not be reached.')); };
      ws.onclose = (e) => {
        if (!begun) { reject(new Error(e.reason || 'The speech service closed the connection.')); return; }
        this.finish(this.done ? 'stopped' : e.code === 1000 ? 'closed' : 'error', e.reason || undefined);
      };
    }).catch((e) => { this.release(); throw e; });
  }

  private onAudio(samples: Float32Array) {
    if (!this.resampler || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    const pcm = this.resampler.push(samples);
    this.pending.push(pcm);
    this.pendingLen += pcm.length;
    // 100 ms a piece (the service takes 20 ms to 1 s).
    if (this.pendingLen < this.sampleRate / 10) return;
    const chunk = new Int16Array(this.pendingLen);
    let o = 0;
    for (const p of this.pending) { chunk.set(p, o); o += p.length; }
    this.pending = [];
    this.pendingLen = 0;
    this.ws.send(chunk.buffer);
  }

  private async keepAwake() {
    try {
      const wl = (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock;
      if (wl && !this.lock) this.lock = await wl.request('screen');
    } catch { /* the screen may still turn off */ }
  }

  /** Stop listening: the service finishes the turn in progress, then closes. */
  stop() {
    if (this.done) return;
    this.done = true;
    try { this.ws?.send(JSON.stringify({ type: 'Terminate' })); } catch { /* closed already */ }
    this.stopAudio();
    // If the service doesn't close it soon, close it here.
    setTimeout(() => this.finish('stopped'), 3000);
  }

  private stopAudio() {
    try { this.source?.disconnect(); } catch { /* gone */ }
    try { this.node?.disconnect(); } catch { /* gone */ }
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
  }

  private ended = false;
  private finish(reason: EndReason, detail?: string) {
    if (this.ended) return;
    this.ended = true;
    this.done = true;
    this.release();
    this.events.ended?.(reason, detail);
  }

  /** Close the microphone without ever listening (the session couldn't start). */
  cancel() {
    this.done = true;
    this.ended = true;
    this.release();
  }

  private release() {
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.stopAudio();
    try { if (this.ws && this.ws.readyState <= WebSocket.OPEN) this.ws.close(1000); } catch { /* closed */ }
    this.ws = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    void this.lock?.release().catch(() => undefined);
    this.lock = null;
  }
}
