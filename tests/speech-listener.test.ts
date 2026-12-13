/**
 * The listening phone's own pieces (src/speech/listener.ts): a finished turn split into statements by voice, and the microphone's samples turned into 16 kHz PCM.
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { splitTurn, voiceOf, Resampler, Listener } from '../src/speech/listener';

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
