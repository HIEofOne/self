/**
 * The listening phone's own pieces (src/speech/listener.ts): a finished turn split into statements by voice, and the microphone's samples turned into 16 kHz PCM.
 */
import { describe, it, expect } from 'vitest';
import { splitTurn, voiceOf, Resampler } from '../src/speech/listener';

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
