// Which statements the patient's phone offers to ask their twin (src/speech/question.ts, spec §4.4).
import { describe, it, expect } from 'vitest';
import { isQuestion } from '../src/speech/question';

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
