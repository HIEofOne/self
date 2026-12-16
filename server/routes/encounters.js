/**
 * Listening in an encounter (Documentation/Blinded_Notary_Spec.md §4.4): the patient's phone or their invited physician's phone streams the room's audio to the speech service with a token from here, sends back each finished statement, and has each voice named once; what the physician says is drafted into a request they can send with one tap.
 *
 *   GET    /api/user-groups/encounters                        the patient's phone (and the Mobile Preview's two)
 *   POST   /api/user-groups/encounters/:thread/:op            listen | beat | said | voice | stop | claim
 *   DELETE /api/user-groups/encounters/:thread                the patient deletes what was said
 *   GET    /gnap/clinician/patients/:asId/encounters          the invited physician's phone: their own conversations only
 *   POST   /gnap/clinician/patients/:asId/encounters/:thread/:op
 *
 * Listening is the patient's choice (feature `encounter-listening`, which
 * names the company the audio goes to), and needs ASSEMBLYAI_API_KEY on the
 * host. The drafter sees only the physician's words, never the record.
 */
import { randomBytes } from 'crypto';
import { isFeatureEnabled } from '../edition.js';
import { requestedUserId } from '../utils/api-guard.js';
import { isThreadId } from '../gnap/grants.js';
import { clinicianOfSession, clinicianStanding } from '../gnap/invitations.js';
import { getDoc } from '../gnap/store.js';
import {
  BEAT_MS, SESSIONS_PER_DAY,
  newEncounter, loadEncounter, changeEncounter, listEncounters, deleteEncounter, encounterView,
  startListening, beat, stopListening, addStatements, nameVoice, nameStatement, needsDraft, setSuggestion, claimStatement, stopByCommand
} from '../gnap/encounters.js';
import { SPEECH_PROVIDER } from '../speech.js';

const USERS_DB = 'maia_users';
const AS_REQUESTS_DB = 'maia_as_requests';
export const FEATURE = 'encounter-listening';
const OPS = new Set(['listen', 'beat', 'said', 'voice', 'stop', 'claim']);

export default function setupEncounterRoutes(app, { cloudant, speech, drafter = null, log = (m) => console.warn(m) }) {
  const getUser = (userId) => cloudant.getDocument(USERS_DB, userId).catch(() => null);
  const sessionUser = (req, res) => {
    const userId = requestedUserId(req) || req.session?.userId;
    if (!userId || req.session?.userId !== userId) { res.status(401).json({ success: false, error: 'NOT_AUTHENTICATED' }); return null; }
    return userId;
  };
  const fail = (res, status, error, extra = {}) => res.status(status).json({ success: false, error, ...extra });

  // Drafts run after the phone is answered; the phones hear of each when it is saved.
  const drafting = new Set();
  // One conversation's drafts run one after another: one model call at a time, and each saved before the next.
  const chains = new Map();
  const draftFrom = (userId, thread, statements) => {
    if (typeof drafter !== 'function') return;
    const key = `${userId}\n${thread}`;
    for (const s of statements.filter(needsDraft)) {
      const job = (chains.get(key) || Promise.resolve()).then(async () => {
        try {
          // Put to MAIA (its name first): a question that names no category is asked of the whole picture (draft.js).
          const result = await drafter({ text: s.text, toMaia: !!s.toMaia });
          await changeEncounter(cloudant, userId, thread, (d) => setSuggestion(d, s.id, result));
        } catch (e) { log(`[encounters] draft failed: ${e?.message || e}`); }
      });
      chains.set(key, job);
      drafting.add(job);
      void job.finally(() => { drafting.delete(job); if (chains.get(key) === job) chains.delete(key); });
    }
  };

  const sessionsToday = async (userId, now) => {
    const dayAgo = now - 24 * 60 * 60 * 1000;
    return (await listEncounters(cloudant, userId)).reduce((n, d) => n + (d.sessions || []).filter((s) => Date.parse(s.at) > dayAgo).length, 0);
  };

  /** One step from a listening phone, for either side. `who` says who may act on this conversation. */
  const step = async (req, res, { userId, userDoc, side, thread, op, who }) => {
    const body = req.body || {};
    const now = Date.now();
    if (!isThreadId(thread) || !OPS.has(op)) return fail(res, 400, 'INVALID_REQUEST');
    const existing = await loadEncounter(cloudant, userId, thread);
    if (existing && !who.mayUse(existing)) return fail(res, 404, 'NOT_FOUND');
    if (op !== 'stop' && op !== 'claim' && !isFeatureEnabled(FEATURE, userDoc)) return fail(res, 403, 'LISTENING_OFF');

    if (op === 'listen') {
      if (!speech?.configured?.()) return fail(res, 503, 'SPEECH_NOT_CONFIGURED');
      if (await sessionsToday(userId, now) >= SESSIONS_PER_DAY) return fail(res, 429, 'TOO_MANY_TODAY');
      const session = randomBytes(12).toString('base64url');
      const made = await who.create(thread);
      if (!made) return fail(res, 404, 'NOT_FOUND');
      const { out } = await changeEncounter(cloudant, userId, thread,
        (d) => startListening(d, { by: side, session, now, takeOver: !!body.takeOver }), { create: () => made });
      if (out?.error === 'LISTENING_ELSEWHERE') return fail(res, 409, out.error, { by: out.by });
      if (out?.error) return fail(res, 400, out.error);
      let stream;
      try { stream = await speech.session(); } catch (e) {
        log(`[encounters] speech token failed: ${e?.message || e}`);
        await changeEncounter(cloudant, userId, thread, (d) => stopListening(d, { session }));
        return fail(res, 502, 'SPEECH_UNAVAILABLE');
      }
      return res.json({ success: true, session, beatMs: BEAT_MS, ...stream });
    }

    if (!existing) return fail(res, 404, 'NOT_FOUND');
    const session = String(body.session || '');
    const { out } = await changeEncounter(cloudant, userId, thread, (d) => {
      if (op === 'beat') return beat(d, { session, now });
      // stop: the listening phone stops itself, or the other phone confirms "stop listening" that its person said
      if (op === 'stop') return body.statement ? stopByCommand(d, { id: String(body.statement), side, now }) : stopListening(d, { session, now });
      if (op === 'said') return addStatements(d, body.items, { session, now });
      // claim: a phone takes its own person's statement put to MAIA, to send or ask it once (any of their phones, not only the listening one)
      if (op === 'claim') return claimStatement(d, { id: String(body.statement || ''), by: body.by, side, now });
      // voice: one of a voice's statements names the whole voice, from either phone (or, from the listening phone, the voice itself)
      return body.statement ? nameStatement(d, { id: String(body.statement), speaker: body.speaker, now })
        : nameVoice(d, { session, voice: body.voice, speaker: body.speaker, now });
    });
    if (out?.error === 'NOT_LISTENING') return fail(res, 409, out.error);
    if (out?.error === 'NOT_FOUND') return fail(res, 404, out.error);
    if (out?.error === 'FULL') return fail(res, 413, out.error);
    if (out?.error === 'CLAIMED' || out?.error === 'SENT') return fail(res, 409, out.error);
    if (out?.error) return fail(res, 400, out.error);
    const changed = op === 'said' ? out.added : op === 'voice' ? out.changed : [];
    draftFrom(userId, thread, changed);
    return res.json({ success: true, ...(op === 'said' ? { added: changed.map((s) => s.id) } : {}) });
  };

  // ── The patient's side ────────────────────────────────────────────────

  app.get('/api/user-groups/encounters', async (req, res) => {
    const userId = sessionUser(req, res);
    if (!userId) return;
    res.set('Cache-Control', 'no-store');
    try {
      const userDoc = await getUser(userId);
      const docs = await listEncounters(cloudant, userId);
      const now = Date.now();
      res.json({
        success: true, enabled: isFeatureEnabled(FEATURE, userDoc), configured: !!speech?.configured?.(), provider: SPEECH_PROVIDER,
        encounters: docs.map((d) => encounterView(d, { side: 'patient', now })),
        // The Mobile Preview draws the physician's phone too, from the patient's own MAIA.
        ...(req.query.preview === '1' ? { physician: docs.map((d) => encounterView(d, { side: 'physician', now })) } : {})
      });
    } catch (e) {
      console.error('[encounters] list failed:', e?.message || e);
      fail(res, 500, 'Failed to load what was said');
    }
  });

  app.post('/api/user-groups/encounters/:thread/:op', async (req, res) => {
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      const userDoc = await getUser(userId);
      if (!userDoc) return fail(res, 404, 'NOT_FOUND');
      // The patient may listen in any of their conversations; the physician's name comes from the request it is with,
      // or, for a guest who just arrived and hasn't written yet, from their invitation (Activate listening, v0.22).
      const who = {
        mayUse: () => true,
        create: async (thread) => {
          const rowId = String(req.body?.row || '');
          const row = rowId.startsWith('asreq_') ? await cloudant.getDocument(AS_REQUESTS_DB, rowId).catch(() => null) : null;
          const mine = row && row.type === 'as_request' && row.userId === userId ? row : null;
          const invId = String(req.body?.invitation || '');
          const inv = !mine && invId.startsWith('inv_') ? await getDoc(cloudant, invId) : null;
          const guest = inv && inv.type === 'gnap_invitation' && inv.userId === userId && inv.subject && !inv.withdrawnAt ? inv : null;
          return newEncounter({
            userId, thread, subject: mine?.invitee || guest?.subject || null,
            physicianName: mine?.requester?.name || guest?.redeemerName || guest?.name || ''
          });
        }
      };
      await step(req, res, { userId, userDoc, side: 'patient', thread: req.params.thread, op: req.params.op, who });
    } catch (e) {
      console.error('[encounters] patient step failed:', e?.message || e);
      if (!res.headersSent) fail(res, 500, 'Failed');
    }
  });

  app.delete('/api/user-groups/encounters/:thread', async (req, res) => {
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      if (!isThreadId(req.params.thread)) return fail(res, 400, 'INVALID_REQUEST');
      const gone = await deleteEncounter(cloudant, userId, req.params.thread);
      if (!gone) return fail(res, 404, 'NOT_FOUND');
      res.json({ success: true });
    } catch (e) {
      console.error('[encounters] delete failed:', e?.message || e);
      fail(res, 500, 'Failed to delete');
    }
  });

  // ── The invited physician's side ──────────────────────────────────────

  const standing = async (req, res) => {
    const clin = await clinicianOfSession(cloudant, req);
    if (!clin) { fail(res, 401, 'SIGN_IN'); return null; }
    const inv = await clinicianStanding(cloudant, clin, req.params.asId);
    if (!inv) { fail(res, 404, 'NOT_INVITED'); return null; }
    const userDoc = await getUser(inv.userId);
    if (!userDoc) { fail(res, 404, 'NOT_INVITED'); return null; }
    return { clin, inv, userDoc };
  };

  app.get('/gnap/clinician/patients/:asId/encounters', async (req, res) => {
    if (!isFeatureEnabled('gnap')) return fail(res, 404, 'NOT_FOUND');
    res.set('Cache-Control', 'no-store');
    try {
      const s = await standing(req, res);
      if (!s) return;
      const docs = await listEncounters(cloudant, s.inv.userId, { subject: s.inv.subject });
      const now = Date.now();
      res.json({
        success: true, enabled: isFeatureEnabled(FEATURE, s.userDoc), configured: !!speech?.configured?.(), provider: SPEECH_PROVIDER,
        encounters: docs.map((d) => encounterView(d, { side: 'physician', now }))
      });
    } catch (e) {
      console.error('[encounters] clinician list failed:', e?.message || e);
      if (!res.headersSent) fail(res, 500, 'Failed to load what was said');
    }
  });

  app.post('/gnap/clinician/patients/:asId/encounters/:thread/:op', async (req, res) => {
    if (!isFeatureEnabled('gnap')) return fail(res, 404, 'NOT_FOUND');
    try {
      const s = await standing(req, res);
      if (!s) return;
      // Only their own conversations with this patient.
      const who = {
        mayUse: (d) => !!d.subject && d.subject === s.inv.subject,
        create: async (thread) => newEncounter({ userId: s.inv.userId, thread, subject: s.inv.subject, physicianName: s.clin.name || '' })
      };
      await step(req, res, { userId: s.inv.userId, userDoc: s.userDoc, side: 'physician', thread: req.params.thread, op: req.params.op, who });
    } catch (e) {
      console.error('[encounters] clinician step failed:', e?.message || e);
      if (!res.headersSent) fail(res, 500, 'Failed');
    }
  });

  /** For tests: wait for the drafts started so far. */
  return { settled: () => Promise.all([...drafting]) };
}

