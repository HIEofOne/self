/**
 * The listening phone's own pieces (src/speech/listener.ts): a finished turn split into statements by voice, and the microphone's samples turned into 16 kHz PCM.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { splitTurn, voiceOf, Resampler, Listener, NO_AUDIO_MS, STUCK_BYTES } from '../src/speech/listener';

describe('a finished turn', () => {
  it('is one statement when one voice said it all, in its formatted words', () => {
    expect(splitTurn({
      transcript: 'What was her last A1c?', end_of_turn: true, speaker_label: 'A',
      words: [{ text: 'what', speaker: 'A' }, { text: 'was', speaker: 'A' }, { text: 'her', speaker: 'A' }, { text: 'last', speaker: 'A' }, { text: 'a1c', speaker: 'A' }]
    })).toEqual([{ text: 'What was her last A1c?', voice: 'A' }]);
  });

  it('is split where the speaker changes part way', () => {
    expect(splitTurn({
      transcript: 'Any chest pain? No, none.', end_of_turn: true, speaker_label: 'A',
      words: [{ text: 'Any', speaker: 'A' }, { text: 'chest', speaker: 'A' }, { text: 'pain?', speaker: 'A' }, { text: 'No,', speaker: 'B' }, { text: 'none.', speaker: 'B' }]
    })).toEqual([{ text: 'Any chest pain?', voice: 'A' }, { text: 'No, none.', voice: 'B' }]);
  });

  it('has no voice when the service couldn\'t tell, and nothing when nothing was said', () => {
    expect(splitTurn({ transcript: 'Okay.', speaker_label: 'UNKNOWN', words: [{ text: 'Okay.' }] })).toEqual([{ text: 'Okay.', voice: null }]);
    expect(splitTurn({ transcript: '  ', words: [] })).toEqual([]);
    expect(voiceOf('B')).toBe('B');
    expect(voiceOf('UNKNOWN')).toBeNull();
  });
});

describe('the microphone\'s samples', () => {
  it('become 16-bit PCM at 16 kHz, with nothing lost between pieces', () => {
    const r = new Resampler(48000, 16000);
    let out = 0;
    for (let i = 0; i < 10; i++) out += r.push(new Float32Array(4800).fill(0.5)).length;
    // A second of audio, less the sample waiting for the next piece.
    expect(Math.abs(out - 16000)).toBeLessThanOrEqual(1);
    const loud = new Resampler(16000, 16000).push(new Float32Array([2, -2, 0.5, 0]));
    expect([...loud]).toEqual([32767, -32768, 16383]);
  });
});

describe('opening the microphone', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const saved = { navigator: g.navigator, AudioContext: g.AudioContext, AudioWorkletNode: g.AudioWorkletNode, document: g.document };
  afterEach(() => {
    Object.defineProperty(globalThis, 'navigator', { value: saved.navigator, configurable: true, writable: true });
    g.AudioContext = saved.AudioContext;
    g.AudioWorkletNode = saved.AudioWorkletNode;
    g.document = saved.document;
  });
  const fake = () => {
    let give: (s: unknown) => void = () => {};
    const stopped: string[] = [];
    const stream = { getTracks: () => [{ stop: () => stopped.push('track') }] };
    const getUserMedia = vi.fn(() => new Promise((res) => { give = res; }));
    const made: Array<{ resumed: number }> = [];
    Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia }, userAgent: 'test' }, configurable: true, writable: true });
    g.AudioWorkletNode = class {};
    g.document = { addEventListener() {}, removeEventListener() {} };
    g.AudioContext = class {
      resumed = 0; state = 'suspended';
      constructor() { made.push(this); }
      resume() { this.resumed++; this.state = 'running'; return Promise.resolve(); }
      close() { return Promise.resolve(); }
    };
    return { getUserMedia, made, stopped, give: () => give(stream) };
  };

  it('asks for it and starts the audio within the tap, before anything is awaited (as every iPhone browser requires)', () => {
    const f = fake();
    const mic = new Listener();
    void mic.open();
    // Synchronously, in the same turn as the tap.
    expect(f.getUserMedia).toHaveBeenCalledTimes(1);
    expect(f.made).toHaveLength(1);
    expect(f.made[0].resumed).toBe(1);
    // Opening again asks nothing more.
    void mic.open();
    expect(f.getUserMedia).toHaveBeenCalledTimes(1);
  });

  it('lets go of a microphone granted after listening was called off', async () => {
    const f = fake();
    const mic = new Listener();
    const opened = mic.open();
    mic.cancel();
    f.give();
    await expect(opened).rejects.toThrow();
    expect(f.stopped).toEqual(['track']);
  });
});

describe('while it listens', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  const keys = ['navigator', 'AudioContext', 'AudioWorkletNode', 'document', 'WebSocket', 'URL'];
  const saved = Object.fromEntries(keys.map((k) => [k, g[k]]));
  afterEach(() => { vi.useRealTimers(); for (const k of keys) Object.defineProperty(globalThis, k, { value: saved[k], configurable: true, writable: true }); });

  const listening = async () => {
    vi.useFakeTimers();
    const track = { stop() {}, readyState: 'live', muted: false };
    const doc = { visibilityState: 'visible', seen: () => {}, addEventListener(_t: string, fn: () => void) { this.seen = fn; }, removeEventListener() {} };
    const locks: Array<() => void> = [];
    const request = vi.fn(async () => ({ release: async () => {}, addEventListener: (_t: string, fn: () => void) => { locks.push(fn); } }));
    const set = (k: string, value: unknown) => Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
    set('navigator', { mediaDevices: { getUserMedia: async () => ({ getTracks: () => [track] }) }, wakeLock: { request }, userAgent: 'test' });
    set('document', doc);
    set('URL', { createObjectURL: () => 'blob:x', revokeObjectURL() {} });
    let node: { port: { onmessage: (e: unknown) => void } } | null = null;
    set('AudioWorkletNode', class { port = { onmessage: (_e: unknown) => {} }; constructor() { node = this as never; } disconnect() {} });
    set('AudioContext', class {
      state = 'suspended'; sampleRate = 16000; destination = {}; audioWorklet = { addModule: async () => {} };
      async resume() { this.state = 'running'; } async close() {}
      createMediaStreamSource() { return { connect() {}, disconnect() {} }; }
    });
    let ws: { bufferedAmount: number; readyState: number; onmessage?: (e: unknown) => void } | null = null;
    set('WebSocket', class { static OPEN = 1; bufferedAmount = 0; readyState = 1; constructor() { ws = this as never; } send() {} close() {} });
    const mic = new Listener();
    const ended: string[] = [];
    mic.on({ ended: (r) => ended.push(r) });
    await mic.open();
    const started = mic.start('wss://speech');
    await vi.advanceTimersByTimeAsync(10);
    ws!.onmessage!({ data: JSON.stringify({ type: 'Begin' }) });
    await started;
    const audio = async (seconds: number) => { for (let i = 0; i < seconds; i++) { node!.port.onmessage({ data: new Float32Array(1600) }); await vi.advanceTimersByTimeAsync(1000); } };
    return { mic, ended, track, doc, request, locks, ws: () => ws!, audio };
  };

  it('goes on when the page is hidden: another desktop on a computer doesn\'t stop the visit', async () => {
    const l = await listening();
    l.doc.visibilityState = 'hidden';
    l.doc.seen();
    await l.audio(60);
    expect(l.ended).toEqual([]);
    l.mic.stop();
  });

  it('notices on its own that the audio stopped: no microphone, silence from the system, a stuck connection', async () => {
    const gone = await listening();
    gone.track.readyState = 'ended';
    await vi.advanceTimersByTimeAsync(1100);
    expect(gone.ended).toEqual(['lost']);

    const quiet = await listening();
    await quiet.audio(3);
    await vi.advanceTimersByTimeAsync(NO_AUDIO_MS + 2000);
    expect(quiet.ended).toEqual(['lost']);

    const muted = await listening();
    muted.track.muted = true;
    await muted.audio(8);
    expect(muted.ended).toEqual(['lost']);

    const stuck = await listening();
    stuck.ws().bufferedAmount = STUCK_BYTES + 1;
    await stuck.audio(2);
    expect(stuck.ended).toEqual(['lost']);
  });

  it('keeps the screen awake again after the browser let go of it', async () => {
    const l = await listening();
    expect(l.request).toHaveBeenCalledTimes(1);
    l.locks[0]();
    l.doc.seen();
    await vi.advanceTimersByTimeAsync(10);
    expect(l.request).toHaveBeenCalledTimes(2);
    l.mic.stop();
  });
});
