/**
 * Listening in an encounter (Blinded_Notary_Spec.md §4.4): one phone listens at a time with a token for the speech service, its statements are kept with the conversation, each voice is named once per session and forgotten after, what the physician says is drafted into a request they send with a tap, and an invited physician sees only their own conversations.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import express from 'express';
import request from 'supertest';
import { generateKeyPairSync } from 'crypto';
import { serve } from '../helpers/serve.js';
import { watchWrites, changeOf } from '../../server/gnap/events.js';
import setupGnapRoutes from '../../server/routes/gnap.js';
import setupGroupRoutes from '../../server/routes/groups.js';
import setupInvitationRoutes from '../../server/routes/invitations.js';
import setupEncounterRoutes from '../../server/routes/encounters.js';
import { signRequest } from '../../server/gnap/httpsig.js';
import { ACCESS_TYPE_V2 } from '../../server/gnap/grants.js';
import {
  newEncounter, startListening, stopListening, beat, addStatements, nameVoice, nameStatement, needsDraft, setSuggestion,
  encounterView, listeningOf, encounterIdFor, claimStatement, markSent, LISTEN_STALE_MS, SESSIONS_PER_DAY, WAKE_MS, CLAIM_MS,
  commandOf, stopByCommand
} from '../../server/gnap/encounters.js';
import { createSpeech, streamUrl, SPEECH_MODEL } from '../../server/speech.js';
import { EDITIONS, getEdition, setEditionForTests } from '../../server/edition.js';

const originalEdition = getEdition();
afterAll(() => setEditionForTests(originalEdition));

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
class FakeCloudant {
  constructor() { this.dbs = new Map(); }
  db(n) { if (!this.dbs.has(n)) this.dbs.set(n, new Map()); return this.dbs.get(n); }
  async getDocument(n, id) { return clone(this.db(n).get(id) || null); }
  async saveDocument(n, doc) { this.db(n).set(doc._id, clone(doc)); return { ok: true }; }
  async deleteDocument(n, id) { this.db(n).delete(id); }
  async getAllDocuments(n) { return [...this.db(n).values()].map(clone); }
  async findDocuments() { return { docs: [] }; }
}

const SPEC = readFileSync(fileURLToPath(new URL('../../Documentation/Blinded_Notary_Spec.md', import.meta.url)), 'utf8');
const T0 = Date.parse('2026-12-13T15:00:00Z');
const THREAD = 'visit-0001-abcdef';

describe('a conversation\'s statements', () => {
  const enc = () => newEncounter({ userId: 'pat01', thread: THREAD, subject: 'subj', physicianName: 'Dr. Lee Park', now: T0 });

  it('are heard by one phone at a time; another takes over only when asked', () => {
    const e = enc();
    expect(startListening(e, { by: 'physician', session: 'sess-aaaa1', now: T0 })).toEqual({ ok: true });
    expect(startListening(e, { by: 'patient', session: 'sess-bbbb2', now: T0 + 1000 })).toEqual({ error: 'LISTENING_ELSEWHERE', by: 'physician' });
    expect(startListening(e, { by: 'patient', session: 'sess-bbbb2', now: T0 + 1000, takeOver: true })).toEqual({ ok: true });
    expect(addStatements(e, [{ text: 'Hello', voice: 'A' }], { session: 'sess-aaaa1', now: T0 + 2000 })).toEqual({ error: 'NOT_LISTENING' });
    // A phone that went quiet no longer holds it.
    expect(listeningOf(e, T0 + 1000 + LISTEN_STALE_MS + 1)).toBeNull();
    expect(startListening(e, { by: 'physician', session: 'sess-cccc3', now: T0 + 1000 + LISTEN_STALE_MS + 1 })).toEqual({ ok: true });
    expect(beat(e, { session: 'sess-bbbb2' })).toEqual({ error: 'NOT_LISTENING' });
  });

  it('take a voice\'s name once, for what it said and says next; the names are forgotten when listening stops', () => {
    const e = enc();
    startListening(e, { by: 'physician', session: 'sess-aaaa1', now: T0 });
    addStatements(e, [{ text: 'What was her last A1c?', voice: 'A' }, { text: 'I think it was in June.', voice: 'B' }, { text: 'Hm.', voice: 'UNKNOWN' }], { session: 'sess-aaaa1', now: T0 + 1 });
    expect(e.statements.map((s) => [s.id, s.voice, s.speaker])).toEqual([['s1', 'A', null], ['s2', 'B', null], ['s3', null, null]]);
    const named = nameVoice(e, { session: 'sess-aaaa1', voice: 'A', speaker: 'physician' });
    expect(named.changed.map((s) => s.id)).toEqual(['s1']);
    const later = addStatements(e, [{ text: 'And her potassium?', voice: 'A' }], { session: 'sess-aaaa1', now: T0 + 2 });
    expect(later.added[0]).toMatchObject({ id: 's4', speaker: 'physician' });
    // One statement without a voice is named on its own, from either phone.
    expect(nameStatement(e, { id: 's3', speaker: 'other' }).changed[0].speaker).toBe('other');
    expect(nameVoice(e, { session: 'sess-aaaa1', voice: 'A', speaker: 'nurse' })).toEqual({ error: 'INVALID_REQUEST' });
    stopListening(e, { session: 'sess-aaaa1' });
    expect(e.voices).toEqual({});
    // The next session's "A" may be anyone: it is asked again.
    startListening(e, { by: 'physician', session: 'sess-dddd4', now: T0 + 3 });
    expect(addStatements(e, [{ text: 'Let us look at the labs.', voice: 'A' }], { session: 'sess-dddd4', now: T0 + 4 }).added[0].speaker).toBeNull();
    expect(e.statements.find((s) => s.id === 's1').speaker).toBe('physician');
  });

  it('suggest a request only from the physician\'s words, shown only on the physician\'s phone', () => {
    const e = enc();
    startListening(e, { by: 'patient', session: 'sess-aaaa1', now: T0 });
    addStatements(e, [{ text: 'What was her last A1c?', voice: 'A' }, { text: 'Fine', voice: 'A' }], { session: 'sess-aaaa1', now: T0 + 1 });
    expect(needsDraft(e.statements[0])).toBe(false);
    nameVoice(e, { session: 'sess-aaaa1', voice: 'A', speaker: 'physician' });
    expect(needsDraft(e.statements[0])).toBe(true);
    expect(needsDraft(e.statements[1])).toBe(false); // one word
    setSuggestion(e, 's1', { ok: true, draft: { action: 'ask', datatypes: ['lab-results'], question: 'What was her last A1c?' }, words: 'Lab Results', by: 'model' });
    const forPhysician = encounterView(e, { side: 'physician', now: T0 + 2 });
    const forPatient = encounterView(e, { side: 'patient', now: T0 + 2 });
    expect(forPhysician.statements[0].suggestion).toMatchObject({ action: 'ask', datatypes: ['lab-results'], words: 'Lab Results' });
    expect(forPatient.statements[0].suggestion).toBeUndefined();
    // The session id only on the phone listening now (it names the voices).
    expect(forPatient.statements[0].session).toBe('sess-aaaa1');
    expect(forPhysician.statements[0].session).toBeUndefined();
    expect(forPhysician.listening).toEqual({ by: 'patient', since: new Date(T0).toISOString() });
    // Named someone else after all: the suggestion goes.
    nameVoice(e, { session: 'sess-aaaa1', voice: 'A', speaker: 'other' });
    expect(e.statements[0].suggestion).toBeNull();
  });

  it('are read by the clinician\'s phone as the specification shows (Listing 10): change the two together', () => {
    const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(SPEC.slice(SPEC.indexOf('*Listing 10')))[1]);
    const session = example.statements[0].session;
    const at = (iso) => Date.parse(iso);
    const e = newEncounter({ userId: 'pat01', thread: example.thread, subject: 's', physicianName: example.physicianName, now: at(example.createdAt) });
    startListening(e, { by: example.listening.by, session, now: at(example.listening.since) });
    const [s1, s2, s3] = example.statements;
    addStatements(e, [{ text: s1.text, voice: s1.voice }, { text: s2.text, voice: s2.voice }], { session, now: at(s1.at) });
    nameVoice(e, { session, voice: s1.voice, speaker: s1.speaker });
    nameVoice(e, { session, voice: s2.voice, speaker: s2.speaker });
    addStatements(e, [{ text: s3.text, voice: s3.voice }], { session, now: at(s3.at) });
    setSuggestion(e, 's1', { ok: false, reason: 'not-a-request' });
    const { words, by, ...draft } = s3.suggestion;
    setSuggestion(e, 's3', { ok: true, draft, words, by });
    expect(encounterView(e, { side: 'physician', now: at(example.updatedAt) + 5000 })).toEqual(example);
    // The patient's phone reads the same, without the drafted request; a phone not listening, without the session.
    const forPatient = encounterView(e, { side: 'patient', now: at(example.updatedAt) + 5000 });
    expect(forPatient.statements.map((s) => Object.keys(s).sort())).toEqual(example.statements.map(() => ['at', 'by', 'id', 'speaker', 'text', 'voice']));
  });

  it('know what was put to MAIA by name, and let one of the physician\'s phones take it to send (v0.21)', () => {
    const e = enc();
    const session = 'sess-aaaa1';
    startListening(e, { by: 'physician', session, now: T0 });
    const say = (text, voice, dt) => addStatements(e, [{ text, voice }], { session, now: T0 + dt });
    say('How do you feel today?', 'A', 1000);
    say('MAIA, what else should I be asking about?', 'A', 2000);
    say('Maya.', 'A', 3000);
    say('I feel fine.', 'B', 4000);
    say('Allergies?', 'A', 6000); // the same voice, just after MAIA's name alone
    say('Maya.', 'A', 10000);
    say('Thanks.', 'A', 10000 + WAKE_MS + 1); // too long after
    expect(e.statements.map((s) => [s.id, !!s.toMaia])).toEqual([
      ['s1', false], ['s2', true], ['s3', false], ['s4', false], ['s5', true], ['s6', false], ['s7', false]
    ]);
    nameVoice(e, { session, voice: 'A', speaker: 'physician' });
    // One word is drafted when it was put to MAIA; MAIA's name alone is not.
    expect(e.statements.map((s) => needsDraft(s))).toEqual([true, true, false, false, true, false, false]);
    expect(claimStatement(e, { id: 's2', by: 'phone-1', now: T0 + 20000 })).toEqual({ error: 'NOT_FOUND' }); // nothing drafted yet
    setSuggestion(e, 's2', { ok: true, draft: { action: 'ask', datatypes: ['patient-summary'], question: 'what else should I be asking about?' }, words: 'an answer from Patient Summary', by: 'whole-picture' });
    setSuggestion(e, 's1', { ok: false, reason: 'not-a-request' });
    const view = encounterView(e, { side: 'physician', now: T0 + 20000 });
    expect(view.statements[1]).toMatchObject({ toMaia: true, suggestion: { toMaia: true, datatypes: ['patient-summary'] } });
    expect(encounterView(e, { side: 'patient', now: T0 + 20000 }).statements[1]).toMatchObject({ toMaia: true });
    expect(encounterView(e, { side: 'patient', now: T0 + 20000 }).statements[1].suggestion).toBeUndefined();
    // Only statements put to MAIA are taken, by one phone at a time, until it is sent.
    expect(claimStatement(e, { id: 's1', by: 'phone-1', now: T0 + 20000 })).toEqual({ error: 'NOT_FOUND' });
    expect(claimStatement(e, { id: 's2', by: 'phone-1', now: T0 + 20000 })).toEqual({ ok: true });
    expect(claimStatement(e, { id: 's2', by: 'phone-2', now: T0 + 21000 })).toEqual({ error: 'CLAIMED' });
    expect(claimStatement(e, { id: 's2', by: 'phone-1', now: T0 + 22000 })).toEqual({ ok: true });
    expect(claimStatement(e, { id: 's2', by: 'phone-2', now: T0 + 22000 + CLAIM_MS })).toEqual({ ok: true });
    markSent(e, 's2', 'asreq_gnap_x');
    expect(claimStatement(e, { id: 's2', by: 'phone-2', now: T0 + 23000 + CLAIM_MS })).toEqual({ error: 'SENT' });
    expect(claimStatement(e, { id: 's2', by: '', now: T0 })).toEqual({ error: 'SENT' });
  });

  it('wait for a name, which either phone gives from any of the voice\'s statements (v0.22)', () => {
    const e = enc();
    const session = 'sess-aaaa1';
    startListening(e, { by: 'patient', session, now: T0 });
    addStatements(e, [{ text: 'How have you been?', voice: 'A' }, { text: 'Better, thanks.', voice: 'B' }, { text: 'Any dizziness?', voice: 'A' }, { text: 'Hm.', voice: 'UNKNOWN' }], { session, now: T0 + 1 });
    const before = encounterView(e, { side: 'physician', now: T0 + 2 });
    expect(before.statements.map((s) => [s.id, !!s.nameMe, s.more ?? null, !!s.held])).toEqual([
      ['s1', true, 1, false], ['s2', true, 0, false], ['s3', false, null, true], ['s4', true, null, false]
    ]);
    // The patient's phone is asked the same: either phone may answer.
    expect(encounterView(e, { side: 'patient', now: T0 + 2 }).statements.map((s) => !!s.nameMe)).toEqual([true, true, false, true]);
    // Named from one statement, as the phone not listening does: the whole voice, and what it says next.
    expect(nameStatement(e, { id: 's1', speaker: 'physician' }).changed.map((s) => s.id)).toEqual(['s1', 's3']);
    expect(addStatements(e, [{ text: 'And your sleep?', voice: 'A' }], { session, now: T0 + 3 }).added[0].speaker).toBe('physician');
    expect(needsDraft(e.statements[0])).toBe(true);
    expect(encounterView(e, { side: 'physician', now: T0 + 4 }).statements.filter((s) => s.nameMe || s.held).map((s) => s.id)).toEqual(['s2', 's4']);
    // A voice from a session that ended is still named from its statements; nothing is remembered for later.
    stopListening(e, { session });
    expect(nameStatement(e, { id: 's2', speaker: 'patient' }).changed.map((s) => s.id)).toEqual(['s2']);
    expect(e.voices).toEqual({});
  });

  it('write MAIA\'s name as MAIA, and take a short command for a command, never for words to MAIA (v0.22)', () => {
    const e = enc();
    const session = 'sess-aaaa1';
    startListening(e, { by: 'patient', session, now: T0 });
    const { added } = addStatements(e, [
      { text: 'Maya, what was my last blood pressure?', voice: 'A' },
      { text: 'My daughter Maya drove me.', voice: 'A' },
      { text: 'Maya, sign out.', voice: 'B' },
      { text: 'Stop listening.', voice: 'A' },
      { text: 'I need to sign out of the portal later.', voice: 'B' }
    ], { session, now: T0 + 1 });
    expect(added.map((s) => [s.text, !!s.toMaia, s.command || null])).toEqual([
      ['MAIA, what was my last blood pressure?', true, null],
      ['My daughter Maya drove me.', false, null],
      ['MAIA, sign out.', false, 'sign-out'],
      ['Stop listening.', false, 'stop-listening'],
      ['I need to sign out of the portal later.', false, null]
    ]);
    nameVoice(e, { session, voice: 'B', speaker: 'physician' });
    expect(needsDraft(e.statements[2])).toBe(false); // a command is never drafted
    expect(encounterView(e, { side: 'patient', now: T0 + 2 }).statements[2]).toMatchObject({ command: 'sign-out' });
    expect(['Log me out please', 'OK, new conversation.', 'MAIA, save the patient record to my files', 'Pause the recording', 'What was her last A1c?', 'Save the date for the colonoscopy']
      .map(commandOf)).toEqual(['sign-out', 'new-conversation', 'save-record', 'stop-listening', null, null]);
  });

  it('let the patient\'s own phone take what they put to MAIA, and stop the listening phone when the other person says so (v0.22)', () => {
    const e = enc();
    const session = 'sess-aaaa1';
    startListening(e, { by: 'patient', session, now: T0 });
    addStatements(e, [{ text: 'MAIA, what was my last blood pressure?', voice: 'A' }, { text: 'Stop listening.', voice: 'B' }], { session, now: T0 + 1 });
    nameVoice(e, { session, voice: 'A', speaker: 'patient' });
    nameVoice(e, { session, voice: 'B', speaker: 'physician' });
    expect(claimStatement(e, { id: 's1', by: 'phone-1', side: 'physician', now: T0 + 2 })).toEqual({ error: 'NOT_FOUND' });
    expect(claimStatement(e, { id: 's1', by: 'phone-1', side: 'patient', now: T0 + 2 })).toEqual({ ok: true });
    expect(claimStatement(e, { id: 's1', by: 'phone-2', side: 'patient', now: T0 + 3 })).toEqual({ error: 'CLAIMED' });
    // Only the person who said "stop listening" confirms it, from their own phone.
    expect(stopByCommand(e, { id: 's2', side: 'patient' })).toEqual({ error: 'NOT_FOUND' });
    expect(stopByCommand(e, { id: 's1', side: 'patient' })).toEqual({ error: 'NOT_FOUND' });
    expect(stopByCommand(e, { id: 's2', side: 'physician' })).toEqual({ ok: true });
    expect(e.listening).toBeNull();
    expect(e.voices).toEqual({});
  });

  it('tell the phones which conversation changed', () => {
    const e = enc();
    expect(changeOf('maia_gnap', e)).toEqual({ userId: 'pat01', id: `encounter:${THREAD}`, subject: 'subj' });
    expect(encounterIdFor('pat01', THREAD)).toMatch(/^enc_[A-Za-z0-9_-]{32}$/);
    expect(encounterIdFor('pat01', THREAD)).not.toContain('pat01');
  });
});

describe('the speech service', () => {
  it('is reached with a short-lived token, never the key, for a medical stream that tells voices apart', async () => {
    const calls = [];
    const speech = createSpeech({
      getKey: () => 'secret-key',
      fetchImpl: async (url, init) => { calls.push({ url, init }); return { ok: true, json: async () => ({ token: 'tok123', expires_in_seconds: 60 }) }; }
    });
    const s = await speech.session();
    expect(calls[0].url).toBe('https://token.assemblyai.com/v1/token');
    expect(calls[0].init.headers.authorization).toBe('secret-key');
    expect(JSON.parse(calls[0].init.body)).toMatchObject({ product: 'streaming', expires_in_seconds: 60, max_session_duration_seconds: 3600 });
    const u = new URL(s.url);
    expect(u.origin + u.pathname).toBe('wss://streaming.assemblyai.com/v3/ws');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      token: 'tok123', speech_model: SPEECH_MODEL, encoding: 'pcm_s16le', sample_rate: '16000', domain: 'medical-v1', speaker_labels: 'true',
      keyterms_prompt: '["MAIA"]'
    });
    expect(s.url).not.toContain('secret-key');
    expect(streamUrl('x')).toContain('inactivity_timeout=600');
  });

  it('falls back to the older token endpoint, and is off without a key', async () => {
    const urls = [];
    const speech = createSpeech({
      getKey: () => 'k',
      fetchImpl: async (url) => { urls.push(url); return url.startsWith('https://token.') ? { ok: false, status: 404, json: async () => ({}) } : { ok: true, json: async () => ({ token: 'old' }) }; }
    });
    expect((await speech.session()).url).toContain('token=old');
    expect(urls[1]).toMatch(/^https:\/\/streaming\.assemblyai\.com\/v3\/token\?expires_in_seconds=60/);
    const off = createSpeech({ getKey: () => '' });
    expect(off.configured()).toBe(false);
    await expect(off.session()).rejects.toMatchObject({ code: 'SPEECH_NOT_CONFIGURED' });
  });
});

describe.each(EDITIONS)('listening at the endpoints, edition "%s"', (edition) => {
  const live = edition === 'personal-as';
  const AS_ID = 'e'.repeat(32);
  let server, cloudant, clock, baseUrl, sessions, configured, drafted, toMaiaDrafts, routes;
  const patient = () => cloudant.db('maia_users').get('pat01');

  const webauthn = {
    registrationOptions: async () => ({ challenge: 'reg' }),
    verifyRegistration: async ({ response }) => (response?.good ? { credentialId: response.id, credentialPublicKey: `pk-${response.id}`, counter: 0 } : null),
    authenticationOptions: async () => ({ challenge: 'auth' }),
    verifyAuthentication: async () => ({ newCounter: 1 })
  };

  beforeEach(async () => {
    setEditionForTests(edition);
    clock = T0;
    sessions = new Map();
    configured = true;
    drafted = [];
    toMaiaDrafts = [];
    cloudant = watchWrites(new FakeCloudant());
    await cloudant.saveDocument('maia_users', {
      _id: 'pat01', userId: 'pat01', email: 'pat@example.com', emailVerified: true, asState: 'active', asId: AS_ID,
      sharingPolicies: [], patientSummary: '**Pat Doe**, 66, F', features: {}
    });
    await cloudant.saveDocument('maia_gnap', { _id: `as_${AS_ID}`, type: 'gnap_as', userId: 'pat01', asId: AS_ID, grants: [] });
    const app = express();
    app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
    app.use((req, _res, next) => {
      const u = req.get('x-test-user');
      const s = req.get('x-test-session');
      if (u) req.session = { userId: u };
      else if (s) { if (!sessions.has(s)) sessions.set(s, {}); req.session = sessions.get(s); } else req.session = {};
      next();
    });
    const privateAsk = Object.assign(async () => ({ text: 'Her last A1c was 6.1% in June.', model: 'patients-own-model' }), { ready: () => true });
    const gnapHooks = setupGnapRoutes(app, {
      cloudant, sendEmail: async () => true, now: () => clock, publicBaseUrl: () => baseUrl,
      answerer: async () => ({ text: 'From the lists.', model: 'm', truncated: false }), answerWaitMs: 2000, privateAsk
    });
    setupGroupRoutes(app, cloudant, { logEvent: () => {} }, { sendEmail: async () => true, gnapHooks });
    setupInvitationRoutes(app, { cloudant, gnapHooks, webauthn, now: () => clock, publicBaseUrl: () => baseUrl });
    routes = setupEncounterRoutes(app, {
      cloudant,
      speech: { configured: () => configured, session: async () => ({ url: 'wss://streaming.assemblyai.com/v3/ws?token=t', sampleRate: 16000, maxSeconds: 3600, provider: 'AssemblyAI' }) },
      drafter: async ({ text, toMaia }) => {
        drafted.push(text);
        if (toMaia) toMaiaDrafts.push(text);
        if (/A1c|potassium/i.test(text)) return { ok: true, draft: { action: 'ask', datatypes: ['lab-results'], question: text }, words: 'Lab Results', by: 'model' };
        return toMaia
          ? { ok: true, draft: { action: 'ask', datatypes: ['patient-summary'], question: text.replace(/^MAIA,\s*/, '') }, words: 'an answer from Patient Summary', by: 'whole-picture' }
          : { ok: false, reason: 'not-a-request' };
      },
      log: () => {}
    });
    server = await serve(app);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  const asPatient = (r) => r.set('x-test-user', 'pat01');
  const step = (thread, op, body = {}) => asPatient(request(server).post(`/api/user-groups/encounters/${thread}/${op}?userId=pat01`)).send({ userId: 'pat01', ...body });
  const list = async (preview = false) => (await asPatient(request(server).get(`/api/user-groups/encounters?userId=pat01${preview ? '&preview=1' : ''}`))).body;
  const turnOn = async () => {
    const d = patient();
    d.features = { 'encounter-listening': { enabledAt: new Date(T0).toISOString() } };
    await cloudant.saveDocument('maia_users', d);
  };

  if (!live) {
    it('doesn\'t listen, and has no physician\'s side', async () => {
      await turnOn();
      expect((await step(THREAD, 'listen')).body.error).toBe('LISTENING_OFF');
      expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/encounters`)).status).toBe(404);
    });
    return;
  }

  it('listens only once the patient turns it on, and only where the host can', async () => {
    expect((await request(server).post(`/api/user-groups/encounters/${THREAD}/listen`).send({ userId: 'pat01' })).status).toBe(401);
    expect((await step(THREAD, 'listen')).body.error).toBe('LISTENING_OFF');
    expect(await list()).toMatchObject({ enabled: false, configured: true, provider: 'AssemblyAI', encounters: [] });
    await turnOn();
    configured = false;
    expect((await step(THREAD, 'listen')).body.error).toBe('SPEECH_NOT_CONFIGURED');
    configured = true;
    const r = await step(THREAD, 'listen');
    expect(r.body).toMatchObject({ success: true, url: 'wss://streaming.assemblyai.com/v3/ws?token=t', sampleRate: 16000, beatMs: 20000 });
    expect(r.body.session).toMatch(/^[A-Za-z0-9_-]{16}$/);
    expect((await list()).encounters[0]).toMatchObject({ thread: THREAD, listening: { by: 'patient' }, statements: [] });
    expect((await step('bad thread!', 'listen')).status).toBe(400);
  });

  it('keeps what was said, names voices, drafts from the physician\'s words; the patient can delete it', async () => {
    await turnOn();
    const { session } = (await step(THREAD, 'listen')).body;
    expect((await step(THREAD, 'said', { session: 'not-the-one-1', items: [{ text: 'x', voice: 'A' }] })).body.error).toBe('NOT_LISTENING');
    const said = await step(THREAD, 'said', { session, items: [{ text: 'What was her last A1c?', voice: 'A' }, { text: 'Around June, I think.', voice: 'B' }] });
    expect(said.body).toEqual({ success: true, added: ['s1', 's2'] });
    // Nobody is named yet, so nothing is drafted.
    await routes.settled();
    expect(drafted).toEqual([]);
    await step(THREAD, 'voice', { session, voice: 'A', speaker: 'physician' });
    await step(THREAD, 'voice', { session, voice: 'B', speaker: 'patient' });
    await step(THREAD, 'said', { session, items: [{ text: 'And her potassium too?', voice: 'A' }, { text: 'Thanks for coming in today.', voice: 'A' }] });
    await routes.settled();
    expect(drafted).toEqual(['What was her last A1c?', 'And her potassium too?', 'Thanks for coming in today.']);
    const both = await list(true);
    expect(both.encounters[0].statements.map((s) => [s.id, s.speaker, !!s.suggestion])).toEqual([['s1', 'physician', false], ['s2', 'patient', false], ['s3', 'physician', false], ['s4', 'physician', false]]);
    expect(both.physician[0].statements.map((s) => s.suggestion?.words || null)).toEqual(['Lab Results', null, 'Lab Results', null]);
    // Stop: the voices are forgotten, the statements stay.
    await step(THREAD, 'stop', { session });
    const doc = [...cloudant.db('maia_gnap').values()].find((d) => d.type === 'gnap_encounter');
    expect(doc.voices).toEqual({});
    expect(doc.listening).toBeNull();
    expect(JSON.stringify(doc)).not.toMatch(/audio|wav|pcm/i);
    // The patient deletes it.
    expect((await asPatient(request(server).delete(`/api/user-groups/encounters/${THREAD}?userId=pat01`))).status).toBe(200);
    expect((await list()).encounters).toEqual([]);
  });

  it('lets one phone listen at a time; another takes over when asked', async () => {
    await turnOn();
    const first = (await step(THREAD, 'listen')).body.session;
    const busy = await step(THREAD, 'listen');
    expect(busy.status).toBe(409);
    expect(busy.body).toMatchObject({ error: 'LISTENING_ELSEWHERE', by: 'patient' });
    const second = (await step(THREAD, 'listen', { takeOver: true })).body.session;
    expect(second).not.toBe(first);
    expect((await step(THREAD, 'beat', { session: first })).status).toBe(409);
    expect((await step(THREAD, 'beat', { session: second })).body).toEqual({ success: true });
  });

  it('starts at most a day\'s sessions', async () => {
    await turnOn();
    await step(THREAD, 'listen');
    const doc = [...cloudant.db('maia_gnap').values()].find((d) => d.type === 'gnap_encounter');
    doc.sessions = Array.from({ length: SESSIONS_PER_DAY }, () => ({ at: new Date().toISOString(), by: 'patient' }));
    await cloudant.saveDocument('maia_gnap', doc);
    expect((await step(THREAD, 'listen', { takeOver: true })).body.error).toBe('TOO_MANY_TODAY');
  });

  describe('an invited physician', () => {
    const newDevice = () => {
      const { privateKey } = generateKeyPairSync('ed25519');
      const priv = { ...privateKey.export({ format: 'jwk' }), kid: 'phone' };
      return { priv, pub: { kty: priv.kty, crv: priv.crv, x: priv.x, kid: 'phone' } };
    };
    const signed = (device, session, method, path, body) => {
      const text = JSON.stringify(body);
      const headers = { 'content-type': 'application/json' };
      const sig = signRequest({ method, targetUri: baseUrl + path, headers, body: text, privateJwk: device.priv, created: Math.floor(clock / 1000) });
      let r = request(server)[method.toLowerCase()](path).set(headers).set(sig);
      if (session) r = r.set('x-test-session', session);
      return r.send(text);
    };
    const invited = async (session = 'lee', name = 'Dr. Lee Park') => {
      const made = await asPatient(request(server).post('/api/invitations')).send({ userId: 'pat01', name });
      const token = made.body.invitation.url.split('/i/')[1];
      const o = await request(server).post('/gnap/clinician/passkey/register-options').set('x-test-session', session).send({ name });
      await request(server).post('/gnap/clinician/passkey/register-verify').set('x-test-session', session)
        .send({ challengeId: o.body.challengeId, response: { id: `cred-${session}`, good: true, challenge: o.body.options.challenge } });
      const phone = newDevice();
      const r = await signed(phone, session, 'POST', `/gnap/invite/${token}/redeem`, { key: phone.pub });
      expect(r.status).toBe(200);
      return { phone, instanceId: r.body.instanceId, invitationId: made.body.invitation.id };
    };
    const theirs = (session, thread, op, body = {}) => request(server).post(`/gnap/clinician/patients/${AS_ID}/encounters/${thread}/${op}`).set('x-test-session', session).send(body);
    const theirList = async (session) => (await request(server).get(`/gnap/clinician/patients/${AS_ID}/encounters`).set('x-test-session', session)).body;

    it('listens on their own phone, sends what MAIA drafted with a tap, and sees only their own conversations', async () => {
      await turnOn();
      const { phone, instanceId, invitationId } = await invited();
      expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/encounters`)).status).toBe(401);
      const { session } = (await theirs('lee', THREAD, 'listen')).body;
      await theirs('lee', THREAD, 'said', { session, items: [{ text: 'What was her last A1c?', voice: 'A' }] });
      await theirs('lee', THREAD, 'voice', { session, voice: 'A', speaker: 'physician' });
      await routes.settled();
      const mine = (await theirList('lee')).encounters[0];
      expect(mine).toMatchObject({ thread: THREAD, physicianName: 'Dr. Lee Park', listening: { by: 'physician' } });
      expect(mine.statements[0]).toMatchObject({ id: 's1', speaker: 'physician', suggestion: { action: 'ask', words: 'Lab Results' } });
      // The patient sees it too, named, without the suggestion.
      const forPatient = (await list()).encounters[0];
      expect(forPatient).toMatchObject({ physicianName: 'Dr. Lee Park', listening: { by: 'physician' } });
      expect(forPatient.statements[0].suggestion).toBeUndefined();

      // Their tap: the drafted request, from that statement, in that conversation.
      const access = { type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['lab-results'], purpose: 'clinical', question: 'What was her last A1c?' };
      const bad = await signed(phone, null, 'POST', `/gnap/as/${AS_ID}`, { access_token: { access: [access] }, client: instanceId, maia_spoken: 's1' });
      expect(bad.status).toBe(400);
      const sent = await signed(phone, null, 'POST', `/gnap/as/${AS_ID}`, { access_token: { access: [access] }, client: instanceId, maia_thread: THREAD, maia_spoken: 's1' });
      expect(sent.status).toBe(200);
      expect((await theirList('lee')).encounters[0].statements[0].sent).toMatch(/^asreq_gnap_/);
      const row = (await asPatient(request(server).get('/api/user-groups/requests?userId=pat01'))).body.requests[0];
      expect(row).toMatchObject({ thread: THREAD, spoken: 's1', requester: { invited: true } });

      // Another clinician the patient invited sees none of it, and can't touch it.
      await invited('kim', 'Dr. Kim Ito');
      expect((await theirList('kim')).encounters).toEqual([]);
      expect((await theirs('kim', THREAD, 'voice', { statement: 's1', speaker: 'other' })).status).toBe(404);
      // The patient's own conversation with nobody invited isn't theirs either.
      const other = 'patient-own-thread-1';
      await step(other, 'listen');
      expect((await theirList('lee')).encounters.map((e) => e.thread)).toEqual([THREAD]);

      // Withdrawn: their phone can no longer listen or read.
      await asPatient(request(server).post(`/api/invitations/${invitationId}/withdraw`)).send({ userId: 'pat01' });
      expect((await theirs('lee', THREAD, 'beat', { session })).status).toBe(404);
      expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/encounters`).set('x-test-session', 'lee')).status).toBe(404);
    });

    it('sends what they said to MAIA by name from one of their phones, without a tap (v0.21)', async () => {
      await turnOn();
      const { phone, instanceId } = await invited();
      const { session } = (await theirs('lee', THREAD, 'listen')).body;
      await theirs('lee', THREAD, 'said', { session, items: [{ text: 'MAIA, what else should I be asking about?', voice: 'A' }, { text: 'How do you feel today?', voice: 'A' }] });
      await theirs('lee', THREAD, 'voice', { session, voice: 'A', speaker: 'physician' });
      await routes.settled();
      expect(toMaiaDrafts).toEqual(['MAIA, what else should I be asking about?']);
      const [s1, s2] = (await theirList('lee')).encounters[0].statements;
      expect(s1).toMatchObject({ toMaia: true, suggestion: { toMaia: true, datatypes: ['patient-summary'], by: 'whole-picture' } });
      expect(s2.toMaia).toBeUndefined();
      // Two of their phones see it: the first takes it, the second is told it is taken.
      expect((await theirs('lee', THREAD, 'claim', { statement: 's1', by: 'phone-a' })).body).toEqual({ success: true });
      expect((await theirs('lee', THREAD, 'claim', { statement: 's1', by: 'phone-b' })).body.error).toBe('CLAIMED');
      expect((await theirs('lee', THREAD, 'claim', { statement: 's2', by: 'phone-a' })).status).toBe(404);
      const access = { type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['patient-summary'], purpose: 'clinical', question: 'what else should I be asking about?' };
      const sent = await signed(phone, null, 'POST', `/gnap/as/${AS_ID}`, { access_token: { access: [access] }, client: instanceId, maia_thread: THREAD, maia_spoken: 's1' });
      expect(sent.status).toBe(200);
      expect((await theirs('lee', THREAD, 'claim', { statement: 's1', by: 'phone-b' })).body.error).toBe('SENT');
      // The patient's phone shows it was said to MAIA.
      expect((await list()).encounters[0].statements[0]).toMatchObject({ toMaia: true, sent: expect.stringMatching(/^asreq_gnap_/) });
    });

    it('names a voice from their phone while the patient\'s listens, and stops it when they say so (v0.22)', async () => {
      await turnOn();
      await invited();
      // Their conversation; the patient's phone listens in it.
      const first = (await theirs('lee', THREAD, 'listen')).body.session;
      await theirs('lee', THREAD, 'stop', { session: first });
      const { session } = (await step(THREAD, 'listen')).body;
      await step(THREAD, 'said', { session, items: [{ text: 'What was her last A1c?', voice: 'A' }, { text: 'June, I think.', voice: 'B' }, { text: 'And her potassium?', voice: 'A' }] });
      await routes.settled();
      expect(drafted).toEqual([]); // nobody named yet: nothing is drafted
      expect((await theirList('lee')).encounters[0].statements.map((s) => [s.id, !!s.nameMe, !!s.held])).toEqual([['s1', true, false], ['s2', true, false], ['s3', false, true]]);
      // Their phone isn't listening, and names the voice from its first statement.
      expect((await theirs('lee', THREAD, 'voice', { statement: 's1', speaker: 'physician' })).body).toEqual({ success: true });
      await routes.settled();
      expect(drafted).toEqual(['What was her last A1c?', 'And her potassium?']);
      expect((await list()).encounters[0].statements.map((s) => s.speaker)).toEqual(['physician', null, 'physician']);
      // They say "stop listening" and confirm it on their phone: the patient's phone is told to stop.
      await step(THREAD, 'said', { session, items: [{ text: 'Stop listening, please.', voice: 'A' }] });
      expect((await theirList('lee')).encounters[0].statements[3]).toMatchObject({ speaker: 'physician', command: 'stop-listening' });
      expect((await theirs('lee', THREAD, 'stop', { statement: 's2' })).status).toBe(404); // not their command
      expect((await theirs('lee', THREAD, 'stop', { statement: 's4' })).body).toEqual({ success: true });
      expect((await list()).encounters[0].listening).toBeNull();
      expect((await step(THREAD, 'beat', { session })).status).toBe(409);
    });

    it('is followed by a guest who just arrived, before either has written: their invitation names them (v0.22)', async () => {
      await turnOn();
      const { invitationId } = await invited();
      await invited('kim', 'Dr. Kim Ito');
      const ARRIVAL = 'arrival-0002-abcdef';
      const { session } = (await step(ARRIVAL, 'listen', { invitation: invitationId })).body;
      await step(ARRIVAL, 'said', { session, items: [{ text: 'Good to meet you.', voice: 'A' }] });
      const theirsNow = (await theirList('lee')).encounters;
      expect(theirsNow.map((e) => [e.thread, e.physicianName, e.listening?.by])).toEqual([[ARRIVAL, 'Dr. Lee Park', 'patient']]);
      expect((await theirList('kim')).encounters).toEqual([]);
      // An id that isn't one of this patient's invitations names nobody.
      const OTHER = 'arrival-0003-abcdef';
      await step(OTHER, 'listen', { invitation: 'inv_nope', takeOver: true });
      expect((await theirList('lee')).encounters.map((e) => e.thread)).toEqual([ARRIVAL]);
    });

    it('listens only where the patient turned listening on', async () => {
      await invited();
      expect((await theirs('lee', THREAD, 'listen')).body.error).toBe('LISTENING_OFF');
      expect((await theirList('lee')).enabled).toBe(false);
    });

    it('signs out: the patient\'s list says so, until they sign in again (Phone_First_Setup.md §6.10)', async () => {
      const { invitationId } = await invited();
      const mine = async () => (await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations.find((i) => i.id === invitationId);
      expect((await mine()).signedOutAt).toBeNull();
      expect((await request(server).post('/gnap/clinician/logout').set('x-test-session', 'lee').send({})).body.success).toBe(true);
      expect((await mine()).signedOutAt).toBe(new Date(clock).toISOString());
      // An event told the patient's phones (the invitation changed).
      expect(changeOf('maia_gnap', cloudant.db('maia_gnap').get(invitationId))).toMatchObject({ userId: 'pat01', id: null });
      // Back with their passkey on another phone: their first call marks them signed in.
      const o = await request(server).post('/gnap/clinician/passkey/login-options').set('x-test-session', 'lee-2').send({});
      const v = await request(server).post('/gnap/clinician/passkey/login-verify').set('x-test-session', 'lee-2').send({ challengeId: o.body.challengeId, response: { id: 'cred-lee' } });
      expect(v.body.success).toBe(true);
      expect((await request(server).get('/gnap/clinician/me').set('x-test-session', 'lee-2')).body.signedIn).toBe(true);
      expect((await mine()).signedOutAt).toBeNull();
      // Withdrawn, the list says nothing of it.
      await request(server).post('/gnap/clinician/logout').set('x-test-session', 'lee-2').send({});
      await asPatient(request(server).post(`/api/invitations/${invitationId}/withdraw`)).send({ userId: 'pat01' });
      expect((await mine()).signedOutAt).toBeNull();
    });

    it('lets the patient delete a conversation from both phones: what it shares stops; not while a request in it waits', async () => {
      await turnOn();
      const { phone, instanceId } = await invited();
      const access = { type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['lab-results'], purpose: 'clinical', question: 'What was her last A1c?' };
      const ask = async (thread) => (await signed(phone, null, 'POST', `/gnap/as/${AS_ID}`, { access_token: { access: [access] }, client: instanceId, maia_thread: thread })).status;
      expect(await ask(THREAD)).toBe(200);
      const { session } = (await step(THREAD, 'listen')).body;
      await step(THREAD, 'said', { session, items: [{ text: 'How are you today?', voice: 'A' }] });
      await step(THREAD, 'stop', { session });
      const rows = async () => (await asPatient(request(server).get('/api/user-groups/requests?userId=pat01'))).body.requests;
      const [row] = await rows();
      expect(row).toMatchObject({ thread: THREAD, status: 'accepted' });
      // The patient writes to them from a new conversation: filed there, carried by this request.
      const OTHER = 'patient-new-thread-2';
      const wrote = await asPatient(request(server).post(`/api/user-groups/requests/${row.id}/reply?userId=pat01`)).send({ userId: 'pat01', text: 'See you in June.', thread: OTHER });
      expect(wrote.status).toBe(200);
      const grantOf = () => cloudant.db('maia_gnap').get(`gr_${row.id.slice('asreq_gnap_'.length)}`);
      expect(grantOf().replies.map((e) => e.thread)).toEqual([OTHER]);
      const del = (id) => asPatient(request(server).delete(`/api/user-groups/requests/conversations/${encodeURIComponent(id)}?userId=pat01`));

      // Deleting the new conversation takes the patient's words off the request, and off what they read.
      expect((await del(OTHER)).body).toMatchObject({ success: true, rows: 0, entries: 1, said: false });
      expect((await rows())[0].replies).toEqual([]);
      expect(grantOf().replies).toEqual([]);

      // A request waiting for the patient holds its conversation.
      expect(await ask('waiting-thread-3')).toBe(200);
      const waiting = [...cloudant.db('maia_as_requests').values()].find((r) => r.thread === 'waiting-thread-3');
      await cloudant.saveDocument('maia_as_requests', { ...waiting, status: 'pending' });
      const held = await del('waiting-thread-3');
      expect(held.status).toBe(409);
      expect(held.body.error).toBe('WAITING');

      // Their conversation: the request, what was said, and their access go, on both phones.
      const tokens = grantOf().tokenIds || [];
      expect((await del(THREAD)).body).toMatchObject({ success: true, rows: 1, said: true });
      expect((await rows()).map((r) => r.thread)).toEqual(['waiting-thread-3']);
      expect((await list()).encounters).toEqual([]);
      expect(grantOf().state).toBe('canceled');
      for (const id of tokens) expect(cloudant.db('maia_gnap').get(id).revoked).toBe(true);
      const theirRows = (await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee')).body.rows;
      expect(theirRows.map((r) => r.thread)).toEqual(['waiting-thread-3']);
      expect((await del(THREAD)).status).toBe(404);
      expect((await del('bad id!')).status).toBe(400);
      // Only the patient's own.
      expect((await request(server).delete(`/api/user-groups/requests/conversations/waiting-thread-3?userId=pat01`).set('x-test-user', 'someone-else')).status).toBe(403);
    });
  });
});
