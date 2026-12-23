/**
 * Me and my MAIA (Documentation/Phone_First_Setup.md §6.9): the routes of the patient's own conversation with their twin, the first page of their phone, under their own policy and with no request (spec §3.2.4).
 *
 *   GET    /api/user-groups/my-maia             the exchanges, and whether the twin is answering
 *   POST   /api/user-groups/my-maia/ask         { text, thread?, said? } one exchange: the records, or an answer written by AI;
 *                                                on a Just me page (`thread`, Phone_First_Setup.md §6.10), said there or not
 *   POST   /api/user-groups/my-maia/topic       a new topic: the private AI forgets what came before
 *   DELETE /api/user-groups/my-maia/:entryId    one exchange, or a topic line
 *   DELETE /api/user-groups/my-maia             the whole conversation (Just me pages keep theirs)
 *   POST   /api/user-groups/my-maia/questions   { thread } the three questions to ask in that conversation (gnap/questions.js,
 *                                                §6.11): written by their private AI, never saved, the conversation untouched
 *
 * Personal AS edition only. Only the patient's own session reads or changes
 * it; it never reaches a physician's phone, a request or a doctor's record.
 */
import { getEdition, isGroupOnlyHost } from '../edition.js';
import { requestedUserId } from '../utils/api-guard.js';
import { GNAP_DB } from '../gnap/store.js';
import { isThreadId } from '../gnap/grants.js';
import { loadEncounter } from '../gnap/encounters.js';
import { publishChange, MY_MAIA_EVENT } from '../gnap/events.js';
import { isConversationId } from '../gnap/conversations.js';
import { readConversation, questionsContext, createQuestionsGate } from '../gnap/questions.js';
import { loadVisit } from '../gnap/visit.js';
import {
  ANSWER_TIMEOUT_MS, MAX_QUESTION, MY_MAIA_CONTEXT, JUST_ME_CONTEXT, myMaiaIdFor, loadMyMaia, changeMyMaia, busy, addQuestion, settle, addTopic, removeEntry, clearOwn, historyOf, myMaiaView
} from '../gnap/my-maia.js';

const USERS_DB = 'maia_users';

/** The answer, or TIMEOUT once `ms` pass (a late answer is dropped), or ANSWER_FAILED. */
const answerWithin = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ ok: false, error: 'TIMEOUT' }), ms);
  promise.then(
    (r) => { clearTimeout(timer); resolve(r); },
    (e) => { clearTimeout(timer); console.warn('[my-maia] ask failed:', e?.message || e); resolve({ ok: false, error: 'ANSWER_FAILED' }); }
  );
});

export function setupMyMaiaRoutes(app, { cloudant, auditLog = null, gnapHooks = {}, now = () => Date.now(), answerTimeoutMs = ANSWER_TIMEOUT_MS }) {
  const patientOf = (req, res, next) => {
    if (getEdition() !== 'personal-as' || isGroupOnlyHost()) { next(); return null; }
    const userId = requestedUserId(req) || req.session?.userId;
    if (!userId || req.session?.userId !== userId) {
      res.status(401).json({ success: false, error: 'NOT_AUTHENTICATED' });
      return null;
    }
    return userId;
  };
  const view = async (res, userId) => res.json({ success: true, ...myMaiaView(await loadMyMaia(cloudant, userId), now()) });
  const fail = (res, where, e) => {
    console.error(`[my-maia] ${where} failed:`, e?.message || e);
    res.status(500).json({ success: false, error: 'FAILED' });
  };

  app.get('/api/user-groups/my-maia', async (req, res, next) => {
    const userId = patientOf(req, res, next);
    if (!userId) return;
    try { await view(res, userId); } catch (e) { fail(res, 'read', e); }
  });

  // The patient's words go the way asking the twin in a visit does
  // (patientAsk): a read returns the records, a question goes to their
  // private AI. Saved as pending first; one at a time.
  app.post('/api/user-groups/my-maia/ask', async (req, res, next) => {
    const userId = patientOf(req, res, next);
    if (!userId) return;
    const text = typeof req.body?.text === 'string' ? req.body.text.replace(/\r\n/g, '\n').trim() : '';
    if (!text || text.length > MAX_QUESTION) return res.status(400).json({ success: false, error: `A question is 1 to ${MAX_QUESTION} characters` });
    // On a Just me page: only one of the patient's own, with no guest.
    const thread = req.body?.thread == null ? null : String(req.body.thread);
    const said = typeof req.body?.said === 'string' && /^s\d{1,6}$/.test(req.body.said) ? req.body.said : null;
    if (thread !== null && !isThreadId(thread)) return res.status(400).json({ success: false, error: 'INVALID_REQUEST' });
    try {
      if (thread && !(await loadEncounter(cloudant, userId, thread))?.solo) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      const userDoc = await cloudant.getDocument(USERS_DB, userId).catch(() => null);
      if (!userDoc) return res.status(404).json({ success: false, error: 'User not found' });
      let history = [];
      const { doc, out: entry } = await changeMyMaia(cloudant, userId, (d) => {
        if (busy(d, now())) return { refused: 'BUSY' };
        history = historyOf(d, thread);
        return addQuestion(d, text, now(), { thread, said });
      }, now());
      // A refused change leaves the document as it was, and says why.
      if (!doc || !entry?.id) return res.status(409).json({ success: false, error: entry?.refused || 'BUSY' });
      const result = typeof gnapHooks.patientAsk === 'function'
        ? await answerWithin(Promise.resolve().then(() => gnapHooks.patientAsk({ userDoc, text, history, context: thread ? JUST_ME_CONTEXT : MY_MAIA_CONTEXT })), answerTimeoutMs)
        : { ok: false, error: 'NO_ANSWERS' };
      // patientAsk logged it, as asking the twin in a visit is (gnap_patient_asked, without the words).
      const { out: settled } = await changeMyMaia(cloudant, userId, (d) => settle(d, entry.id, result, now()), now());
      if (!result.ok) {
        return res.status(result.error === 'NO_AGENT' ? 409 : 503).json({ success: false, error: result.error, entry: settled || null });
      }
      return res.json({ success: true, entry: settled || null });
    } catch (e) { fail(res, 'ask', e); }
  });

  // The three questions to ask (Phone_First_Setup.md §6.11): the patient
  // swiped past their last conversation. Their private AI is told that
  // conversation and answers; the answer goes back to this phone only.
  const questionsGate = createQuestionsGate({ now });
  app.post('/api/user-groups/my-maia/questions', async (req, res, next) => {
    const userId = patientOf(req, res, next);
    if (!userId) return;
    const thread = req.body?.thread;
    if (!isConversationId(thread)) return res.status(400).json({ success: false, error: 'thread is not a conversation id' });
    let gate = null;
    try {
      const userDoc = await cloudant.getDocument(USERS_DB, userId).catch(() => null);
      if (!userDoc) return res.status(404).json({ success: false, error: 'User not found' });
      const conv = await readConversation(cloudant, userId, thread);
      if (!conv.found) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      gate = questionsGate(userId);
      if (gate.refused) return res.status(429).json({ success: false, error: gate.refused });
      const visit = await loadVisit(cloudant, userId, now()).catch(() => null);
      const context = questionsContext({ ...conv, visitOn: visit?.thread === thread });
      const result = typeof gnapHooks.patientQuestions === 'function'
        ? await answerWithin(Promise.resolve().then(() => gnapHooks.patientQuestions({ userDoc, context })), answerTimeoutMs)
        : { ok: false, error: 'NO_ANSWERS' };
      if (!result.ok) return res.status(result.error === 'NO_AGENT' ? 409 : 503).json({ success: false, error: result.error });
      return res.json({ success: true, thread, text: result.text, model: result.model || null, at: new Date(now()).toISOString() });
    } catch (e) { fail(res, 'questions', e); } finally { gate?.release?.(); }
  });

  app.post('/api/user-groups/my-maia/topic', async (req, res, next) => {
    const userId = patientOf(req, res, next);
    if (!userId) return;
    try {
      await changeMyMaia(cloudant, userId, (d) => addTopic(d, now()), now());
      await view(res, userId);
    } catch (e) { fail(res, 'topic', e); }
  });

  app.delete('/api/user-groups/my-maia/:entryId', async (req, res, next) => {
    const userId = patientOf(req, res, next);
    if (!userId) return;
    try {
      const { out } = await changeMyMaia(cloudant, userId, (d) => removeEntry(d, String(req.params.entryId)), now());
      if (!out) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      auditLog?.logEvent?.({ type: 'gnap_my_maia_deleted', userId, ip: req.ip, details: { what: 'entry' } });
      await view(res, userId);
    } catch (e) { fail(res, 'delete', e); }
  });

  app.delete('/api/user-groups/my-maia', async (req, res, next) => {
    const userId = patientOf(req, res, next);
    if (!userId) return;
    try {
      const doc = await loadMyMaia(cloudant, userId);
      // What was asked on Just me pages stays with them (their own trash deletes it).
      if (doc && (doc.entries || []).some((e) => e.thread)) await changeMyMaia(cloudant, userId, clearOwn, now());
      else if (doc) {
        await cloudant.deleteDocument(GNAP_DB, myMaiaIdFor(userId));
        publishChange(userId, { id: MY_MAIA_EVENT }); // a deletion is not a save, so the phones are told here
      }
      auditLog?.logEvent?.({ type: 'gnap_my_maia_deleted', userId, ip: req.ip, details: { what: 'all' } });
      await view(res, userId);
    } catch (e) { fail(res, 'delete all', e); }
  });
}
