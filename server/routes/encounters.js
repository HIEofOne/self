/**
 * Listening in an encounter (Documentation/Blinded_Notary_Spec.md §4.4): the patient's phone or their invited physician's phone streams the room's audio to the speech service with a token from here, sends back each finished statement, and has each voice named once; what the physician says is drafted into a request they can send with one tap.
 *
 *   GET    /api/user-groups/encounters                        the patient's phone (and the Mobile Preview's two)
 *   POST   /api/user-groups/encounters/:thread/:op            listen | beat | said | voice | stop | claim | page | end | just-me
 *   DELETE /api/user-groups/encounters/:thread                the patient deletes what was said
 *   GET    /gnap/clinician/patients/:asId/encounters          the invited physician's phone: their own conversations only
 *   POST   /gnap/clinician/patients/:asId/encounters/:thread/:op
 *
 * The lists also say which visit is going on (gnap/visit.js): every phone
 * and window is drawn from that, so one that slept, reloaded or was looking
 * elsewhere goes back to it, and listening that was interrupted goes on.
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
  BEAT_MS, SESSIONS_PER_DAY, RESUMES_PER_DAY, listeningOf,
  newEncounter, loadEncounter, changeEncounter, listEncounters, deleteEncounter, encounterView,
  startListening, beat, stopListening, addStatements, nameVoice, nameStatement, needsDraft, setSuggestion, claimStatement, stopByCommand
} from '../gnap/encounters.js';
import { loadVisit, openVisit, endVisit, movePage, noteListening, listeningState, visitView, endedByPatient, visitIdFor, declineListening } from '../gnap/visit.js';
import { isGuestHere } from '../gnap/events.js';
import { SPEECH_PROVIDER } from '../speech.js';

const USERS_DB = 'maia_users';
const AS_REQUESTS_DB = 'maia_as_requests';
export const FEATURE = 'encounter-listening';
const iso = (ms) => new Date(ms).toISOString();
const OPS = new Set(['listen', 'beat', 'said', 'voice', 'stop', 'claim', 'page', 'end', 'just-me', 'not-now']);
/** What works without the listening feature: ending things, the visit itself, and saying no to listening. */
const ALWAYS = new Set(['stop', 'claim', 'page', 'end', 'just-me', 'not-now']);
/** A browser's own name for itself, so the one that was listening goes on (src/speech/visitListening.ts). */
const deviceOf = (v) => (typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v) ? v : null);

export default function setupEncounterRoutes(app, { cloudant, speech, drafter = null, log = (m) => console.warn(m), now: clock = () => Date.now() }) {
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

  const sessionsToday = async (userId, now, resumed) => {
    const dayAgo = now - 24 * 60 * 60 * 1000;
    return (await listEncounters(cloudant, userId)).reduce((n, d) => n + (d.sessions || []).filter((s) => Date.parse(s.at) > dayAgo && !!s.resumed === resumed).length, 0);
  };

  /** One step from a listening phone, for either side. `who` says who may act on this conversation. */
  const step = async (req, res, { userId, userDoc, side, thread: asked, op, who }) => {
    const body = req.body || {};
    const now = clock();
    let thread = asked;
    if (!isThreadId(thread) || !OPS.has(op)) return fail(res, 400, 'INVALID_REQUEST');
    let existing = await loadEncounter(cloudant, userId, thread);
    if (existing && !who.mayUse(existing)) return fail(res, 404, 'NOT_FOUND');
    if (!ALWAYS.has(op) && !isFeatureEnabled(FEATURE, userDoc)) return fail(res, 403, 'LISTENING_OFF');
    const visit = await loadVisit(cloudant, userId, now);

    // The patient ends the visit; a guest's ends when they sign out.
    if (op === 'end') {
      if (side !== 'patient') return fail(res, 404, 'NOT_FOUND');
      return res.json({ success: await endVisit(cloudant, userId, { thread, by: 'patient' }, now) });
    }
    // "Not now" to Activate listening: the patient's phones stop asking for this visit.
    if (op === 'not-now') {
      if (side !== 'patient') return fail(res, 404, 'NOT_FOUND');
      if (!(await declineListening(cloudant, userId, thread, now))) return fail(res, 409, 'NO_VISIT');
      return res.json({ success: true });
    }
    // Just me (Phone_First_Setup.md §6.10): a visit with no guest, on a fresh page, for a conversation with someone who isn't on MAIA.
    // It takes the place of the visit going on, as the next guest's would. (Listening there is still the patient's choice.)
    if (op === 'just-me') {
      if (side !== 'patient') return fail(res, 404, 'NOT_FOUND');
      if (existing && !existing.solo) return fail(res, 409, 'NOT_NEW');
      await changeEncounter(cloudant, userId, thread, (d) => { d.solo = true; return true; }, { create: () => newEncounter({ userId, thread, solo: true, now }) });
      await openVisit(cloudant, { userId, thread, subject: null, physicianName: '', how: 'just-me' }, now);
      return res.json({ success: true, thread });
    }
    // "New conversation" in a visit, from either phone: both go to the fresh page, and listening goes on there.
    if (op === 'page') {
      if (!visit || visit.thread !== thread || !existing || !isThreadId(body.to) || body.to === thread) return fail(res, 409, 'NO_VISIT');
      if (!(await movePage(cloudant, visit, body.to, now))) return fail(res, 409, 'NO_VISIT');
      return res.json({ success: true, thread: body.to });
    }

    if (op === 'listen') {
      if (!speech?.configured?.()) return fail(res, 503, 'SPEECH_NOT_CONFIGURED');
      const device = deviceOf(body.device);
      // Going on after an interruption, with nobody's tap: only the phone that was listening, in the same visit, and not for long.
      const resumed = !!body.resume;
      if (resumed && (side !== 'patient' || !device || visit?.thread !== thread || visit.listen?.device !== device || listeningState(visit, existing, now) === 'off')) {
        return fail(res, 409, 'NOT_WANTED');
      }
      if (await sessionsToday(userId, now, resumed) >= (resumed ? RESUMES_PER_DAY : SESSIONS_PER_DAY)) return fail(res, 429, 'TOO_MANY_TODAY');
      // One phone listens at a time, in one conversation: the visit's. A guest's phone can't take the patient's visit to another.
      if (visit && visit.thread !== thread) {
        const other = listeningOf(await loadEncounter(cloudant, userId, visit.thread), now);
        if (other && !body.takeOver) return fail(res, 409, 'LISTENING_ELSEWHERE', { by: other.by });
      }
      const session = randomBytes(12).toString('base64url');
      const made = await who.create(thread, visit);
      if (!made) return fail(res, 404, 'NOT_FOUND');
      if (side === 'physician' && visit && visit.subject !== made.subject) return fail(res, 409, 'LISTENING_ELSEWHERE', { by: 'patient' });
      const { doc, out } = await changeEncounter(cloudant, userId, thread,
        // `was`: this page's own session, which MAIA may not know was lost. Another tab of the same browser has another.
        (d) => startListening(d, { by: side, session, now, takeOver: !!body.takeOver || (!!body.was && d.listening?.session === body.was), resumed }), { create: () => made });
      if (out?.error === 'LISTENING_ELSEWHERE') return fail(res, 409, out.error, { by: out.by });
      if (out?.error) return fail(res, 400, out.error);
      await openVisit(cloudant, {
        userId, thread, subject: doc?.subject || made.subject || null, physicianName: doc?.physicianName || made.physicianName || '',
        listen: { wanted: true, by: side, device, at: iso(now) }
      }, now);
      let stream;
      try { stream = await speech.session(); } catch (e) {
        log(`[encounters] speech token failed: ${e?.message || e}`);
        await changeEncounter(cloudant, userId, thread, (d) => stopListening(d, { session }));
        await noteListening(cloudant, userId, thread, resumed ? 'lost' : 'stopped', now);
        return fail(res, 502, 'SPEECH_UNAVAILABLE');
      }
      return res.json({ success: true, session, beatMs: BEAT_MS, ...stream });
    }

    const session = String(body.session || '');
    // The visit went to a fresh page while this phone was speaking for the old one: its session went along.
    if (session && visit && visit.thread !== thread && existing?.listening?.session !== session) {
      const there = await loadEncounter(cloudant, userId, visit.thread);
      if (there && who.mayUse(there) && there.listening?.session === session) { thread = visit.thread; existing = there; }
    }
    if (!existing) return fail(res, 404, 'NOT_FOUND');
    const { out } = await changeEncounter(cloudant, userId, thread, (d) => {
      if (op === 'beat') return beat(d, { session, now });
      // stop: the listening phone stops itself, or the other phone confirms "stop listening" that its person said
      if (op === 'stop') return body.statement ? stopByCommand(d, { id: String(body.statement), side, now }) : stopListening(d, { session, now, own: true });
      if (op === 'said') return addStatements(d, body.items, { session, now });
      // claim: a phone takes its own person's statement put to MAIA, to send or ask it once (any of their phones, not only the listening one)
      if (op === 'claim') return claimStatement(d, { id: String(body.statement || ''), by: body.by, side, now });
      // voice: one of a voice's statements names the whole voice, from either phone (or, from the listening phone, the voice itself)
      // (Someone else may be given a name: what they said is relabelled.)
      return body.statement ? nameStatement(d, { id: String(body.statement), speaker: body.speaker, name: body.name, now })
        : nameVoice(d, { session, voice: body.voice, speaker: body.speaker, name: body.name, now });
    });
    if (out?.error === 'NOT_LISTENING') return fail(res, 409, out.error, { elsewhere: !!listeningOf(existing, now), wanted: visit?.thread === thread && listeningState(visit, existing, now) === 'paused' });
    if (out?.error === 'NOT_FOUND') return fail(res, 404, out.error);
    if (out?.error === 'FULL') return fail(res, 413, out.error);
    if (out?.error === 'CLAIMED' || out?.error === 'SENT') return fail(res, 409, out.error);
    if (out?.error) return fail(res, 400, out.error);
    // Interrupted (a lost connection, a page put away), it goes on by itself; stopped by its person, it doesn't.
    // (A phone another one took over from has nothing to say about it.)
    const holder = existing.listening?.session;
    if (op === 'stop' && (!holder || holder === session || body.statement)) await noteListening(cloudant, userId, thread, body.reason === 'lost' ? 'lost' : 'stopped', now);
    if (op === 'said' || op === 'beat') await noteListening(cloudant, userId, thread, 'alive', now);
    const changed = op === 'said' ? out.added : op === 'voice' ? out.changed : [];
    draftFrom(userId, thread, changed);
    return res.json({ success: true, ...(op === 'said' ? { added: changed.map((s) => s.id) } : {}) });
  };

  /** The visit going on, for a phone's list; `subject` keeps a guest to their own. */
  const visitFor = async (userId, side, now, subject) => {
    const visit = await loadVisit(cloudant, userId, now);
    if (!visit || (subject !== undefined && visit.subject !== subject)) return null;
    return visitView(visit, await loadEncounter(cloudant, userId, visit.thread), { side, here: isGuestHere(userId, visit.subject), now });
  };

  // ── The patient's side ────────────────────────────────────────────────

  app.get('/api/user-groups/encounters', async (req, res) => {
    const userId = sessionUser(req, res);
    if (!userId) return;
    res.set('Cache-Control', 'no-store');
    try {
      const userDoc = await getUser(userId);
      const docs = await listEncounters(cloudant, userId);
      const now = clock();
      res.json({
        success: true, enabled: isFeatureEnabled(FEATURE, userDoc), configured: !!speech?.configured?.(), provider: SPEECH_PROVIDER,
        visit: await visitFor(userId, 'patient', now),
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
        create: async (thread, visit) => {
          if (visit?.thread === thread) return newEncounter({ userId, thread, subject: visit.subject, physicianName: visit.physicianName, solo: visit.how === 'just-me', now: clock() });
          const rowId = String(req.body?.row || '');
          const row = rowId.startsWith('asreq_') ? await cloudant.getDocument(AS_REQUESTS_DB, rowId).catch(() => null) : null;
          const mine = row && row.type === 'as_request' && row.userId === userId ? row : null;
          const invId = String(req.body?.invitation || '');
          const inv = !mine && invId.startsWith('inv_') ? await getDoc(cloudant, invId) : null;
          const guest = inv && inv.type === 'gnap_invitation' && inv.userId === userId && inv.subject && !inv.withdrawnAt ? inv : null;
          return newEncounter({
            userId, thread, subject: mine?.invitee || guest?.subject || null,
            physicianName: mine?.requester?.name || guest?.redeemerName || guest?.name || '', now: clock()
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
      // In the visit going on, the words go and the conversation stays: the phones are in it, and one may be listening.
      const visit = await loadVisit(cloudant, userId, clock());
      const gone = visit?.thread === req.params.thread
        ? (await changeEncounter(cloudant, userId, visit.thread, (d) => { d.statements = []; return true; })).doc
        : await deleteEncounter(cloudant, userId, req.params.thread);
      if (!gone) return fail(res, 404, 'NOT_FOUND');
      res.json({ success: true });
    } catch (e) {
      console.error('[encounters] delete failed:', e?.message || e);
      fail(res, 500, 'Failed to delete');
    }
  });

  // ── The invited physician's side ──────────────────────────────────────

  const standing = async (req, res) => {
    const clin = await clinicianOfSession(cloudant, req, clock());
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
      const now = clock();
      const visit = await visitFor(s.inv.userId, 'physician', now, s.inv.subject);
      // Ended by the patient: their phone says so, and offers to ask to restart (Phone_First_Setup.md §6.10).
      const ended = visit ? null : endedByPatient(await getDoc(cloudant, visitIdFor(s.inv.userId)), s.inv.subject, now);
      res.json({
        success: true, enabled: isFeatureEnabled(FEATURE, s.userDoc), configured: !!speech?.configured?.(), provider: SPEECH_PROVIDER,
        visit, ...(ended ? { ended } : {}),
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
        create: async (thread) => newEncounter({ userId: s.inv.userId, thread, subject: s.inv.subject, physicianName: s.clin.name || '', now: clock() })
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

