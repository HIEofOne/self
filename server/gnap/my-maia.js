/**
 * Me and my MAIA (Documentation/Phone_First_Setup.md §6.9): the patient's own conversation with their twin on the phone, kept as one document per patient in maia_gnap, with topics; only the patient reads it.
 *
 * Each exchange is the patient's words and what came back: the records
 * themselves, or an answer written by their private AI (spec §3.2.4). An
 * exchange is saved as pending before the answer is asked for, so the
 * patient's other devices see it, and a phone that was locked meanwhile finds
 * the answer when it comes back. A topic is a line across the conversation:
 * the private AI no longer sees what came before it.
 *
 * An exchange may belong to a Just me page instead (`thread`, §6.10): asked
 * during the patient's conversation with someone who isn't on MAIA, it shows
 * on that page, the private AI sees only that page's earlier exchanges, and
 * it goes when that page is deleted. Topics are for the patient's own page.
 */
import { GNAP_DB, getDoc, updateDoc } from './store.js';

export const MAX_EXCHANGES = 200;
/** The exchanges since the last topic the private AI sees, as chat turns. */
export const MAX_TURNS = 4;
export const MAX_QUESTION = 1000;
/** How long the twin may take to answer; then the exchange says it took too long. */
export const ANSWER_TIMEOUT_MS = 3 * 60 * 1000;
/** A pending exchange older than this died with its server process. */
export const PENDING_STALE_MS = 5 * 60 * 1000;

export const myMaiaIdFor = (userId) => `my_maia_${userId}`;

/** What the private AI is told about where it is asked. */
export const MY_MAIA_CONTEXT = 'The patient is asking you this on their phone, in their own conversation with you. Nobody else sees it.'
  + ' Leave the patient\'s sharing rules, requests and MAIA settings out of your answer unless the patient asks about them.';
/** …and on a Just me page, during a conversation with someone who isn't on MAIA. */
export const JUST_ME_CONTEXT = 'The patient is asking you this on their phone during a conversation with someone who is not on MAIA: in person, on a phone call or a video call.'
  + ' Only the patient sees your answer; they decide what to say. Keep it short enough to read during the conversation.'
  + ' Leave the patient\'s sharing rules, requests and MAIA settings out of your answer unless the patient asks about them.';
/** Which page an exchange is on: a Just me page's thread, or the patient's own (null). */
export const pageOf = (e) => (e && typeof e.thread === 'string' && e.thread ? e.thread : null);

export async function loadMyMaia(cloudant, userId) {
  const d = await getDoc(cloudant, myMaiaIdFor(userId));
  return d && d.type === 'gnap_my_maia' && d.userId === userId ? d : null;
}

const fresh = (userId, now) => ({
  _id: myMaiaIdFor(userId), type: 'gnap_my_maia', userId, seq: 0, entries: [], createdAt: new Date(now).toISOString()
});

/**
 * Change the patient's conversation, making it on first use. `mutate(doc)`
 * returns false (or { refused: reason }) to leave it as it was; its result is `out`.
 * → { doc, out }
 */
export async function changeMyMaia(cloudant, userId, mutate, now = Date.now()) {
  let out;
  const apply = (d) => {
    out = mutate(d);
    if (out === false || out?.refused) return false;
    d.updatedAt = new Date(now).toISOString();
    return true;
  };
  const id = myMaiaIdFor(userId);
  let doc = await updateDoc(cloudant, id, (d) => (d.type === 'gnap_my_maia' && d.userId === userId ? apply(d) : false));
  if (!doc) {
    const made = fresh(userId, now);
    if (!apply(made)) return { doc: null, out };
    try {
      await cloudant.saveDocument(GNAP_DB, made);
      doc = made;
    } catch (e) {
      // Made by another request at the same moment: change that one.
      if (e?.statusCode !== 409) throw e;
      doc = await updateDoc(cloudant, id, apply);
    }
  }
  return { doc, out };
}

const isPending = (e, now) => e.kind === 'ask' && e.status === 'pending' && now - Date.parse(e.at) < PENDING_STALE_MS;

/** Is the twin still answering something here? */
export const busy = (doc, now = Date.now()) => (doc?.entries || []).some((e) => isPending(e, now));

/** Topics left with nothing before them, or two in a row, say nothing (on the patient's own page; a Just me page has none). */
const tidy = (entries) => {
  let before = null;
  return entries.filter((e) => {
    if (pageOf(e)) return true;
    const keep = e.kind !== 'topic' || (!!before && before.kind !== 'topic');
    if (keep) before = e;
    return keep;
  });
};

/**
 * The patient's words, saved as pending, on their own page or a Just me
 * page (`thread`); `said`: the statement they said it in. Keeps the latest
 * MAX_EXCHANGES. → the entry
 */
export function addQuestion(doc, question, now = Date.now(), { thread = null, said = null } = {}) {
  doc.seq = (doc.seq || 0) + 1;
  const entry = {
    id: `x${doc.seq}`, kind: 'ask', at: new Date(now).toISOString(), question, status: 'pending',
    ...(thread ? { thread } : {}), ...(thread && said ? { said } : {})
  };
  let entries = [...(doc.entries || []), entry];
  const asks = entries.filter((e) => e.kind === 'ask');
  if (asks.length > MAX_EXCHANGES) {
    const keepFrom = asks[asks.length - MAX_EXCHANGES].id;
    entries = entries.slice(entries.findIndex((e) => e.id === keepFrom));
  }
  doc.entries = tidy(entries);
  return entry;
}

/**
 * What came back for an exchange: the records (a read under the patient's
 * own policy, no model), an answer a model wrote, or why there is none.
 */
export function settle(doc, id, result, now = Date.now()) {
  const e = (doc.entries || []).find((x) => x.id === id && x.kind === 'ask');
  if (!e) return false; // deleted meanwhile
  const at = new Date(now).toISOString();
  delete e.records; delete e.unavailable; delete e.access; delete e.answer; delete e.model; delete e.error;
  if (result?.ok && Array.isArray(result.records)) {
    Object.assign(e, { status: 'done', answeredAt: at, generated: false, records: result.records, unavailable: result.unavailable || [], access: result.access || null });
  } else if (result?.ok) {
    Object.assign(e, { status: 'done', answeredAt: at, generated: true, answer: String(result.text || ''), model: result.model || null });
  } else {
    Object.assign(e, { status: 'error', answeredAt: at, error: result?.error || 'ANSWER_FAILED' });
  }
  return e;
}

/** A new topic: a line across the conversation. Nothing to do on an empty one, or right after another. */
export function addTopic(doc, now = Date.now()) {
  const entries = doc.entries || [];
  const own = entries.filter((e) => !pageOf(e));
  if (!own.length || own[own.length - 1].kind === 'topic') return false;
  doc.seq = (doc.seq || 0) + 1;
  const entry = { id: `t${doc.seq}`, kind: 'topic', at: new Date(now).toISOString() };
  doc.entries = [...entries, entry];
  return entry;
}

export function removeEntry(doc, id) {
  const entries = doc.entries || [];
  if (!entries.some((e) => e.id === id)) return false;
  doc.entries = tidy(entries.filter((e) => e.id !== id));
  return true;
}

/** The exchanges of a Just me page go with it. → how many went */
export function removePage(doc, thread) {
  const entries = doc.entries || [];
  const kept = entries.filter((e) => pageOf(e) !== thread);
  if (kept.length === entries.length) return false;
  doc.entries = tidy(kept);
  return entries.length - kept.length;
}

/** The patient's own page cleared: what is on Just me pages stays with them. → whether anything went */
export function clearOwn(doc) {
  const entries = doc.entries || [];
  const kept = entries.filter((e) => pageOf(e));
  if (kept.length === entries.length) return false;
  doc.entries = kept;
  return true;
}

/** The private AI's view of this topic (or of this Just me page): its earlier questions and the answers it wrote. */
export function historyOf(doc, thread = null) {
  const entries = (doc?.entries || []).filter((e) => pageOf(e) === (thread || null));
  let from = 0;
  entries.forEach((e, i) => { if (e.kind === 'topic') from = i + 1; });
  return entries.slice(from)
    .filter((e) => e.kind === 'ask' && e.status === 'done' && e.answer)
    .slice(-MAX_TURNS)
    .flatMap((e) => [{ role: 'user', content: e.question }, { role: 'assistant', content: e.answer }]);
}

/** What the patient's phones show. A pending exchange whose server stopped shows as not finished. */
export function myMaiaView(doc, now = Date.now()) {
  const entries = (doc?.entries || []).map((e) => {
    if (e.kind === 'ask' && e.status === 'pending' && !isPending(e, now)) return { ...e, status: 'error', error: 'STALLED' };
    const { access, ...shown } = e;
    return shown;
  });
  return { entries, busy: busy(doc, now) };
}
