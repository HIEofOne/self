/** Turning a requester's own words into a request that names record categories (Documentation/Blinded_Notary_Spec.md §3.2.2): a model DigitalOcean hosts drafts it from the words and the vocabulary alone, never from the patient's records, and a keyword table stands in when no model answers. */
import { getClinicalPrompt } from '../utils/clinical-prompts.js';
import { DEFAULT_PRIMARY_MODEL_ID, BUDGET_PRIMARY_MODEL_ID } from '../utils/primary-models.js';
import {
  ACCESS_TYPE_V2, REQUEST_DATATYPES, MAX_QUESTION, parseAccessV2, requestWords, datatypeLabel
} from '../request-vocabulary.js';
import { DO_INFERENCE_URL } from './answers.js';

/** The most of a requester's words one draft is made from. */
export const MAX_WORDS = 1000;
export const MAX_DRAFT_TOKENS = 400;
/** A draft is made while someone waits: a slow model is passed over. */
export const DRAFT_TIMEOUT_MS = 15000;

/**
 * What each datatype holds, as the drafting model is told. One line per
 * datatype of the request vocabulary, in its order (a test checks that none
 * is missing).
 */
export const DATATYPE_HINTS = Object.freeze({
  allergies: 'allergies and intolerances, with the reaction',
  'clinical-notes': 'notes written at visits, calls and messages: who wrote each, when, and what kind of note',
  'clinical-vitals': 'blood pressure, pulse, weight, height, BMI, temperature and other vital signs, with dates',
  conditions: 'diagnoses and problems, with the date each was recorded',
  immunizations: 'vaccines given, with dates',
  'lab-results': 'laboratory test results, with values, units, flags and dates',
  'medication-records': 'medications prescribed or recorded over time, with doses and dates',
  procedures: 'surgeries and other procedures, with dates',
  'patient-summary': "the patient's own verified summary: the overall picture of their health in a page",
  'meds-allergies': "the patient's own verified list of the medications they take now and their allergies"
});

const isDate = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s)
  && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s;

const keyOf = (name) => String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** A question of at most MAX_QUESTION characters, cut at a word when it is longer. */
const fitQuestion = (s) => {
  const q = String(s || '').replace(/\s+/g, ' ').trim();
  if (q.length <= MAX_QUESTION) return q;
  const cut = q.lastIndexOf(' ', MAX_QUESTION - 1);
  return q.slice(0, cut > MAX_QUESTION / 2 ? cut : MAX_QUESTION).trim();
};

/**
 * A draft is exactly what a v2 access object can carry, less the purpose
 * (the requester states that): { action, datatypes, period?, question? }.
 * Anything the vocabulary does not allow is dropped here, and what is left
 * must pass the same check as a request (parseAccessV2), or there is no draft.
 */
export function checkDraft(raw, { words = '', today } = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const named = Array.isArray(raw.categories) ? raw.categories : Array.isArray(raw.datatypes) ? raw.datatypes : [];
  const keys = named.map(keyOf);
  const datatypes = REQUEST_DATATYPES.filter((d) => keys.includes(d));
  if (!datatypes.length) return null;
  const action = raw.action === 'read' ? 'read' : 'ask';

  // A period only when it is one: real dates, in order, not starting after today.
  let start = isDate(raw.start) ? raw.start : null;
  let end = isDate(raw.end) ? raw.end : null;
  if (start && today && start > today) start = null;
  if (start && end && start > end) { start = null; end = null; }
  const period = start || end ? { ...(start ? { start } : {}), ...(end ? { end } : {}) } : null;

  const question = action === 'ask' ? fitQuestion(typeof raw.question === 'string' && raw.question.trim() ? raw.question : words) : '';
  if (action === 'ask' && !question) return null;

  const draft = { action, datatypes, ...(period ? { period } : {}), ...(question ? { question } : {}) };
  return parseAccessV2(draftAccess(draft, 'clinical')).ok ? draft : null;
}

/** The access object a draft becomes once the requester has said what it is for. */
export const draftAccess = (draft, purpose) => ({
  type: ACCESS_TYPE_V2, actions: [draft.action], datatypes: draft.datatypes, purpose,
  ...(draft.period ? { period: draft.period } : {}), ...(draft.question ? { question: draft.question } : {})
});

/** 'an answer from Lab Results since 2025-01-01': what the requester is shown before sending. */
export const draftWords = (draft) => requestWords({ datatypes: draft.datatypes, period: draft.period || null, ask: draft.action === 'ask' });

// ── Words addressed to MAIA ────────────────────────────────────────────

/**
 * MAIA's name at the start of what someone says, as a speech service may
 * write it: "MAIA, what else should I ask?", "Maya." (spec §4.4, v0.21).
 * "Mia" is left out: it is a common name, and said differently.
 */
export const WAKE_RE = /^\s*(?:(?:hey|hi|ok|okay|so)[\s,]+)?(?:maia|maya|maiya|mya|myah|mayah)\b(?!['’])[\s,.!?:;—-]*/i;
// How the speech service spells MAIA's name, even when told the word (speech.js KEYTERMS).
const NAME_SPELLINGS = '(?:maia|maya|maiya|mya|myah|mayah)';
const LEAD_NAME = new RegExp(`^(\\s*(?:(?:hey|hi|ok|okay|so)[\\s,]+)?)${NAME_SPELLINGS}\\b(?!['’])`, 'i');
const ASKED_NAME = new RegExp(`\\b((?:ask|asking|asked|tell|thanks|thank you)[\\s,]+)${NAME_SPELLINGS}\\b(?!['’])`, 'gi');
/**
 * MAIA's name as MAIA writes it: "Maya, what was my last blood pressure?"
 * is kept as "MAIA, what was…". Only where the words are put to MAIA (at
 * the start, or after "ask"/"tell"), so a person called Maya keeps her name.
 */
export const spellMaia = (text) => String(text || '').replace(LEAD_NAME, '$1MAIA').replace(ASKED_NAME, '$1MAIA');
/** The words after MAIA's name, or null when they don't start with it. "" when the name is all there is. */
export const afterWake = (text) => {
  const s = String(text || '');
  const m = WAKE_RE.exec(s);
  return m ? s.slice(m[0].length).trim() : null;
};

/**
 * A question put to MAIA that names no record category ("What else should
 * I be asking about?") is asked of the Patient Summary, the overall
 * picture. A rule that lets the requester ask anything answers it from the
 * whole record instead (routes/gnap.js).
 */
export const wholePictureDraft = (words, { today } = {}) => checkDraft({ action: 'ask', categories: ['patient-summary'], question: words }, { words, today });

// ── Without a model ────────────────────────────────────────────────────

const KEYWORDS = Object.freeze({
  allergies: /\ballerg|\bintoleran|\breactions? to\b/i,
  'clinical-notes': /\bnotes?\b|\bvisits?\b|\bappointments?\b|\bseen by\b|\bconsult|\bencounters?\b/i,
  'clinical-vitals': /\bvitals?\b|\bblood pressure\b|\bbp\b|\bweight\b|\bheight\b|\bbmi\b|\bpulse\b|\bheart rate\b|\btemperature\b|\boxygen\b/i,
  conditions: /\bconditions?\b|\bdiagnos|\bproblem list\b|\bhistory of\b|\bmedical history\b|\bcomorbid/i,
  immunizations: /\bimmuni[sz]|\bvaccin|\bshots?\b|\bboosters?\b/i,
  'lab-results': /\blabs?\b|\blaborator|\bblood (tests?|work)\b|\btest results?\b|\bpanel\b|\ba1c\b|\bcholesterol\b|\bldl\b|\bhdl\b|\btriglycerides?\b|\btsh\b|\bcreatinine\b|\begfr\b|\bglucose\b|\bhemoglobin\b|\bpotassium\b|\bsodium\b|\bpsa\b/i,
  'medication-records': /\bmedic|\bmeds\b|\bprescri|\bdrugs?\b|\bdos(e|es|age)\b|\bpills?\b/i,
  procedures: /\bprocedures?\b|\bsurger|\boperations?\b|\bcolonoscop|\bbiops|\bendoscop/i,
  'patient-summary': /\bsummary\b|\boverview\b/i
});
const WANTS_RECORDS = /^\s*(please\s+)?(show|send|give|list|share|get|pull)\b|\bcop(y|ies) of\b|\ball (of )?(the|her|his|their)\b/i;
const NUMBER_WORDS = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12 };

const daysBefore = (today, days) => new Date(Date.parse(`${today}T00:00:00Z`) - days * 86400000).toISOString().slice(0, 10);

/** 'in the last 6 months', 'past year', 'since 2023', 'this year' → { start }, or null. */
export function periodFromWords(text, today) {
  const t = String(text || '').toLowerCase();
  let m = /\b(?:last|past|previous)\s+(?:(\d{1,3}|a|an|one|two|three|four|five|six|seven|eight|nine|ten|twelve)\s+)?(day|week|month|year)s?\b/.exec(t);
  if (m) {
    const n = m[1] ? (Number(m[1]) || NUMBER_WORDS[m[1]] || 1) : 1;
    const days = { day: 1, week: 7, month: 30.44, year: 365.25 }[m[2]] * n;
    return { start: daysBefore(today, Math.round(days)) };
  }
  m = /\bsince\s+(?:\w+\s+)?((?:19|20)\d{2})\b/.exec(t);
  if (m && `${m[1]}-01-01` <= today) return { start: `${m[1]}-01-01` };
  if (/\bthis year\b/.test(t)) return { start: `${today.slice(0, 4)}-01-01` };
  return null;
}

/**
 * A draft from the words alone: each category whose usual terms appear, a
 * question as typed, and a period when the words give a plain one. It knows
 * few terms, and says nothing when none of them appears.
 */
export function draftByKeywords(text, { today }) {
  const words = String(text || '').replace(/\s+/g, ' ').trim();
  const datatypes = REQUEST_DATATYPES.filter((d) => KEYWORDS[d]?.test(words));
  if (!datatypes.length) return null;
  const read = WANTS_RECORDS.test(words);
  const period = periodFromWords(words, today);
  return checkDraft({
    action: read ? 'read' : 'ask', categories: datatypes, question: read ? null : words,
    start: period?.start || null, end: null
  }, { words, today });
}

// ── With a model ───────────────────────────────────────────────────────

/** The two messages a draft is made from, or null when the prompts are missing (clinical-prompts.md `request.draft.*`). */
export function buildDraftMessages({ words, today, speaker = 'clinician' }) {
  const system = getClinicalPrompt('request.draft.system', {
    datatypes: REQUEST_DATATYPES.map((d) => `  - "${d}" (${datatypeLabel(d)}): ${DATATYPE_HINTS[d]}`).join('\n')
  });
  // The patient's own words go through the same drafter (spec §3.2.4): "my" is the patient.
  const whose = speaker === 'patient' ? "The patient's own words, about their own record:" : "The clinician's words:";
  const user = getClinicalPrompt('request.draft.user', { today, words, whose });
  if (!system || !user) return null;
  return [{ role: 'system', content: system }, { role: 'user', content: user }];
}

/** The JSON object in a model's reply: text before or around it (thinking aloud, a code fence) is passed over. */
export function replyObject(body) {
  const text = String(body?.choices?.[0]?.message?.content || '').replace(/<think>[\s\S]*?<\/think>/gi, '');
  const to = text.lastIndexOf('}');
  // The last object in the text: a model that reasons first may quote the example shapes before its own reply.
  for (let from = text.lastIndexOf('{', to); from >= 0; from = from > 0 ? text.lastIndexOf('{', from - 1) : -1) {
    try {
      const o = JSON.parse(text.slice(from, to + 1));
      if (o && typeof o === 'object' && !Array.isArray(o)) return o;
    } catch { /* not this brace: try the one before */ }
  }
  return null;
}

/**
 * → an async function ({ text }) →
 *   { ok: true, draft, words, by: 'model' | 'keywords', model? }
 *   { ok: false, reason: 'not-a-request' | 'unclear' }
 *
 * The model is given the requester's words, the vocabulary and today's
 * date. It is not given the patient's records, their rules, or which
 * categories they have, so a draft tells the requester nothing about the
 * patient. Its reply is checked against the vocabulary (checkDraft); a
 * reply that fails, or no reply, falls back to the keyword table.
 */
export function createDrafter({ getKey = () => null, fetchImpl = fetch, now = () => Date.now(), log = () => {} } = {}) {
  // toMaia: the requester put these words to MAIA (they chose Ask MAIA, or said its name), so a question is never "not a request".
  const draft = async ({ text, speaker = 'clinician', toMaia = false }) => {
    const said = String(text || '').replace(/\s+/g, ' ').trim();
    const rest = afterWake(said);
    const words = (rest === null ? said : rest).slice(0, MAX_WORDS);
    const today = new Date(now()).toISOString().slice(0, 10);
    if (!words) return { ok: false, reason: 'unclear' };
    const made = await drafted(words, today, speaker);
    if (made.ok || !toMaia) return made;
    const whole = wholePictureDraft(words, { today });
    return whole ? { ok: true, draft: whole, words: draftWords(whole), by: 'whole-picture' } : made;
  };
  const drafted = async (words, today, speaker) => {
    const key = getKey();
    const messages = key ? buildDraftMessages({ words, today, speaker }) : null;
    if (messages) {
      // The default model first: it drafts in under a second, where the low-cost one reasons for several (measured 2026-12-11).
      for (const model of [...new Set([DEFAULT_PRIMARY_MODEL_ID, BUDGET_PRIMARY_MODEL_ID].filter(Boolean))]) {
        try {
          const resp = await fetchImpl(`${DO_INFERENCE_URL}/chat/completions`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            // JSON output: without it the default model sometimes reasons aloud and runs out of tokens before the object.
            body: JSON.stringify({ model, messages, max_tokens: MAX_DRAFT_TOKENS, temperature: 0, response_format: { type: 'json_object' } }),
            signal: AbortSignal.timeout(DRAFT_TIMEOUT_MS)
          });
          const body = await resp.json().catch(() => ({}));
          if (!resp.ok) throw new Error(body?.error?.message || body?.message || `inference ${resp.status}`);
          const reply = replyObject(body);
          if (!reply) throw new Error('no JSON in the reply');
          if (reply.request === false) return { ok: false, reason: 'not-a-request', by: 'model', model };
          const checked = checkDraft(reply, { words, today });
          if (!checked) throw new Error('the reply names nothing in the vocabulary');
          return { ok: true, draft: checked, words: draftWords(checked), by: 'model', model };
        } catch (e) {
          log(`[gnap] draft with ${model} failed: ${e?.message || e}`);
        }
      }
    }
    const byKeywords = draftByKeywords(words, { today });
    return byKeywords
      ? { ok: true, draft: byKeywords, words: draftWords(byKeywords), by: 'keywords' }
      : { ok: false, reason: 'unclear' };
  };
  /** Is a model available now? Without one, drafts come from the keyword table. */
  draft.ready = () => !!getKey() && !!getClinicalPrompt('request.draft.system') && !!getClinicalPrompt('request.draft.user');
  return draft;
}
