// Which statements the patient's phone offers to ask their twin (src/speech/question.ts, spec §4.4).
import { describe, it, expect } from 'vitest';
import { isQuestion, withoutWake, spellMaia } from '../src/speech/question';
import { spellMaia as serverSpelling, afterWake } from '../server/gnap/draft.js';

describe('isQuestion', () => {
  it('takes what ends in a question mark, or starts as a question or a request', () => {
    for (const t of [
      'What is my TSH?', 'Is my thyroid okay?', 'what was my last A1c', 'Tell me my last cholesterol.',
      'So, how much levothyroxine do I take', 'MAIA, when was my last colonoscopy', 'Um, do I have any allergies',
      'What’s my blood pressure been', 'Show me my vaccines', 'Okay. Remind me what the cardiologist said',
      'And my potassium?'
    ]) expect(isQuestion(t), t).toBe(true);
  });
  it('leaves statements alone', () => {
    for (const t of [
      'I have been sleeping better.', 'My knee hurts when I climb stairs', 'Thank you, doctor.', 'Yes', 'ok', '',
      'The pharmacy changed my pills', 'Isabel drove me here today'
    ]) expect(isQuestion(t), t).toBe(false);
  });
});

describe('MAIA\'s name in what was said', () => {
  const said = ['Maya, what was my last blood pressure?', 'hey maya what else', 'Okay, Maia, sign out', 'Let us ask Maya.',
    'My daughter Maya drove me.', "Maya's mother called", 'Maya.', 'mayan ruins', 'Thank you, Maya.'];
  it('is spelled as the server spells it (server/gnap/draft.js), so the words as heard match what is kept', () => {
    for (const t of said) expect(spellMaia(t), t).toBe(serverSpelling(t));
    expect(spellMaia('Maya, what was my last blood pressure?')).toBe('MAIA, what was my last blood pressure?');
    expect(spellMaia('My daughter Maya drove me.')).toBe('My daughter Maya drove me.');
  });
  it('is left out of a question the patient asks their twin, as the server leaves it out', () => {
    for (const t of said) {
      const rest = afterWake(t);
      expect(withoutWake(t), t).toBe(rest ? rest : t);
    }
  });
});
