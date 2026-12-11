/** MAIA answering one question for the patient, from only the record categories the request was granted, with a model DigitalOcean hosts (Documentation/Blinded_Notary_Spec.md §3.2.1, §4 Step 7). */
import { getClinicalPrompt } from '../utils/clinical-prompts.js';
import { DEFAULT_PRIMARY_MODEL_ID, BUDGET_PRIMARY_MODEL_ID } from '../utils/primary-models.js';
import { listWords } from '../request-vocabulary.js';

export const DO_INFERENCE_URL = 'https://inference.do-ai.run/v1';
/** The most record text one question is answered from. Past it, the oldest entries of each category are left out and the answer says so. */
export const MAX_RECORD_CHARS = 200000;
export const MAX_ANSWER_TOKENS = 1500;
export const ANSWER_TIMEOUT_MS = 120000;

const FORM_NOTES = {
  pseudonymized: 'The names of people in these records have been replaced with made-up ones. Use the names as given, and do not comment on them.',
  identified: 'These records carry real names.'
};

/**
 * Keep the newest entries of each category that fit in `max` characters in
 * all (entries are newest first, one per line), sharing the room equally.
 * → { parts, truncated }
 */
export function fitRecords(parts, max = MAX_RECORD_CHARS) {
  const total = parts.reduce((n, p) => n + p.text.length, 0);
  if (total <= max) return { parts, truncated: false };
  const room = Math.floor(max / parts.length);
  return {
    truncated: true,
    parts: parts.map((p) => {
      if (p.text.length <= room) return p;
      const cut = p.text.lastIndexOf('\n', room);
      return { ...p, text: p.text.slice(0, cut > 0 ? cut : room), truncated: true };
    })
  };
}

/**
 * The two messages a question is answered from, or null when the prompts
 * are missing (then nothing is answered: the rules of the answer are in
 * the prompt, clinical-prompts.md `request.answer.*`).
 * The model sees only `parts`: what the requester may be told, in the form
 * they may be told it. It has no tools and no other part of the record.
 */
export function buildAnswerMessages({ question, purpose, parts, form, today }) {
  const fitted = fitRecords(parts);
  const system = getClinicalPrompt('request.answer.system', { formNote: FORM_NOTES[form] || FORM_NOTES.pseudonymized });
  const user = getClinicalPrompt('request.answer.user', {
    today,
    purpose: String(purpose || '').replace(/-/g, ' '),
    categories: listWords(fitted.parts.map((p) => p.label)),
    truncationNote: fitted.truncated ? 'Some categories were too long to give in full: their oldest entries are left out. If the answer may depend on them, say so.' : '',
    records: fitted.parts.map((p) => `## ${p.label}\n${p.text || '(no entries in the period asked for)'}`).join('\n\n'),
    question
  });
  if (!system || !user) return null;
  return { messages: [{ role: 'system', content: system }, { role: 'user', content: user }], truncated: fitted.truncated };
}

/** Text a model shows before its answer (some hosted models think aloud) is not part of the answer. */
const answerText = (body) => String(body?.choices?.[0]?.message?.content || '')
  .replace(/<think>[\s\S]*?<\/think>/gi, '').trim();

/**
 * → an async function ({ userDoc, question, purpose, parts, form }) →
 * { text, model, truncated }. It tries the patient's own private-AI model,
 * then the default and the low-cost one: all hosted by DigitalOcean, so no
 * record goes to a public AI company. A model that refuses the call (some
 * want other sampling settings) is passed over. It throws when none answers.
 *
 * `getKey()` returns the host's model access key, or null before it is known.
 * The function's `ready()` says whether it can answer now.
 */
export function createAnswerer({ getKey, fetchImpl = fetch, now = () => Date.now(), log = () => {} }) {
  const answer = async ({ userDoc, question, purpose, parts, form }) => {
    const key = getKey();
    if (!key) throw new Error('no model access key');
    const built = buildAnswerMessages({ question, purpose, parts, form, today: new Date(now()).toISOString().slice(0, 10) });
    if (!built) throw new Error('the answer prompts are missing');
    const models = [...new Set([userDoc?.agentModelName, DEFAULT_PRIMARY_MODEL_ID, BUDGET_PRIMARY_MODEL_ID].filter(Boolean))];
    let lastError = null;
    for (const model of models) {
      try {
        const resp = await fetchImpl(`${DO_INFERENCE_URL}/chat/completions`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model, messages: built.messages, max_tokens: MAX_ANSWER_TOKENS, temperature: 0 }),
          signal: AbortSignal.timeout(ANSWER_TIMEOUT_MS)
        });
        const body = await resp.json().catch(() => ({}));
        if (!resp.ok) throw new Error(body?.error?.message || body?.message || `inference ${resp.status}`);
        const text = answerText(body);
        if (!text) throw new Error('empty answer');
        return { text, model, truncated: built.truncated };
      } catch (e) {
        lastError = e;
        log(`[gnap] answer with ${model} failed: ${e?.message || e}`);
      }
    }
    throw lastError || new Error('no model answered');
  };
  /** Can a question be answered now? Not before the key is known, or without the prompts. */
  answer.ready = () => !!getKey() && !!getClinicalPrompt('request.answer.system') && !!getClinicalPrompt('request.answer.user');
  return answer;
}
