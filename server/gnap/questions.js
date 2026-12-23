/**
 * Three questions to ask (Phone_First_Setup.md §6.11, spec §3.2.4): past the last conversation on a phone, the patient's private AI suggests the three most important questions to ask, from their summary, their knowledge base and that conversation; the patient's own are not kept, a guest's are kept and shown to the patient, and enter the guest's record once their phone has shown them.
 *
 * The conversation is told to the private AI as dated lines: what the
 * physician asked MAIA or wrote, what the patient wrote or shared, what the
 * patient asked their twin there (privately or not), and what was said in
 * the room. Commands said aloud are left out. The patient's phone is told
 * all of it; a guest's only what their own phone shows (guestLines). The
 * conversation itself is never changed.
 */
import { conversationOf } from './conversations.js';
import { loadEncounter } from './encounters.js';
import { loadMyMaia } from './my-maia.js';
import { GNAP_DB, getDoc, updateDoc } from './store.js';

const AS_REQUESTS_DB = 'maia_as_requests';

/** The question, in the words the patient's design gave it. */
export const THREE_QUESTIONS = 'What are the 3 most important questions to ask?';
/** How much of the conversation the private AI is told: its latest lines. */
export const MAX_CONTEXT = 12000;
/** How much of one line. */
export const MAX_LINE = 600;
/** One ask at a time per patient (or guest), and at most this many in an hour (per process). */
export const MAX_PER_HOUR = 60;
/** A guest's answers kept on the patient's MAIA, newest last: at most this many. */
export const MAX_KEPT = 200;

const clip = (s, n = MAX_LINE) => {
  const t = String(s || '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const recordsWords = (records = []) => (records.length
  ? `the records themselves (${records.map((p) => `${p.label || p.datatype}${p.count ? `, ${p.count}` : ''}`).join('; ')})`
  : 'the records, of which none were on file');

/**
 * What happened in one conversation, as { at, text } lines in time order.
 * `rows` are the patient's request rows, `enc` the encounter of the thread,
 * `mine` the patient's My MAIA entries.
 */
export function conversationLines({ convId, rows = [], enc = null, mine = [] }) {
  const lines = [];
  const add = (at, text) => { if (at && text) lines.push({ at: String(at), text }); };
  const inIt = rows.filter((r) => conversationOf(r) === convId);
  for (const r of inIt) {
    const who = r.requester?.name || r.fromAlias || 'The physician';
    const said = typeof r.payload === 'string' ? r.payload : '';
    if (r.question) add(r.receivedAt, `${who} asked MAIA: "${clip(r.question)}"`);
    else if (r.resource === 'notification-only' && said) add(r.receivedAt, `${who} wrote: "${clip(said)}"`);
    else if (Array.isArray(r.datatypes) && r.datatypes.length) add(r.receivedAt, `${who} asked MAIA for their ${r.datatypes.join(', ')}${said ? `, writing: "${clip(said)}"` : ''}`);
    else if (said) add(r.receivedAt, `${who} wrote: "${clip(said)}"`);
    if (r.status === 'pending') add(r.receivedAt, `(${who}'s request waits for the patient.)`);
    if (r.status === 'declined' || r.status === 'blocked') add(r.decidedAt || r.receivedAt, `(The patient declined ${who}'s request.)`);
  }
  // The patient's words and twin answers: on this conversation's requests, or filed under it from another.
  const filedHere = (r, e) => (e?.thread ? e.thread === convId : conversationOf(r) === convId);
  for (const r of rows) {
    for (const e of r.replies || []) {
      if (!filedHere(r, e)) continue;
      if (e.kind === 'twin') add(e.at, `The patient shared what MAIA answered them to "${clip(e.question, 200)}": ${e.answer ? clip(e.answer) : 'the records themselves'}`);
      else if (e.text) add(e.at, `The patient wrote: "${clip(e.text)}"`);
    }
    for (const e of r.twinAsks || []) {
      if (!filedHere(r, e) || e.sharedAt) continue;
      add(e.at, `The patient asked MAIA privately: "${clip(e.question, 300)}". MAIA answered with ${e.answer ? `this, written by AI: ${clip(e.answer)}` : recordsWords(e.records)}`);
    }
  }
  // Asked on a Just me page.
  for (const e of mine) {
    if (e?.kind !== 'ask' || e.thread !== convId) continue;
    add(e.at, `The patient asked MAIA: "${clip(e.question, 300)}"${e.status === 'done' ? `. MAIA answered with ${e.answer ? `this, written by AI: ${clip(e.answer)}` : recordsWords(e.records)}` : ''}`);
  }
  // What was said, by whom.
  const doctor = enc?.physicianName || inIt.find((r) => r.requester?.name)?.requester.name || 'The physician';
  for (const s of enc?.statements || []) {
    if (!s?.text || s.command) continue;
    const who = s.speaker === 'physician' ? doctor
      : s.speaker === 'patient' ? 'The patient'
        : s.speaker === 'other' ? (s.name || 'Someone else') : 'Someone not yet named';
    add(s.at, `${who} said: "${clip(s.text)}"`);
  }
  return lines.sort((a, b) => a.at.localeCompare(b.at));
}

/**
 * What a guest's own phone shows of one conversation, as lines: their
 * requests to the patient (`rows`, as conversationsOf in
 * routes/invitations.js gives them, with what the patient sent them), and
 * what was said by voices someone named. Never the patient's private
 * questions, or a Just me page.
 */
export function guestLines({ convId, rows = [], enc = null }) {
  const named = enc && !enc.solo ? { ...enc, statements: (enc.statements || []).filter((s) => s?.speaker) } : null;
  return conversationLines({ convId, rows: rows.map(({ twinAsks: _t, ...r }) => r), enc: named, mine: [] });
}

/** The lines as text, the latest ones within `max` characters. */
export function linesText(lines, { max = MAX_CONTEXT } = {}) {
  const out = [];
  let size = 0;
  for (let i = lines.length - 1; i >= 0; i--) {
    const t = `[${lines[i].at.slice(0, 16).replace('T', ' ')} UTC] ${lines[i].text}`;
    if (size + t.length + 1 > max) { out.unshift('[… earlier lines left out]'); break; }
    out.unshift(t);
    size += t.length + 1;
  }
  return out.join('\n');
}

/**
 * What the private AI is told: where it is asked, how to answer, and the
 * conversation. `guest`: the name of the clinician who asks from their phone.
 */
export function questionsContext({ lines, solo = false, visitOn = false, who = '', guest = '' }) {
  const so = lines.length ? `THE CONVERSATION SO FAR:\n${linesText(lines)}` : 'Nothing has been said or asked in this conversation yet.';
  if (guest) {
    return [
      `${guest}, a clinician the patient invited, swiped past their conversation with the patient on their phone to ask you this${visitOn ? ', in a visit going on now' : ''}. The patient sees that ${guest} asked and what you answer. It is not added to the conversation; it is kept in ${guest}'s record of the patient.`,
      'Answer with exactly three numbered questions, the most important first, each followed by one short line on why it matters now.'
        + ` They are the questions to ask next in this conversation: ones ${guest} could ask the patient, or look into.`
        + ' Draw on the patient\'s summary, their records and what follows; cite a page ("p. 12") where your sources give one.'
        + ' Keep it short enough to read during the conversation.',
      so
    ].join('\n\n');
  }
  const what = solo ? 'a conversation with someone who is not on MAIA (in person, on a phone call or a video call)'
    : who ? `the conversation with ${who}${visitOn ? ', a visit going on now' : ''}` : 'one of their conversations';
  return [
    `The patient swiped past ${what} on their phone to ask you this privately. Nobody else sees your answer, and it is not added to the conversation.`,
    'Answer with exactly three numbered questions, the most important first, each followed by one short line on why it matters now.'
      + ' They are the questions to ask next in this conversation: ones the patient could ask, or bring up with the person they are talking with.'
      + ' Draw on the patient\'s summary, their records and what follows; cite a page ("p. 12") where your sources give one.'
      + ' Keep it short enough to read during the conversation. Leave the patient\'s sharing rules, requests and MAIA settings out.',
    so
  ].join('\n\n');
}

/**
 * The conversation `convId` of this patient, read from the store.
 * → { found, lines, solo, who }
 */
export async function readConversation(cloudant, userId, convId) {
  const rows = ((await cloudant.getAllDocuments(AS_REQUESTS_DB).catch(() => [])) || [])
    .filter((r) => r?.type === 'as_request' && r.userId === userId);
  const enc = await loadEncounter(cloudant, userId, convId).catch(() => null);
  const mine = ((await loadMyMaia(cloudant, userId).catch(() => null))?.entries || []).filter((e) => e?.thread === convId);
  const found = !!enc || mine.length > 0 || rows.some((r) => conversationOf(r) === convId
    || [...(r.replies || []), ...(r.twinAsks || [])].some((e) => e?.thread === convId));
  const inIt = rows.filter((r) => conversationOf(r) === convId);
  const who = enc?.physicianName || inIt.find((r) => r.requester?.name)?.requester.name || inIt[0]?.fromAlias || '';
  return { found, lines: conversationLines({ convId, rows, enc, mine }), solo: !!enc?.solo, who };
}

// ── A guest's answers, kept (§6.11) ─────────────────────────────────────

export const questionsIdFor = (userId) => `questions_${userId}`;
const QID = /^q[0-9a-z]{6,24}$/;

/**
 * Keep one answer a guest got: who (`subject`, their identifier at this
 * MAIA, and their name), in which conversation, when, what MAIA wrote, and
 * whether with real names (`form`).
 * → the kept answer.
 */
export async function keepGuestQuestions(cloudant, userId, { subject, name = '', thread, at, text, model = null, form = 'pseudonymized' }) {
  const set = {
    id: `q${Date.parse(at).toString(36)}${Math.random().toString(36).slice(2, 8)}`,
    subject, name: String(name || '').slice(0, 120), thread, at, text: String(text || ''),
    // With real names or made-up ones: only pages cited with real names open for them (routes/invitations.js citedPages).
    form: form === 'identified' ? 'identified' : 'pseudonymized', ...(model ? { model } : {})
  };
  const id = questionsIdFor(userId);
  const add = (d) => { d.sets = [...(d.sets || []), set].slice(-MAX_KEPT); d.updatedAt = at; return true; };
  const done = await updateDoc(cloudant, id, (d) => (d.type === 'gnap_questions' && d.userId === userId ? add(d) : false));
  if (!done) {
    const fresh = { _id: id, type: 'gnap_questions', userId, createdAt: at, sets: [] };
    add(fresh);
    try { await cloudant.saveDocument(GNAP_DB, fresh); } catch (e) {
      if (e?.statusCode !== 409) throw e;
      await updateDoc(cloudant, id, add);
    }
  }
  return set;
}

/**
 * The answers guests got from this patient's MAIA, oldest first; `subject`
 * keeps one guest's, `shown` only those their phone showed (`shownAt`).
 */
export async function guestQuestions(cloudant, userId, { subject, shown = false } = {}) {
  const d = await getDoc(cloudant, questionsIdFor(userId));
  const sets = d && d.type === 'gnap_questions' && d.userId === userId && Array.isArray(d.sets) ? d.sets : [];
  return sets.filter((x) => x && QID.test(String(x.id)) && (subject === undefined || x.subject === subject) && (!shown || !!x.shownAt));
}

/**
 * Their phone showed this answer on screen (`id`, one of `subject`'s): from
 * now on it is in their record of the patient, which holds only what they
 * saw. An answer that came while their screen was kept, or after they left,
 * never is. → the answer, or null when it isn't theirs.
 */
export async function markQuestionsShown(cloudant, userId, { subject, id, at }) {
  let found = null;
  await updateDoc(cloudant, questionsIdFor(userId), (d) => {
    const x = (d.sets || []).find((s) => s?.id === id && s.subject === subject);
    if (!x) return false;
    found = x;
    if (x.shownAt) return false;
    x.shownAt = at;
    return true;
  });
  return found;
}

/** A conversation the patient deleted takes the answers asked about it along. → how many went. */
export async function removeGuestQuestions(cloudant, userId, thread) {
  let gone = 0;
  await updateDoc(cloudant, questionsIdFor(userId), (d) => {
    const kept = (d.sets || []).filter((x) => x?.thread !== thread);
    gone = (d.sets || []).length - kept.length;
    if (!gone) return false;
    d.sets = kept;
    return true;
  });
  return gone;
}

/** One at a time per patient, and at most MAX_PER_HOUR an hour. → a release function, or the reason it was refused. */
export function createQuestionsGate({ now = () => Date.now(), perHour = MAX_PER_HOUR } = {}) {
  const asking = new Set();
  const times = new Map();
  return (userId) => {
    if (asking.has(userId)) return { refused: 'BUSY' };
    const t = now();
    const recent = (times.get(userId) || []).filter((x) => t - x < 60 * 60 * 1000);
    if (recent.length >= perHour) return { refused: 'TOO_MANY' };
    times.set(userId, [...recent, t]);
    asking.add(userId);
    return { release: () => asking.delete(userId) };
  };
}
