/**
 * Me and my MAIA (Documentation/Phone_First_Setup.md §6.9): the routes of the patient's own conversation with their twin, the first page of their phone, under their own policy and with no request (spec §3.2.4).
 *
 *   GET    /api/user-groups/my-maia             the exchanges, and whether the twin is answering
 *   POST   /api/user-groups/my-maia/ask         { text } one exchange: the records, or an answer written by AI
 *   POST   /api/user-groups/my-maia/topic       a new topic: the private AI forgets what came before
 *   DELETE /api/user-groups/my-maia/:entryId    one exchange, or a topic line
 *   DELETE /api/user-groups/my-maia             the whole conversation
 *
 * Personal AS edition only. Only the patient's own session reads or changes
 * it; it never reaches a physician's phone, a request or a doctor's record.
 */
import { getEdition, isGroupOnlyHost } from '../edition.js';
import { requestedUserId } from '../utils/api-guard.js';
import { GNAP_DB } from '../gnap/store.js';
import { publishChange, MY_MAIA_EVENT } from '../gnap/events.js';
import {
  ANSWER_TIMEOUT_MS, MAX_QUESTION, MY_MAIA_CONTEXT, myMaiaIdFor, loadMyMaia, changeMyMaia, busy, addQuestion, settle, addTopic, removeEntry, historyOf, myMaiaView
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
    try {
      const userDoc = await cloudant.getDocument(USERS_DB, userId).catch(() => null);
      if (!userDoc) return res.status(404).json({ success: false, error: 'User not found' });
      let history = [];
      const { doc, out: entry } = await changeMyMaia(cloudant, userId, (d) => {
        if (busy(d, now())) return { refused: 'BUSY' };
        history = historyOf(d);
        return addQuestion(d, text, now());
      }, now());
      // A refused change leaves the document as it was, and says why.
      if (!doc || !entry?.id) return res.status(409).json({ success: false, error: entry?.refused || 'BUSY' });
      const result = typeof gnapHooks.patientAsk === 'function'
        ? await answerWithin(Promise.resolve().then(() => gnapHooks.patientAsk({ userDoc, text, history, context: MY_MAIA_CONTEXT })), answerTimeoutMs)
        : { ok: false, error: 'NO_ANSWERS' };
      // patientAsk logged it, as asking the twin in a visit is (gnap_patient_asked, without the words).
      const { out: settled } = await changeMyMaia(cloudant, userId, (d) => settle(d, entry.id, result, now()), now());
      if (!result.ok) {
        return res.status(result.error === 'NO_AGENT' ? 409 : 503).json({ success: false, error: result.error, entry: settled || null });
      }
      return res.json({ success: true, entry: settled || null });
    } catch (e) { fail(res, 'ask', e); }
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
      if (await loadMyMaia(cloudant, userId)) {
        await cloudant.deleteDocument(GNAP_DB, myMaiaIdFor(userId));
        publishChange(userId, { id: MY_MAIA_EVENT }); // a deletion is not a save, so the phones are told here
      }
      auditLog?.logEvent?.({ type: 'gnap_my_maia_deleted', userId, ip: req.ip, details: { what: 'all' } });
      await view(res, userId);
    } catch (e) { fail(res, 'delete all', e); }
  });
}
