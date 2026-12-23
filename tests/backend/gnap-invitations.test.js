/**
 * One-time invitations (Blinded_Notary_Spec.md Steps 1–3, Profile H): the patient makes a link, a clinician redeems it once with a passkey on this host, their requests count as from someone the patient invited (identified answers, the rule the patient ticked), they see only their own conversations, and withdrawing stops everything.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { generateKeyPairSync } from 'crypto';
import { serve } from '../helpers/serve.js';
import { openStream } from '../helpers/sse.js';
import { watchWrites } from '../../server/gnap/events.js';
import setupGnapRoutes from '../../server/routes/gnap.js';
import setupGroupRoutes from '../../server/routes/groups.js';
import setupInvitationRoutes, { citedPages, onePageOf } from '../../server/routes/invitations.js';
import { PDFDocument } from 'pdf-lib';
import { signRequest } from '../../server/gnap/httpsig.js';
import { ACCESS_TYPE_V2 } from '../../server/gnap/grants.js';
import { createMemoryHoldStore } from '../../server/gnap/documents.js';
import { conversationOf } from '../../server/gnap/conversations.js';
import { invitationState, invitationSummary, invitationIdFor, TOKEN_RE } from '../../server/gnap/invitations.js';
import { extractAndSaveCategoryFiles } from '../../server/utils/lists-processor.js';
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

const AS_ID = 'd'.repeat(32);
const SUMMARY = '**Pat Doe**, 66, F\n\n**Current Medications**\n- Levothyroxine 150 mcg daily\n\n**Recent Visits**\n- Dana Okafor, NP';
const patientDoc = (over = {}) => ({
  _id: 'pat01', userId: 'pat01', email: 'pat@example.com', emailVerified: true, asState: 'active', asId: AS_ID,
  sharingPolicies: [], patientSummary: SUMMARY, patientSummaryVerifiedAt: '2026-09-25T00:00:00Z',
  privacyFilteredSummary: { text: SUMMARY.replace('Pat Doe', 'Rowan73 Vance28').replace('Dana Okafor', 'Riley22 Merritt41') },
  privacyFilter: { pseudonymMapping: [{ original: 'Pat Doe', pseudonym: 'Rowan73 Vance28' }, { original: 'Dana Okafor', pseudonym: 'Riley22 Merritt41' }] },
  agentModelName: 'patients-own-model',
  ...over
});
const ANSWER = 'Her last TSH was 6.13 uIU/mL (p. 2); Dana Okafor saw her in April.';

/** A made-up three-page source file; each page says which it is. */
let SOURCE_PDF;
const pdfOf = async (pages) => {
  const doc = await PDFDocument.create();
  for (let i = 1; i <= pages; i++) doc.addPage([200, 200]).drawText(`Page ${i}`, { x: 20, y: 100, size: 12 });
  return Buffer.from(await doc.save());
};
const binary = (res, cb) => { const chunks = []; res.on('data', (c) => chunks.push(c)); res.on('end', () => cb(null, Buffer.concat(chunks))); };

// The Lists files, made by the app's own writer from a made-up Apple Health export.
let LISTS;
beforeAll(async () => {
  SOURCE_PDF = await pdfOf(3);
  LISTS = new Map();
  const s3 = { send: async (cmd) => { if (cmd.input?.Body !== undefined) LISTS.set(cmd.input.Key, String(cmd.input.Body)); return {}; } };
  const quiet = console.log;
  console.log = () => {};
  try {
    await extractAndSaveCategoryFiles('## Page 2\n\n### Lab Results\n\nAug 11, 2025 Lakeside Laboratory\nTSH: 6.13 uIU/mL (H)\n', 'pat01', 'pat01/Lists/', s3, 'bucket');
  } finally { console.log = quiet; }
});

describe('an invitation', () => {
  const inv = { _id: 'inv_x', token: 't'.repeat(32), name: 'Dr. Lee', createdAt: '2026-12-01T00:00:00Z', expiresAt: '2026-12-08T00:00:00Z' };
  const at = Date.parse('2026-12-02T00:00:00Z');
  it('is open, then redeemed, expired or withdrawn', () => {
    expect(invitationState(inv, at)).toBe('open');
    expect(invitationState(inv, Date.parse('2026-12-09T00:00:00Z'))).toBe('expired');
    expect(invitationState({ ...inv, redeemedAt: '2026-12-02T00:00:00Z' }, Date.parse('2026-12-09T00:00:00Z'))).toBe('redeemed');
    expect(invitationState({ ...inv, redeemedAt: '2026-12-02T00:00:00Z', withdrawnAt: '2026-12-03T00:00:00Z' }, at)).toBe('withdrawn');
  });
  it('shows its link only while it can still be used', () => {
    expect(invitationSummary(inv, at).token).toBe(inv.token);
    expect(invitationSummary({ ...inv, redeemedAt: '2026-12-02T00:00:00Z' }, at).token).toBeUndefined();
    expect(invitationSummary(inv, Date.parse('2026-12-09T00:00:00Z')).token).toBeUndefined();
  });
  it('is found by a hash of its token, never the token itself', () => {
    expect(invitationIdFor(inv.token)).toMatch(/^inv_[A-Za-z0-9_-]{32}$/);
    expect(invitationIdFor(inv.token)).not.toContain(inv.token);
  });
});

describe('a page cited to an invited clinician', () => {
  it('is found in what they were told with real names, never in a pseudonymized part', () => {
    const views = {
      a: { state: 'ready', response: { type: 'records', form: 'identified', records: [{ text: '- 2025-08-11: TSH 6.13 (p. 2)' }] } },
      b: { state: 'ready', response: { type: 'answer', form: 'pseudonymized', answer: 'See p. 7.' } },
      c: { state: 'ready', response: { type: 'reply', replies: [{ text: 'It is on p.4' }, { kind: 'twin', form: 'pseudonymized', answer: 'p. 9' }, { kind: 'twin', form: 'identified', answer: 'p. 5' }] } },
      d: { state: 'ready', response: { type: 'document', text: 'p. 11' } },
      e: { state: 'waiting', response: null },
      f: { state: 'stopped', response: { type: 'answer', form: 'identified', answer: 'p. 12' } }
    };
    expect([...citedPages(views)].sort((x, y) => x - y)).toEqual([2, 4, 5]);
  });

  it('is cut out as a one-page PDF', async () => {
    const one = await onePageOf(SOURCE_PDF, 2);
    expect((await PDFDocument.load(one)).getPageCount()).toBe(1);
    expect(await onePageOf(SOURCE_PDF, 4)).toBeNull();
    expect(await onePageOf(SOURCE_PDF, 0)).toBeNull();
  });
});

describe.each(EDITIONS)('invitations at the endpoint, edition "%s"', (edition) => {
  const live = edition === 'personal-as';
  let server, cloudant, clock, baseUrl, sessions, privatelyAsked, answered, emails;
  const patient = () => cloudant.db('maia_users').get('pat01');

  // Passkey ceremonies, stood in for: a response is good when it says so.
  let n = 0;
  const webauthn = {
    registrationOptions: async () => ({ challenge: `reg-${++n}` }),
    verifyRegistration: async ({ response, expectedChallenge }) => (response?.good && response.challenge === expectedChallenge
      ? { credentialId: response.id, credentialPublicKey: `pk-${response.id}`, counter: 0 } : null),
    authenticationOptions: async () => ({ challenge: `auth-${++n}` }),
    verifyAuthentication: async ({ response, expectedChallenge, credentialPublicKey }) => (response?.good && response.challenge === expectedChallenge
      && credentialPublicKey === `pk-${response.id}` ? { newCounter: 1 } : null)
  };

  beforeEach(async () => {
    setEditionForTests(edition);
    clock = Date.parse('2026-12-12T12:00:00Z');
    sessions = new Map();
    privatelyAsked = [];
    answered = [];
    emails = [];
    const sendEmail = async (to, subject, text) => { emails.push({ to, subject, text }); return true; };
    cloudant = watchWrites(new FakeCloudant());
    await cloudant.saveDocument('maia_users', patientDoc());
    await cloudant.saveDocument('maia_gnap', { _id: `as_${AS_ID}`, type: 'gnap_as', userId: 'pat01', asId: AS_ID, grants: [] });
    const app = express();
    app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
    // x-test-user: the patient's session; x-test-session: a browser's own session, kept between calls.
    app.use((req, _res, next) => {
      const u = req.get('x-test-user');
      const s = req.get('x-test-session');
      if (u) req.session = { userId: u };
      else if (s) { if (!sessions.has(s)) sessions.set(s, {}); req.session = sessions.get(s); } else req.session = {};
      next();
    });
    const holds = createMemoryHoldStore();
    for (const [key, text] of LISTS) await holds.put(key, text);
    const privateAsk = Object.assign(async (input) => { privatelyAsked.push(input); return { text: ANSWER, model: 'patients-own-model' }; }, { ready: () => true });
    const gnapHooks = setupGnapRoutes(app, {
      cloudant, sendEmail, now: () => clock, publicBaseUrl: () => baseUrl, holds,
      answerer: async (input) => { answered.push(input); return { text: 'From the lists.', model: 'm', truncated: false }; }, answerWaitMs: 2000, privateAsk
    });
    setupGroupRoutes(app, cloudant, { logEvent: () => {} }, { sendEmail, gnapHooks });
    setupInvitationRoutes(app, { cloudant, gnapHooks, webauthn, sendEmail, now: () => clock, publicBaseUrl: () => baseUrl, hereMs: 120, readSourcePdf: async (u) => (u?.userId === 'pat01' ? SOURCE_PDF : null) });
    server = await serve(app);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  const asPatient = (r) => r.set('x-test-user', 'pat01');
  const invite = (body = {}) => asPatient(request(server).post('/api/invitations')).send({ userId: 'pat01', name: 'Dr. Lee Park', ...body });
  const tokenOf = (url) => url.split('/i/')[1];

  if (!live) {
    it('has no invitations', async () => {
      expect((await invite()).status).toBe(404);
      expect((await asPatient(request(server).post('/api/invitations/let-in')).send({ userId: 'pat01', requestId: 'asreq_gnap_x' })).status).toBe(404);
      expect((await request(server).options(`/r/${AS_ID}`)).body.grant_request_endpoint).toBeUndefined();
      expect((await request(server).post(`/gnap/invite/${'a'.repeat(32)}/state`)).status).toBe(404);
      expect((await request(server).get('/gnap/clinician/me')).status).toBe(404);
      expect((await asPatient(request(server).post('/api/invitations/settings')).send({ userId: 'pat01', emailInPerson: true })).status).toBe(404);
      expect((await request(server).post(`/gnap/invite/${'a'.repeat(32)}/join`).send({})).status).toBe(404);
      expect((await request(server).post(`/gnap/as/${AS_ID}/visitor`).send({})).status).toBe(404);
    });
    return;
  }

  const newDevice = (kid = 'phone-1') => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const priv = { ...privateKey.export({ format: 'jwk' }), kid };
    return { priv, pub: { kty: priv.kty, crv: priv.crv, x: priv.x, kid } };
  };
  /** A call signed with the device's key (RFC 9421), with that browser's session. */
  const signed = (device, session, method, path, { body = null, token = null } = {}) => {
    const text = body ? JSON.stringify(body) : null;
    const headers = { ...(text ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `GNAP ${token}` } : {}) };
    const sig = signRequest({ method, targetUri: baseUrl + path, headers, body: text, privateJwk: device.priv, created: Math.floor(clock / 1000) });
    let r = request(server)[method.toLowerCase()](path).set(headers).set(sig);
    if (session) r = r.set('x-test-session', session);
    if (text) r = r.send(text);
    return r;
  };
  /** A new clinician on this host: their passkey, then their session. */
  const register = async (session, name, credId = `cred-${session}`) => {
    const o = await request(server).post('/gnap/clinician/passkey/register-options').set('x-test-session', session).send({ name });
    expect(o.status).toBe(200);
    const v = await request(server).post('/gnap/clinician/passkey/register-verify').set('x-test-session', session)
      .send({ challengeId: o.body.challengeId, response: { id: credId, good: true, challenge: o.body.options.challenge } });
    expect(v.body).toMatchObject({ success: true, name });
  };
  const redeem = (device, session, token) => signed(device, session, 'POST', `/gnap/invite/${token}/redeem`, { body: { key: device.pub } });
  const access = (over = {}) => ({ type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['lab-results'], purpose: 'clinical', question: 'What was the last TSH?', ...over });
  /** A GNAP request from the device's client instance (the redeemed invitation). */
  const ask = (device, instanceId, over = {}) => signed(device, null, 'POST', `/gnap/as/${AS_ID}`, { body: { access_token: { access: [access(over)] }, client: instanceId } });
  const read = (device, at) => signed(device, null, 'GET', new URL(at.access[0].locations[0]).pathname, { token: at.value });
  const rows = async () => (await asPatient(request(server).get('/api/user-groups/requests?userId=pat01'))).body.requests;

  /** The patient invites; Dr. Lee Park redeems on their phone. */
  const redeemed = async (body = {}) => {
    const made = await invite(body);
    expect(made.status).toBe(200);
    const token = tokenOf(made.body.invitation.url);
    await register('lee', 'Dr. Lee Park');
    const phone = newDevice();
    const r = await redeem(phone, 'lee', token);
    expect(r.status).toBe(200);
    return { token, phone, instanceId: r.body.instanceId, invitationId: made.body.invitation.id };
  };

  it('the patient makes a one-time link; opening it says only whether it can be used', async () => {
    expect((await request(server).post('/api/invitations').send({ userId: 'pat01', name: 'Dr. Lee' })).status).toBe(401);
    expect((await invite({ name: '  ' })).body.error).toBe('NAME_NEEDED');
    const made = await invite({ days: 99 });
    expect(made.body.invitation).toMatchObject({ name: 'Dr. Lee Park', anything: true, state: 'open', expiresAt: '2027-01-11T12:00:00.000Z' });
    const token = tokenOf(made.body.invitation.url);
    expect(made.body.invitation.url).toBe(`${baseUrl}/i/${token}`);
    expect(token).toMatch(TOKEN_RE);
    const state = await request(server).post(`/gnap/invite/${token}/state`);
    expect(state.body).toEqual({ state: 'open', inPerson: false, askEmail: false });
    expect(JSON.stringify(state.body)).not.toMatch(/Pat|Doe|pat01/);
    expect((await request(server).post(`/gnap/invite/${'z'.repeat(32)}/state`)).body).toEqual({ state: 'unknown' });
    const list = (await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations;
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({ state: 'open', url: made.body.invitation.url });
  });

  it('a clinician redeems it once with a passkey; the patient\'s ticked rule lets them ask anything, with real names', async () => {
    const { token, phone, instanceId, invitationId } = await redeemed();
    // The link is spent: the list no longer shows it, and someone else can't use it.
    const listed = (await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations[0];
    expect(listed).toMatchObject({ state: 'redeemed', redeemerName: 'Dr. Lee Park' });
    expect(listed.url).toBeUndefined();
    expect(cloudant.db('maia_gnap').get(invitationId).token).toBeUndefined();
    await register('other', 'Dr. Someone Else');
    expect((await redeem(newDevice('x'), 'other', token)).body.error).toBe('ALREADY_USED');
    expect((await request(server).post(`/gnap/invite/${token}/state`).set('x-test-session', 'other')).body).toEqual({ state: 'redeemed' });
    // The clinician who holds it is told where to go.
    expect((await request(server).post(`/gnap/invite/${token}/state`).set('x-test-session', 'lee')).body)
      .toEqual({ state: 'redeemed', mine: true, asId: AS_ID, patientName: 'Pat Doe' });
    // The rule, as the patient ticked it.
    const rules = patient().sharingPolicies;
    expect(rules).toHaveLength(1);
    expect(rules[0].elements).toMatchObject({ party: { type: 'requester', alias: 'Dr. Lee Park' }, action: 'ask', scope: 'everything', filtered: false, signature: 'verified-by-me' });
    expect(rules[0].elements.party.invitee).toMatch(/^[A-Za-z0-9_-]{22}$/);
    expect(rules[0].elements.party.thumbprint).toBeUndefined();
    expect(rules[0].authoredSentence).toBe('Dr. Lee Park (whom I invited) may read my records and ask MAIA anything about them for any purpose, with real names.');
    expect(rules[0].vocabVersion).toBe(7);
    // Their question is answered at once from the whole record, with real names.
    const r = await ask(phone, instanceId, { question: 'Should we reduce her levothyroxine?' });
    expect(r.status).toBe(200);
    const got = await read(phone, r.body.access_token);
    expect(got.body).toMatchObject({ type: 'answer', form: 'identified', answer: ANSWER, basedOn: [{ datatype: 'everything', label: 'The whole record' }] });
    expect(privatelyAsked.at(-1)).toMatchObject({ audience: 'requester', requester: 'Dr. Lee Park' });
    const row = (await rows())[0];
    expect(row).toMatchObject({ status: 'accepted', autonomous: true, requester: { name: 'Dr. Lee Park', invited: true } });
    expect(row.requester.email).toBeNull();
    // v7: asking for the records themselves is shared at once too, copied from the lists with real names, and no model writes them.
    const asked = privatelyAsked.length;
    const reading = await ask(phone, instanceId, { actions: ['read'], question: undefined });
    expect(reading.status).toBe(200);
    const records = await read(phone, reading.body.access_token);
    expect(records.body).toMatchObject({ type: 'records', form: 'identified' });
    expect(records.body.records[0]).toMatchObject({ datatype: 'lab-results', label: 'Lab Results' });
    expect(records.body.records[0].text).toMatch(/ \(p\. \d+\)/);
    expect(privatelyAsked).toHaveLength(asked);
    // The same clinician opening the link again adds a device; it adds no second rule.
    expect((await redeem(newDevice('laptop'), 'lee', token)).status).toBe(200);
    expect(patient().sharingPolicies).toHaveLength(1);
  });

  it('without the ticked rule, their questions wait for the patient, and an answer the patient allows uses real names', async () => {
    const { phone, instanceId } = await redeemed({ anything: false });
    expect(patient().sharingPolicies).toEqual([]);
    const r = await ask(phone, instanceId);
    expect(r.body.access_token).toBeUndefined();
    const row = (await rows())[0];
    expect(row).toMatchObject({ status: 'pending', formIfShared: 'identified' });
    const cont = () => signed(phone, null, 'POST', new URL(r.body.continue.uri).pathname, { token: r.body.continue.access_token.value });
    // While it waits, the device keeps to the wait it was given.
    const early = await cont();
    expect(early.status).toBe(400);
    expect(JSON.stringify(early.body)).toMatch(/too_fast/);
    await asPatient(request(server).post(`/api/user-groups/requests/${row.id}/decision`)).send({ userId: 'pat01', decision: 'accept' });
    // Once the patient has decided, it may continue at once (its phone was told).
    const at = (await cont()).body.access_token;
    const got = (await read(phone, at)).body;
    expect(got).toMatchObject({ type: 'answer', form: 'identified', answer: 'From the lists.' });
    // The model saw the real names, since the answer goes to someone the patient invited.
    expect(answered.at(-1)).toMatchObject({ form: 'identified' });
  });

  it('the clinician\'s phone shows their own conversations, and nothing the patient keeps to themselves', async () => {
    const { phone, instanceId } = await redeemed();
    await ask(phone, instanceId, { question: 'Any allergies?' });
    // Someone else, not invited, asks too.
    const stranger = newDevice('stranger');
    await signed(stranger, null, 'POST', `/gnap/as/${AS_ID}`, {
      body: { access_token: { access: [access()] }, client: { key: { proof: 'httpsig', jwk: stranger.pub }, display: { name: 'Dr. Stranger' } } }
    });
    expect((await rows())).toHaveLength(2);
    expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`)).status).toBe(401);
    const c = await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee');
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ patientName: 'Pat Doe', name: 'Dr. Lee Park' });
    expect(c.body.rows).toHaveLength(1);
    expect(c.body.rows[0]).toMatchObject({ question: 'Any allergies?', status: 'accepted', requester: { name: 'Dr. Lee Park', invited: true } });
    expect(c.body.views[c.body.rows[0].id]).toMatchObject({ state: 'ready' });
    const text = JSON.stringify(c.body);
    expect(text).not.toMatch(/Stranger|explain|decidedBySentence|sharingPolicies|options|pat01/);
    // Their list of patients; another clinician has none.
    expect((await request(server).get('/gnap/clinician/me').set('x-test-session', 'lee')).body)
      .toMatchObject({ signedIn: true, name: 'Dr. Lee Park', patients: [{ asId: AS_ID, patientName: 'Pat Doe' }] });
    await register('other', 'Dr. Someone Else');
    expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'other')).status).toBe(404);
  });

  it('three questions to ask, from their phone: only with the rule to ask anything, told only what their phone shows, in their record once shown, and shown to the patient', async () => {
    const { phone, instanceId } = await redeemed();
    await ask(phone, instanceId, { question: 'Any change in her thyroid?' });
    const row = (await rows())[0];
    const conv = conversationOf({ _id: row.id });
    // The patient asked their twin something privately in it: never told to the guest's question.
    const doc = cloudant.db('maia_as_requests').get(row.id);
    doc.twinAsks = [{ id: 'a1', at: '2026-12-12T12:00:30Z', question: 'Should I worry about my private matter?', answer: 'Not yet.' }];
    await cloudant.saveDocument('maia_as_requests', doc);
    const before = await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee');
    expect(before.body).toMatchObject({ askAnything: true, questions: [] });
    expect(before.body.pages).not.toContain(2);

    const q = (session, thread = conv) => request(server).post(`/gnap/clinician/patients/${AS_ID}/questions`).set('x-test-session', session).send({ thread });
    expect((await request(server).post(`/gnap/clinician/patients/${AS_ID}/questions`).send({ thread: conv })).status).toBe(401);
    expect((await q('lee', 'not-their-conversation')).body.error).toBe('NOT_FOUND');
    clock += 60 * 1000;
    const got = await q('lee');
    expect(got.status).toBe(200);
    // With real names: the rule the invitation added says so.
    expect(got.body).toMatchObject({ success: true, thread: conv, text: ANSWER, at: '2026-12-12T12:01:00.000Z' });
    const input = privatelyAsked.at(-1);
    expect(input).toMatchObject({ question: 'What are the 3 most important questions to ask?', audience: 'requester', requester: 'Dr. Lee Park' });
    expect(input.context).toMatch(/^Dr\. Lee Park, a clinician the patient invited, swiped past their conversation/);
    expect(input.context).toMatch(/Dr\. Lee Park asked MAIA: "Any change in her thyroid\?"/);
    expect(input.context).not.toMatch(/private matter|Not yet/);
    // Nothing was added to the conversation.
    expect((await rows())).toHaveLength(1);
    const theirs = () => request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee');
    const shown = (session, id) => request(server).post(`/gnap/clinician/patients/${AS_ID}/questions/${id}/shown`).set('x-test-session', session);
    const patientSees = async () => (await asPatient(request(server).get('/api/user-groups/requests?userId=pat01'))).body.guestQuestions;
    // Not in their record until their phone has shown it, and a page it cites doesn't open yet.
    expect((await theirs()).body.questions).toEqual([]);
    expect((await theirs()).body.pages).not.toContain(2);
    expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/page/2`).set('x-test-session', 'lee')).status).toBe(404);
    // The patient sees that they asked, and what MAIA answered them, not yet shown.
    expect(await patientSees()).toEqual([{ id: got.body.id, subject: expect.stringMatching(/^[A-Za-z0-9_-]{22}$/), name: 'Dr. Lee Park', thread: conv, at: got.body.at, text: ANSWER, shownAt: null }]);
    // Their phone shows it: now it is in their record, and the page opens.
    clock += 2000;
    const s1 = await shown('lee', got.body.id);
    expect(s1.body).toEqual({ success: true, question: { id: got.body.id, thread: conv, at: got.body.at, text: ANSWER, shownAt: '2026-12-12T12:01:02.000Z' } });
    expect((await theirs()).body.questions).toEqual([{ id: got.body.id, thread: conv, at: got.body.at, text: ANSWER, shownAt: '2026-12-12T12:01:02.000Z' }]);
    expect((await theirs()).body.pages).toContain(2);
    expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/page/2`).set('x-test-session', 'lee')).status).toBe(200);
    expect((await patientSees())[0].shownAt).toBe('2026-12-12T12:01:02.000Z');
    // Shown again: the first time stands.
    clock += 5000;
    expect((await shown('lee', got.body.id)).body.question.shownAt).toBe('2026-12-12T12:01:02.000Z');
    // An answer their kept screen never showed stays out of their record; the patient still sees it was asked.
    const dropped = await q('lee');
    expect(dropped.status).toBe(200);
    expect((await theirs()).body.questions.map((x) => x.id)).toEqual([got.body.id]);
    expect((await patientSees()).map((x) => [x.id, !!x.shownAt])).toEqual([[got.body.id, true], [dropped.body.id, false]]);
    expect((await shown('lee', 'qnotanid12')).body.error).toBe('NOT_FOUND');
    // Someone else's session can't ask about this patient, or mark theirs.
    await register('other', 'Dr. Someone Else');
    expect((await q('other')).body.error).toBe('NOT_INVITED');
    expect((await shown('other', dropped.body.id)).body.error).toBe('NOT_INVITED');
    expect((await patientSees())[1].shownAt).toBeNull();
    // Deleting the conversation takes it from their record too.
    expect((await asPatient(request(server).delete(`/api/user-groups/requests/conversations/${conv}?userId=pat01`))).status).toBe(200);
    expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee')).body.questions).toEqual([]);
    expect((await asPatient(request(server).get('/api/user-groups/requests?userId=pat01'))).body.guestQuestions).toEqual([]);
  });

  it('without the rule to ask anything, a guest isn\'t offered three questions and can\'t ask', async () => {
    const { phone, instanceId } = await redeemed({ anything: false });
    await ask(phone, instanceId);
    const conv = conversationOf({ _id: (await rows())[0].id });
    const c = await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee');
    expect(c.body.askAnything).toBe(false);
    const asked = privatelyAsked.length;
    const r = await request(server).post(`/gnap/clinician/patients/${AS_ID}/questions`).set('x-test-session', 'lee').send({ thread: conv });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('NOT_ALLOWED');
    expect(privatelyAsked).toHaveLength(asked);
    expect(cloudant.db('maia_gnap').get('questions_pat01')).toBeUndefined();
  });

  it('the patient can write to someone they invited after the hour a token lasts, until the invitation is withdrawn', async () => {
    const { phone, instanceId, invitationId } = await redeemed();
    const r = await ask(phone, instanceId, { question: 'Any allergies?' });
    expect((await read(phone, r.body.access_token)).status).toBe(200);
    const row = (await rows())[0];
    clock += 2 * 60 * 60 * 1000;
    const reply = (text, thread) => asPatient(request(server).post(`/api/user-groups/requests/${row.id}/reply`)).send({ userId: 'pat01', text, ...(thread ? { thread } : {}) });
    expect((await reply('Two hours later: the rash is back.')).status).toBe(200);
    expect((await reply('A new topic.', 'new-thread-0001')).status).toBe(200);
    const c = await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee');
    const said = JSON.stringify(c.body.views[row.id]);
    expect(said).toContain('Two hours later: the rash is back.');
    expect(said).toContain('new-thread-0001');
    await asPatient(request(server).post(`/api/invitations/${invitationId}/withdraw`)).send({ userId: 'pat01' });
    expect((await reply('After the withdrawal.')).status).not.toBe(200);
  });

  it('a returning clinician signs in with their passkey and adds another device; a patient\'s passkey is not theirs', async () => {
    await redeemed();
    const o = await request(server).post('/gnap/clinician/passkey/login-options').set('x-test-session', 'lee2');
    const notTheirs = await request(server).post('/gnap/clinician/passkey/login-verify').set('x-test-session', 'lee2')
      .send({ challengeId: o.body.challengeId, response: { id: 'patients-passkey', good: true, challenge: o.body.options.challenge } });
    expect(notTheirs.body.error).toBe('NOT_A_CLINICIAN_PASSKEY');
    const o2 = await request(server).post('/gnap/clinician/passkey/login-options').set('x-test-session', 'lee2');
    const ok = await request(server).post('/gnap/clinician/passkey/login-verify').set('x-test-session', 'lee2')
      .send({ challengeId: o2.body.challengeId, response: { id: 'cred-lee', good: true, challenge: o2.body.options.challenge } });
    expect(ok.body).toMatchObject({ success: true, name: 'Dr. Lee Park' });
    // A challenge is good once.
    expect((await request(server).post('/gnap/clinician/passkey/login-verify').set('x-test-session', 'lee2')
      .send({ challengeId: o2.body.challengeId, response: { id: 'cred-lee', good: true, challenge: o2.body.options.challenge } })).body.error).toBe('CHALLENGE_EXPIRED');
    const tablet = newDevice('tablet');
    // Unsigned, or signed by another key than the one named, is refused.
    expect((await request(server).post(`/gnap/clinician/patients/${AS_ID}/bind`).set('x-test-session', 'lee2').send({ key: tablet.pub })).body.error).toBe('BAD_SIGNATURE');
    expect((await signed(newDevice('other'), 'lee2', 'POST', `/gnap/clinician/patients/${AS_ID}/bind`, { body: { key: tablet.pub } })).body.error).toBe('BAD_SIGNATURE');
    const b = await signed(tablet, 'lee2', 'POST', `/gnap/clinician/patients/${AS_ID}/bind`, { body: { key: tablet.pub } });
    expect(b.body).toMatchObject({ success: true, asId: AS_ID, patientName: 'Pat Doe', displayName: 'Dr. Lee Park' });
    expect((await ask(tablet, b.body.instanceId)).status).toBe(200);
    expect((await signed(tablet, 'lee2', 'POST', `/gnap/clinician/patients/${'e'.repeat(32)}/bind`, { body: { key: tablet.pub } })).status).toBe(404);
    // Signing out ends the session, not the devices.
    await request(server).post('/gnap/clinician/logout').set('x-test-session', 'lee2');
    expect((await request(server).get('/gnap/clinician/me').set('x-test-session', 'lee2')).body.signedIn).toBe(false);
  });

  it('each phone is told at once of the changes it may see: the clinician only of their own requests', async () => {
    const { phone, instanceId } = await redeemed({ anything: false });
    expect((await openStream(`${baseUrl}/api/user-groups/requests/events?userId=pat01`)).status).toBe(401);
    expect((await openStream(`${baseUrl}/gnap/clinician/patients/${AS_ID}/events`)).status).toBe(401);
    const theirs = await openStream(`${baseUrl}/gnap/clinician/patients/${AS_ID}/events`, { 'x-test-session': 'lee' });
    const patients = await openStream(`${baseUrl}/api/user-groups/requests/events?userId=pat01`, { 'x-test-user': 'pat01' });
    await theirs.until((e) => e.event === 'ready');
    await patients.until((e) => e.event === 'ready');
    // Someone else, not invited, asks: the patient's phone hears of it, the clinician's doesn't.
    const stranger = newDevice('stranger');
    await signed(stranger, null, 'POST', `/gnap/as/${AS_ID}`, {
      body: { access_token: { access: [access()] }, client: { key: { proof: 'httpsig', jwk: stranger.pub }, display: { name: 'Dr. Stranger' } } }
    });
    const strangerRow = (await rows())[0].id;
    await patients.until((e) => e.event === 'changed' && JSON.parse(e.data).id === strangerRow);
    // The clinician asks: both hear of it.
    await ask(phone, instanceId);
    const mine = (await rows()).find((x) => x.requester?.invited).id;
    await theirs.until((e) => e.event === 'changed' && JSON.parse(e.data).id === mine);
    await patients.until((e) => e.event === 'changed' && JSON.parse(e.data).id === mine);
    // The patient decides: the clinician's phone hears of it.
    const before = theirs.events.length;
    await asPatient(request(server).post(`/api/user-groups/requests/${mine}/decision`)).send({ userId: 'pat01', decision: 'accept' });
    await theirs.until((e, i = theirs.events.indexOf(e)) => i >= before && e.event === 'changed');
    expect(theirs.events.some((e) => e.event === 'changed' && JSON.parse(e.data).id === strangerRow)).toBe(false);
    // Another clinician can't follow this patient.
    await register('other', 'Dr. Someone Else');
    expect((await openStream(`${baseUrl}/gnap/clinician/patients/${AS_ID}/events`, { 'x-test-session': 'other' })).status).toBe(404);
    theirs.close();
    patients.close();
  });

  it('a page cited to them opens as that one page; no other page does', async () => {
    const { phone, instanceId, invitationId } = await redeemed();
    const r = await ask(phone, instanceId, { question: 'What was her last TSH?' });
    expect((await read(phone, r.body.access_token)).body.answer).toBe(ANSWER);
    const c = await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee');
    expect(c.body.pages).toEqual([2]);
    const pageOf = (n, session = 'lee') => {
      const q = request(server).get(`/gnap/clinician/patients/${AS_ID}/page/${n}`).buffer(true).parse(binary);
      return session ? q.set('x-test-session', session) : q;
    };
    const p2 = await pageOf(2);
    expect(p2.status).toBe(200);
    expect(p2.headers['content-type']).toMatch(/^application\/pdf/);
    expect(p2.headers['cache-control']).toBe('private, no-store');
    expect((await PDFDocument.load(p2.body)).getPageCount()).toBe(1);
    // A page nobody cited to them, someone signed out, another clinician, a page that isn't there.
    const p3 = await pageOf(3);
    expect(p3.status).toBe(404);
    expect(String(p3.body)).toBe('This page was not cited to you.');
    expect((await pageOf(2, null)).status).toBe(401);
    await register('other', 'Dr. Someone Else');
    expect((await pageOf(2, 'other')).status).toBe(404);
    expect((await pageOf('x')).status).toBe(400);
    // Withdrawn: no page.
    await asPatient(request(server).post(`/api/invitations/${invitationId}/withdraw`)).send({ userId: 'pat01' });
    expect((await pageOf(2)).status).toBe(404);
  });

  it('withdrawing stops their devices, their next read and the rule it added', async () => {
    const { token, phone, instanceId, invitationId } = await redeemed();
    const r = await ask(phone, instanceId);
    const at = r.body.access_token;
    expect((await read(phone, at)).status).toBe(200);
    const w = await asPatient(request(server).post(`/api/invitations/${invitationId}/withdraw`)).send({ userId: 'pat01' });
    expect(w.body.invitation).toMatchObject({ state: 'withdrawn' });
    expect(patient().sharingPolicies).toEqual([]);
    expect((await read(phone, at)).status).toBe(403);
    expect((await ask(phone, instanceId)).status).toBe(401);
    expect((await request(server).post(`/gnap/invite/${token}/state`)).body).toEqual({ state: 'withdrawn' });
    expect((await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'lee')).status).toBe(404);
    expect((await request(server).get('/gnap/clinician/me').set('x-test-session', 'lee')).body.patients).toEqual([]);
    // Someone else's patient can't withdraw it.
    expect((await request(server).post(`/api/invitations/${invitationId}/withdraw`).set('x-test-user', 'pat02').send({ userId: 'pat02' })).status).toBe(404);
  });

  it('an unused link expires, and a withdrawn one can\'t be redeemed', async () => {
    const a = tokenOf((await invite({ days: 1 })).body.invitation.url);
    const b = await invite();
    await register('lee', 'Dr. Lee Park');
    await asPatient(request(server).post(`/api/invitations/${b.body.invitation.id}/withdraw`)).send({ userId: 'pat01' });
    expect((await redeem(newDevice(), 'lee', tokenOf(b.body.invitation.url))).body.error).toBe('WITHDRAWN');
    clock += 2 * 24 * 60 * 60 * 1000;
    expect((await request(server).post(`/gnap/invite/${a}/state`)).body).toEqual({ state: 'expired' });
    expect((await redeem(newDevice(), 'lee', a)).body.error).toBe('EXPIRED');
    // Redeeming needs the clinician's session and this device's key.
    const c = tokenOf((await invite()).body.invitation.url);
    expect((await redeem(newDevice(), null, c)).body.error).toBe('SIGN_IN');
    expect((await request(server).post(`/gnap/invite/${c}/redeem`).set('x-test-session', 'lee').send({})).body.error).toBe('KEY_NEEDED');
  });

  // ── In the room (Phone_First_Setup.md §6.6): the QR code, then "Let them in" ──

  const INTERACT = { start: ['redirect'], finish: { method: 'redirect', uri: `https://doctor.example/r/${AS_ID}`, nonce: 'client-nonce-123' } };
  const cont = (device, c, body = null) => signed(device, null, 'POST', new URL(c.uri).pathname, { token: c.access_token.value, body });
  /** The doctor scans the code and asks from their own phone's browser, then verifies an email (D1, D2). */
  const askedInPerson = async (device, { name = 'Dr. Lee Park', email = 'lpark@clinic.example', verify = true } = {}) => {
    const first = await signed(device, null, 'POST', `/gnap/as/${AS_ID}`, {
      body: { access_token: { access: [access()] }, client: { key: { proof: 'httpsig', jwk: device.pub }, display: { name } }, interact: INTERACT }
    });
    expect(first.status).toBe(200);
    if (!verify) return { first };
    const ix = new URL(first.body.interact.redirect).pathname;
    await request(server).post(`${ix}/code`).send({ email });
    const code = emails.filter((e) => e.to === email).pop().text.match(/\d{6}/)[0];
    const v = await request(server).post(`${ix}/verify`).send({ code });
    const ref = new URL(v.body.redirect).searchParams.get('interact_ref');
    const waiting = await cont(device, first.body.continue, { interact_ref: ref });
    expect(waiting.status).toBe(200);
    expect(waiting.body.access_token).toBeUndefined();
    return { first, waiting, instanceId: waiting.body.instance_id };
  };
  const letIn = (requestId) => asPatient(request(server).post('/api/invitations/let-in')).send({ userId: 'pat01', requestId });
  const claim = (device, session, instanceId) => signed(device, session, 'POST', `/gnap/clinician/patients/${AS_ID}/claim`, { body: { instanceId } });

  it('the QR code\'s address answers discovery and names the grant endpoint', async () => {
    const d = await request(server).options(`/r/${AS_ID}`);
    expect(d.status).toBe(200);
    expect(d.body.grant_request_endpoint).toBe(`${baseUrl}/gnap/as/${AS_ID}`);
    expect(d.headers.link).toBe(`<${baseUrl}/gnap/as/${AS_ID}>; rel="https://www.rfc-editor.org/rfc/rfc9635"`);
    // The page itself carries the same link (the app's page is served after it).
    expect((await request(server).get(`/r/${AS_ID}`)).headers.link).toBe(d.headers.link);
    // Another address, or a retired one, is not discovered (Express answers a bare OPTIONS itself).
    expect((await request(server).options(`/r/${'e'.repeat(32)}`)).body.grant_request_endpoint).toBeUndefined();
    cloudant.db('maia_gnap').get(`as_${AS_ID}`).retired = true;
    expect((await request(server).options(`/r/${AS_ID}`)).body.grant_request_endpoint).toBeUndefined();
  });

  it('a doctor who asked in person and verified an email is let in: their request is answered with real names, and they become the patient\'s doctor', async () => {
    const doc = newDevice('doctor-phone');
    // Not before the email is verified (decision D2).
    await askedInPerson(newDevice('early'), { name: 'Dr. Early', email: 'early@clinic.example', verify: false });
    const early = (await rows()).find((r) => r.requester?.name === 'Dr. Early');
    expect((await letIn(early.id)).body.error).toBe('EMAIL_NOT_VERIFIED');

    const { waiting, instanceId } = await askedInPerson(doc);
    const row = (await rows()).find((r) => r.requester?.name === 'Dr. Lee Park');
    expect(row).toMatchObject({ status: 'pending', requester: { email: 'lpark@clinic.example', emailVerified: true } });
    expect((await request(server).post('/api/invitations/let-in').send({ userId: 'pat01', requestId: row.id })).status).toBe(401);
    expect((await request(server).post('/api/invitations/let-in').set('x-test-user', 'pat02').send({ userId: 'pat02', requestId: row.id })).status).toBe(404);

    const r = await letIn(row.id);
    expect(r.body).toMatchObject({ success: true, answered: true, invitation: { name: 'Dr. Lee Park', state: 'redeemed', letIn: true, anything: true } });
    expect((await letIn(row.id)).body.error).toBe('ALREADY_IN');
    // The rule: they may read the records and ask anything, with real names.
    const rules = patient().sharingPolicies;
    expect(rules).toHaveLength(1);
    expect(rules[0].elements).toMatchObject({ party: { type: 'requester', alias: 'Dr. Lee Park' }, action: 'ask', scope: 'everything', signature: 'verified-by-me' });
    expect(rules[0].vocabVersion).toBe(7);
    // The request they are waiting on is answered, from the whole record, with real names.
    const done = await cont(doc, waiting.body.continue);
    expect(done.status).toBe(200);
    const got = await read(doc, done.body.access_token);
    expect(got.body).toMatchObject({ type: 'answer', form: 'identified', answer: ANSWER });
    const after = (await rows()).find((x) => x.id === row.id);
    expect(after).toMatchObject({ status: 'accepted', requester: { invited: true, email: 'lpark@clinic.example' } });
    // Their next question, from the same phone, is theirs: answered at once.
    const next = await ask(doc, instanceId, { question: 'Any allergies?' });
    expect(next.status).toBe(200);
    expect((await read(doc, next.body.access_token)).body).toMatchObject({ form: 'identified' });
    // The patient's list shows them, let in rather than by a link.
    const listed = (await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations[0];
    expect(listed).toMatchObject({ name: 'Dr. Lee Park', state: 'redeemed', letIn: true });
  });

  it('the phone they asked from opens their conversation; no other device does, and withdrawing stops it', async () => {
    const doc = newDevice('doctor-phone');
    const { instanceId } = await askedInPerson(doc);
    const row = (await rows()).find((r) => r.requester?.name === 'Dr. Lee Park');
    // Before they are let in, the phone is no one's doctor.
    expect((await claim(doc, 'docb', instanceId)).body.error).toBe('NOT_INVITED');
    const { invitation } = (await letIn(row.id)).body;
    expect((await claim(newDevice('someone-else'), 'other', instanceId)).body.error).toBe('BAD_SIGNATURE');
    expect((await claim(doc, 'docb', 'nope-nope-nope')).body.error).toBe('NOT_INVITED');
    const c = await claim(doc, 'docb', instanceId);
    expect(c.body).toMatchObject({ success: true, asId: AS_ID, instanceId, displayName: 'Dr. Lee Park', patientName: 'Pat Doe' });
    const me = await request(server).get('/gnap/clinician/me').set('x-test-session', 'docb');
    expect(me.body).toMatchObject({ signedIn: true, name: 'Dr. Lee Park', patients: [{ asId: AS_ID, patientName: 'Pat Doe' }] });
    const conv = await request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', 'docb');
    expect(conv.body.rows.map((x) => x.id)).toEqual([row.id]);
    expect(conv.body.rows[0]).toMatchObject({ status: 'accepted', requester: { invited: true } });
    // Withdrawn: the phone stops, and so do the rule and the claim.
    await asPatient(request(server).post(`/api/invitations/${invitation.id}/withdraw`)).send({ userId: 'pat01' });
    expect(patient().sharingPolicies).toHaveLength(0);
    expect((await claim(doc, 'docc', instanceId)).body.error).toBe('NOT_INVITED');
    expect((await ask(doc, instanceId)).status).toBe(401);
  });
  // ── Visitors, in person and remote (Phone_First_Setup.md §6.10) ──

  const codeFor = (email) => emails.filter((e) => e.to === email).pop().text.match(/\d{6}/)[0];
  const settings = (emailInPerson) => asPatient(request(server).post('/api/invitations/settings')).send({ userId: 'pat01', emailInPerson });
  /** Someone at the request address who says they're with the patient: no email, no interaction (V2). */
  const askedWithPatient = async (device, name = 'Dr. Lee Park') => {
    const first = await signed(device, null, 'POST', `/gnap/as/${AS_ID}`, {
      body: { access_token: { access: [access()] }, client: { key: { proof: 'httpsig', jwk: device.pub }, display: { name } }, maia_with_patient: true }
    });
    expect(first.status).toBe(200);
    expect(first.body.access_token).toBeUndefined();
    return first;
  };

  it('the request address tells its page who opened it, and nothing else about the patient', async () => {
    const visitor = (r = {}) => request(server).post(`/gnap/as/${AS_ID}/visitor`).send(r);
    expect((await visitor()).body).toEqual({ success: true, patient: false, owner: false, guest: false, emailInPerson: false });
    // The patient signed in on this browser, and a browser that remembers their MAIA ID.
    expect((await visitor().set('x-test-user', 'pat01')).body).toMatchObject({ patient: true });
    expect((await visitor({ remembered: 'pat01' })).body).toMatchObject({ patient: false, owner: true });
    expect((await visitor({ remembered: 'pat02' })).body).toMatchObject({ owner: false });
    // One of their guests.
    await redeemed();
    expect((await visitor().set('x-test-session', 'lee')).body).toMatchObject({ guest: true, patient: false });
    // The patient's rule for someone with them.
    expect((await settings(true)).body).toMatchObject({ success: true, settings: { emailInPerson: true } });
    expect((await visitor()).body.emailInPerson).toBe(true);
    expect((await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.settings).toEqual({ emailInPerson: true });
    expect((await request(server).post('/api/invitations/settings').send({ userId: 'pat01', emailInPerson: false })).status).toBe(401);
    expect((await request(server).post(`/gnap/as/${'e'.repeat(32)}/visitor`).send({})).status).toBe(404);
  });

  it('an agent asking the request address for JSON gets the discovery document', async () => {
    const d = await request(server).get(`/r/${AS_ID}`).set('Accept', 'application/json');
    expect(d.status).toBe(200);
    expect(d.body).toMatchObject({ grant_request_endpoint: `${baseUrl}/gnap/as/${AS_ID}`, maia_identify_endpoint: `${baseUrl}/gnap/as/${AS_ID}/identify` });
    expect(d.headers.vary).toMatch(/Accept/);
    expect((await request(server).get(`/r/${'e'.repeat(32)}`).set('Accept', 'application/json')).status).toBe(404);
  });

  it('a visitor verifies their email before asking: the request arrives from a verified email, with no interaction', async () => {
    const phone = newDevice('remote');
    const identify = (path, body) => signed(phone, null, 'POST', `/gnap/as/${AS_ID}/identify${path}`, { body: { key: phone.pub, ...body } });
    // Signed by the key it names, or nothing.
    expect((await request(server).post(`/gnap/as/${AS_ID}/identify`).send({ key: phone.pub, email: 'a@b.example' })).status).toBe(401);
    expect((await identify('/verify', { code: '000000' })).body.error).toBe('NO_PENDING');
    expect((await identify('', { name: 'Dr. Remote', email: 'not-an-email' })).body.error).toBe('INVALID_EMAIL');
    expect((await identify('', { name: 'Dr. Remote', email: 'remote@clinic.example' })).body).toMatchObject({ success: true, sent: true });
    expect((await identify('/verify', { code: '000000' })).body.error).toBe('BAD_CODE');
    const v = await identify('/verify', { code: codeFor('remote@clinic.example') });
    expect(v.body).toMatchObject({ success: true, displayName: 'Dr. Remote' });
    // Its first request presents the instance: verified, waiting for the patient, no code to enter.
    const r = await ask(phone, v.body.instance_id);
    expect(r.status).toBe(200);
    expect(r.body.interact).toBeUndefined();
    const row = (await rows())[0];
    expect(row).toMatchObject({ status: 'pending', requester: { name: 'Dr. Remote', email: 'remote@clinic.example', emailVerified: true } });
    // So the patient can let them in. They aren't in the room, so no visit opens.
    expect((await letIn(row.id)).body).toMatchObject({ success: true, answered: true });
    expect(cloudant.db('maia_gnap').get('visit_pat01')).toBeUndefined();
  });

  it('someone with the patient asks with no email; the patient lets them in, and their phone becomes their conversation', async () => {
    const doc = newDevice('in-room');
    const first = await askedWithPatient(doc);
    const row = (await rows())[0];
    expect(row).toMatchObject({ status: 'pending', requester: { name: 'Dr. Lee Park', emailVerified: false, withPatient: true } });
    // The patient's own rule asks for an email in person too: not without one.
    await settings(true);
    expect((await letIn(row.id)).body.error).toBe('EMAIL_NOT_VERIFIED');
    await settings(false);
    const r = await letIn(row.id);
    expect(r.body).toMatchObject({ success: true, answered: true, invitation: { name: 'Dr. Lee Park', letIn: true, redeemerEmail: null } });
    // They're in the room: their visit opens, in the conversation they asked in (gnap/visit.js).
    expect(cloudant.db('maia_gnap').get('visit_pat01')).toMatchObject({ thread: conversationOf(cloudant.db('maia_as_requests').get(row.id)), physicianName: 'Dr. Lee Park', how: 'let-in', listen: null });
    // Their next check gets the answer, with real names, and the device it was asked from.
    const done = await cont(doc, first.body.continue);
    expect(done.status).toBe(200);
    expect(done.body.instance_id).toEqual(expect.any(String));
    expect((await read(doc, done.body.access_token)).body).toMatchObject({ type: 'answer', form: 'identified' });
    const c = await claim(doc, 'room', done.body.instance_id);
    expect(c.body).toMatchObject({ success: true, asId: AS_ID, displayName: 'Dr. Lee Park' });
    expect((await request(server).get('/gnap/clinician/me').set('x-test-session', 'room')).body).toMatchObject({ signedIn: true, hasPasskey: false });
    // The patient's list says how they came in.
    const listed = (await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations[0];
    expect(listed).toMatchObject({ state: 'redeemed', letIn: true, redeemerEmail: null });
    // Someone who didn't say they're with the patient can't be let in without an email.
    const far = newDevice('far2');
    await signed(far, null, 'POST', `/gnap/as/${AS_ID}`, { body: { access_token: { access: [access()] }, client: { key: { proof: 'httpsig', jwk: far.pub }, display: { name: 'Far Away' } } } });
    const farRow = (await rows()).find((x) => x.requester?.name === 'Far Away');
    expect(farRow.requester.withPatient).toBeFalsy();
    expect((await letIn(farRow.id)).body.error).toBe('EMAIL_NOT_VERIFIED');
  });

  it('the in-person code lasts ten minutes and works once, with a name only; a passkey can be saved later', async () => {
    const made = (await invite({ name: '', inPerson: true, anything: true })).body.invitation;
    expect(made).toMatchObject({ inPerson: true, state: 'open', expiresAt: '2026-12-12T12:10:00.000Z' });
    const token = tokenOf(made.url);
    expect((await request(server).post(`/gnap/invite/${token}/state`)).body).toEqual({ state: 'open', inPerson: true, askEmail: false });
    // The patient's own browser, scanning their own code (a demonstration), is told it's theirs; another patient's isn't.
    expect((await request(server).post(`/gnap/invite/${token}/state`).set('x-test-user', 'pat01')).body).toMatchObject({ state: 'open', own: true });
    expect((await request(server).post(`/gnap/invite/${token}/state`).set('x-test-user', 'pat02')).body).not.toHaveProperty('own');
    const phone = newDevice('dr-phone');
    const join = (device, session, body) => signed(device, session, 'POST', `/gnap/invite/${token}/join`, { body: { key: device.pub, ...body } });
    expect((await join(phone, 'room', { name: '  ' })).body.error).toBe('NAME_NEEDED');
    const j = await join(phone, 'room', { name: 'Dr. Lee Park' });
    expect(j.body).toMatchObject({ success: true, asId: AS_ID, displayName: 'Dr. Lee Park', patientName: 'Pat Doe' });
    expect((await join(newDevice('again'), 'other', { name: 'Someone' })).body.error).toBe('ALREADY_USED');
    // In: the patient's rule lets them ask anything, with real names, from that phone.
    expect(patient().sharingPolicies[0].elements.party).toMatchObject({ alias: 'Dr. Lee Park' });
    const r = await ask(phone, j.body.instanceId);
    expect((await read(phone, r.body.access_token)).body).toMatchObject({ form: 'identified' });
    // That phone signs them in again; no passkey yet.
    expect((await claim(phone, 'later', j.body.instanceId)).body).toMatchObject({ success: true });
    expect((await request(server).get('/gnap/clinician/me').set('x-test-session', 'room')).body).toMatchObject({ name: 'Dr. Lee Park', hasPasskey: false });
    // Their passkey, saved later, is added to who they are here.
    const o = await request(server).post('/gnap/clinician/passkey/register-options').set('x-test-session', 'room').send({});
    expect(o.status).toBe(200);
    const v = await request(server).post('/gnap/clinician/passkey/register-verify').set('x-test-session', 'room')
      .send({ challengeId: o.body.challengeId, response: { id: 'cred-room', good: true, challenge: o.body.options.challenge } });
    expect(v.body).toMatchObject({ success: true, name: 'Dr. Lee Park' });
    const me = (await request(server).get('/gnap/clinician/me').set('x-test-session', 'room')).body;
    expect(me).toMatchObject({ hasPasskey: true, patients: [{ asId: AS_ID }] });
    // A second one needs a name: they now have a passkey of their own.
    expect((await request(server).post('/gnap/clinician/passkey/register-options').set('x-test-session', 'room').send({})).body.error).toBe('NAME_NEEDED');
    // The patient's list shows them as joined in person.
    const listed = (await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations.find((i) => i.state === 'redeemed');
    expect(listed).toMatchObject({ inPerson: true, redeemerName: 'Dr. Lee Park' });
    // Unused for ten minutes, a code expires.
    const late = tokenOf((await invite({ name: '', inPerson: true })).body.invitation.url);
    clock += 11 * 60 * 1000;
    const latePhone = newDevice('late');
    expect((await signed(latePhone, 'late', 'POST', `/gnap/invite/${late}/join`, { body: { key: latePhone.pub, name: 'Dr. Late' } })).body.error).toBe('EXPIRED');
  });

  describe('the patient\'s guests (Phone_First_Setup.md §6.10)', () => {
    const MIN = 60 * 1000;
    const listed = async () => (await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations;
    const guest = async (name) => (await listed()).find((i) => i.state === 'redeemed' && i.redeemerName === name);
    const joins = async (session, name) => {
      const made = (await invite({ name: '', inPerson: true })).body.invitation;
      const device = newDevice(session);
      const j = await signed(device, session, 'POST', `/gnap/invite/${tokenOf(made.url)}/join`, { body: { key: device.pub, name } });
      expect(j.body.success).toBe(true);
      return { device, instanceId: j.body.instanceId, id: made.id };
    };
    const opens = (session) => request(server).get(`/gnap/clinician/patients/${AS_ID}/conversations`).set('x-test-session', session);
    const at = () => new Date(clock).toISOString();

    it('carry how they joined, whether they have a passkey, and when they were last seen', async () => {
      await redeemed();
      const joined = at();
      expect(await guest('Dr. Lee Park')).toMatchObject({ remote: true, hasPasskey: true, here: false, lastSeenAt: joined, arrivedAt: joined });
      clock += MIN;
      await joins('room', 'Dr. Kim Ito');
      expect(await guest('Dr. Kim Ito')).toMatchObject({ remote: false, hasPasskey: false, lastSeenAt: at(), arrivedAt: at() });
      // An open link is nobody yet.
      await invite({ name: 'Dr. Open' });
      const open = (await listed()).find((i) => i.state === 'open');
      expect(open).toMatchObject({ lastSeenAt: null, arrivedAt: null });
      expect(open).not.toHaveProperty('hasPasskey');
    });

    it('are seen while their page is open, saved every few minutes; a return after a while away, or after signing out, is a new arrival', async () => {
      const { device, instanceId } = await joins('room', 'Dr. Kim Ito');
      const first = at();
      expect((await opens('room')).status).toBe(200);
      clock += 2 * MIN;
      await opens('room');
      expect(await guest('Dr. Kim Ito')).toMatchObject({ lastSeenAt: first, arrivedAt: first }); // not saved each time
      clock += 4 * MIN;
      await opens('room');
      const six = at();
      expect(await guest('Dr. Kim Ito')).toMatchObject({ lastSeenAt: six, arrivedAt: first });
      clock += 40 * MIN;
      await opens('room');
      const back = at();
      expect(await guest('Dr. Kim Ito')).toMatchObject({ lastSeenAt: back, arrivedAt: back });
      // Signed out: when they were last seen stays. The same phone signs them in again, with no passkey and no new code.
      clock += MIN;
      await request(server).post('/gnap/clinician/logout').set('x-test-session', 'room').send({});
      expect(await guest('Dr. Kim Ito')).toMatchObject({ lastSeenAt: back, arrivedAt: back, signedOutAt: at(), here: false });
      clock += MIN;
      expect((await claim(device, 'room-again', instanceId)).body.success).toBe(true);
      await opens('room-again');
      expect(await guest('Dr. Kim Ito')).toMatchObject({ lastSeenAt: at(), arrivedAt: at(), signedOutAt: null });
    });

    it('are here while their phone keeps asking; when it stops, the patient is told when they were last seen', async () => {
      await joins('room', 'Dr. Kim Ito');
      const mine = await openStream(`${baseUrl}/api/user-groups/requests/events?userId=pat01`, { 'x-test-user': 'pat01' });
      await mine.until((e) => e.event === 'ready');
      await opens('room');
      await mine.until((e) => e.event === 'changed');
      expect((await guest('Dr. Kim Ito')).here).toBe(true);
      clock += MIN;
      const last = at();
      await opens('room');
      const told = mine.events.length;
      clock += MIN;
      // It stops asking (closed, or off the screen).
      for (let i = 0; i < 40 && (await guest('Dr. Kim Ito')).lastSeenAt !== last; i++) await new Promise((r) => setTimeout(r, 20));
      expect(await guest('Dr. Kim Ito')).toMatchObject({ here: false, lastSeenAt: last });
      expect(mine.events.length).toBeGreaterThan(told);
      // Signed out, they aren't here at once.
      await opens('room');
      expect((await guest('Dr. Kim Ito')).here).toBe(true);
      await request(server).post('/gnap/clinician/logout').set('x-test-session', 'room').send({});
      expect((await guest('Dr. Kim Ito')).here).toBe(false);
      mine.close();
    });

    it('removed, are off the list and out: no more questions, and no way back from their phone', async () => {
      const { device, instanceId, id } = await joins('room', 'Dr. Kim Ito');
      expect((await ask(device, instanceId)).status).toBe(200);
      expect((await asPatient(request(server).post(`/api/invitations/${id}/withdraw`)).send({ userId: 'pat01' })).status).toBe(200);
      expect(await guest('Dr. Kim Ito')).toBeUndefined();
      expect((await ask(device, instanceId)).status).toBeGreaterThanOrEqual(400);
      expect((await claim(device, 'room-again', instanceId)).status).toBe(404);
      expect((await opens('room')).status).toBe(404);
      expect(patient().sharingPolicies).toEqual([]);
    });

    const stop = (id, body = {}) => asPatient(request(server).post(`/api/invitations/${id}/withdraw`)).send({ userId: 'pat01', ...body });
    const askRestart = (session, thread) => request(server).post(`/gnap/clinician/patients/${AS_ID}/restart`).set('x-test-session', session).send(thread ? { thread } : {});
    const answer = (id, yes) => asPatient(request(server).post(`/api/invitations/${id}/restart`)).send({ userId: 'pat01', answer: yes ? 'yes' : 'no' });
    const me = async (session) => (await request(server).get('/gnap/clinician/me').set('x-test-session', session)).body;
    const listedAs = async (id) => (await listed()).find((i) => i.id === id);

    it('stopped, stay on the patient\'s list until its trash under History takes them off; then they can\'t ask to restart', async () => {
      const { id } = await joins('room', 'Dr. Kim Ito');
      expect((await stop(id)).status).toBe(200);
      expect(await listedAs(id)).toMatchObject({ state: 'withdrawn', redeemerName: 'Dr. Kim Ito', offList: false, restart: null });
      // Their page says who stopped them, and when.
      expect(await me('room')).toMatchObject({ patients: [], past: [{ asId: AS_ID, patientName: 'Pat Doe', stoppedAt: at(), removed: false }] });
      clock += MIN;
      expect((await stop(id, { offList: true })).status).toBe(200);
      expect(await listedAs(id)).toMatchObject({ state: 'withdrawn', offList: true });
      expect((await me('room')).past[0]).toMatchObject({ removed: true });
      expect((await askRestart('room')).status).toBe(404);
    });

    it('stopped, they ask to restart; the patient\'s yes puts back the same invitation, its device, its rule and the conversation they asked from', async () => {
      const { device, instanceId, id } = await joins('room', 'Dr. Kim Ito');
      const thread = 'conv-kim-1';
      const asked = await signed(device, null, 'POST', `/gnap/as/${AS_ID}`, { body: { access_token: { access: [access()] }, client: instanceId, maia_thread: thread } });
      expect(asked.status).toBe(200);
      expect(patient().sharingPolicies).toHaveLength(1);
      clock += MIN;
      await stop(id);
      expect((await ask(device, instanceId)).status).toBeGreaterThanOrEqual(400);
      expect(patient().sharingPolicies).toEqual([]);
      clock += MIN;
      const r = await askRestart('room', thread);
      expect(r.body).toMatchObject({ success: true, restart: { askedAt: at(), answer: null } });
      const askedAt = at();
      clock += MIN;
      // Asked again while it waits: the same ask.
      expect((await askRestart('room', thread)).body.restart.askedAt).toBe(askedAt);
      expect(await listedAs(id)).toMatchObject({ state: 'withdrawn', restart: { askedAt, answer: null } });
      expect((await me('room')).past[0].restart).toMatchObject({ askedAt, answer: null });
      clock += MIN;
      const yes = await answer(id, true);
      expect(yes.body).toMatchObject({ success: true, invitation: { state: 'redeemed', restart: { answer: 'yes', answeredAt: at() }, arrivedAt: at() } });
      expect(await me('room')).toMatchObject({ patients: [{ asId: AS_ID, visit: true, restart: { answer: 'yes' } }], past: [] });
      expect((await ask(device, instanceId)).status).toBe(200);
      expect(patient().sharingPolicies).toHaveLength(1);
      expect(cloudant.db('maia_gnap').get('visit_pat01')).toMatchObject({ thread, subject: expect.any(String), how: 'restart' });
      expect(cloudant.db('maia_gnap').get('visit_pat01').endedAt).toBeUndefined();
      // Answered: it can't be answered again.
      expect((await answer(id, true)).status).toBe(409);
    });

    it('a "Not now" stands for ten minutes; then they may ask again', async () => {
      const { id } = await joins('room', 'Dr. Kim Ito');
      await stop(id);
      await askRestart('room');
      clock += MIN;
      expect((await answer(id, false)).body.invitation).toMatchObject({ state: 'withdrawn', restart: { answer: 'no', answeredAt: at() } });
      expect((await me('room')).past[0].restart).toMatchObject({ answer: 'no' });
      clock += 5 * MIN;
      expect((await askRestart('room')).body).toMatchObject({ success: false, error: 'TOO_SOON', restart: { answer: 'no' } });
      clock += 6 * MIN;
      expect((await askRestart('room')).body).toMatchObject({ success: true, restart: { askedAt: at(), answer: null } });
      // Taken off the list while it waits: the ask is answered, and goes no further.
      await stop(id, { offList: true });
      expect((await listedAs(id)).restart).toMatchObject({ answer: 'no' });
      expect((await answer(id, true)).status).toBe(409);
    });

    it('still invited after their visit ended, a guest\'s ask to restart opens the visit again; nobody else can ask', async () => {
      const { id } = await joins('room', 'Dr. Kim Ito');
      const visit = cloudant.db('maia_gnap').get('visit_pat01');
      await cloudant.saveDocument('maia_gnap', { ...visit, endedAt: at(), endedBy: 'patient' });
      clock += MIN;
      expect((await askRestart('room')).body.success).toBe(true);
      expect((await answer(id, true)).body.invitation).toMatchObject({ state: 'redeemed', restart: { answer: 'yes' } });
      const again = cloudant.db('maia_gnap').get('visit_pat01');
      expect(again.endedAt).toBeUndefined();
      expect(again.thread).not.toBe(visit.thread); // no conversation of theirs there yet: a fresh page
      expect((await request(server).post(`/gnap/clinician/patients/${AS_ID}/restart`).send({})).status).toBe(401);
      await register('other', 'Dr. Ana Ruiz');
      expect((await askRestart('other')).status).toBe(404);
    });

    it('stay on the list however many unused codes came after them, which leave it', async () => {
      const { id } = await joins('room', 'Dr. Kim Ito');
      for (let i = 0; i < 60; i++) {
        clock += 11 * MIN;
        expect((await invite({ name: '', inPerson: true })).status).toBe(200);
      }
      expect((await guest('Dr. Kim Ito'))?.id).toBe(id);
      clock += 3 * 24 * 60 * MIN;
      await invite({ name: 'Dr. New' });
      expect((await listed()).map((i) => i.state).sort()).toEqual(['open', 'redeemed']);
    });
  });

  it('a link can\'t be used with a name only', async () => {
    const token = tokenOf((await invite()).body.invitation.url);
    const phone = newDevice();
    expect((await signed(phone, 'x', 'POST', `/gnap/invite/${token}/join`, { body: { key: phone.pub, name: 'Dr. Lee Park' } })).body.error).toBe('PASSKEY_NEEDED');
  });

  it('a link that asks for an email is used only after one is verified on that browser; the patient sees it', async () => {
    const made = (await invite({ askEmail: true })).body.invitation;
    expect(made.askEmail).toBe(true);
    const token = tokenOf(made.url);
    expect((await request(server).post(`/gnap/invite/${token}/state`).set('x-test-session', 'lee')).body).toEqual({ state: 'open', inPerson: false, askEmail: true, emailVerified: false });
    await register('lee', 'Dr. Lee Park');
    const phone = newDevice();
    expect((await redeem(phone, 'lee', token)).body.error).toBe('EMAIL_NEEDED');
    const email = (path, body) => request(server).post(`/gnap/invite/${token}/email${path}`).set('x-test-session', 'lee').send(body);
    expect((await email('/verify', { code: '000000' })).body.error).toBe('NO_PENDING');
    expect((await email('', { email: 'lpark@clinic.example' })).body).toMatchObject({ success: true, sent: true });
    expect((await email('/verify', { code: '000000' })).body.error).toBe('BAD_CODE');
    expect((await email('/verify', { code: codeFor('lpark@clinic.example') })).body).toMatchObject({ success: true, email: 'lpark@clinic.example' });
    expect((await request(server).post(`/gnap/invite/${token}/state`).set('x-test-session', 'lee')).body.emailVerified).toBe(true);
    // Another browser hasn't verified it.
    expect((await request(server).post(`/gnap/invite/${token}/state`).set('x-test-session', 'other')).body.emailVerified).toBe(false);
    expect((await redeem(phone, 'lee', token)).status).toBe(200);
    const listed = (await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations[0];
    expect(listed).toMatchObject({ state: 'redeemed', redeemerName: 'Dr. Lee Park', redeemerEmail: 'lpark@clinic.example' });
    // A link that doesn't ask has no email step.
    const plain = tokenOf((await invite()).body.invitation.url);
    expect((await request(server).post(`/gnap/invite/${plain}/email`).set('x-test-session', 'lee').send({ email: 'x@y.example' })).status).toBe(404);
  });

  it('in person, the patient\'s rule asks for an email too: the code then asks for one before the name', async () => {
    await settings(true);
    const made = (await invite({ name: '', inPerson: true })).body.invitation;
    expect(made.askEmail).toBe(true);
    const token = tokenOf(made.url);
    const phone = newDevice();
    const join = () => signed(phone, 'room', 'POST', `/gnap/invite/${token}/join`, { body: { key: phone.pub, name: 'Dr. Lee Park' } });
    expect((await join()).body.error).toBe('EMAIL_NEEDED');
    await request(server).post(`/gnap/invite/${token}/email`).set('x-test-session', 'room').send({ email: 'lpark@clinic.example' });
    await request(server).post(`/gnap/invite/${token}/email/verify`).set('x-test-session', 'room').send({ code: codeFor('lpark@clinic.example') });
    expect((await join()).body).toMatchObject({ success: true });
    expect((await asPatient(request(server).get('/api/invitations?userId=pat01'))).body.invitations[0]).toMatchObject({ redeemerEmail: 'lpark@clinic.example' });
  });

  it('the email step still works after the patient answered (issue 109), and says so plainly once the request is closed', async () => {
    const doc = newDevice('slow');
    const first = await signed(doc, null, 'POST', `/gnap/as/${AS_ID}`, {
      body: { access_token: { access: [access()] }, client: { key: { proof: 'httpsig', jwk: doc.pub }, display: { name: 'Dr. Slow' } }, interact: INTERACT }
    });
    const ix = new URL(first.body.interact.redirect).pathname;
    const row = (await rows())[0];
    // The patient answers before the email is verified.
    await asPatient(request(server).post(`/api/user-groups/requests/${row.id}/decision`)).send({ userId: 'pat01', decision: 'accept' });
    expect((await request(server).post(`${ix}/code`).send({ email: 'slow@clinic.example' })).body).toMatchObject({ success: true });
    const v = await request(server).post(`${ix}/verify`).send({ code: codeFor('slow@clinic.example') });
    expect(v.body).toMatchObject({ success: true, done: true });
    const ref = new URL(v.body.redirect).searchParams.get('interact_ref');
    const done = await cont(doc, first.body.continue, { interact_ref: ref });
    expect(done.status).toBe(200);
    expect(done.body.access_token).toBeDefined();
    expect((await rows()).find((x) => x.id === row.id)).toMatchObject({ status: 'accepted', requester: { email: 'slow@clinic.example', emailVerified: true } });
    // Declined: the page and its steps say the request is closed.
    const other = newDevice('declined');
    const second = await signed(other, null, 'POST', `/gnap/as/${AS_ID}`, {
      body: { access_token: { access: [access()] }, client: { key: { proof: 'httpsig', jwk: other.pub }, display: { name: 'Dr. No' } }, interact: INTERACT }
    });
    const ix2 = new URL(second.body.interact.redirect).pathname;
    const row2 = (await rows()).find((x) => x.requester?.name === 'Dr. No');
    await asPatient(request(server).post(`/api/user-groups/requests/${row2.id}/decision`)).send({ userId: 'pat01', decision: 'decline' });
    const page = await request(server).get(ix2);
    expect(page.status).toBe(200);
    expect(page.text).toMatch(/This request is closed/);
    expect((await request(server).post(`${ix2}/code`).send({ email: 'no@clinic.example' })).body.error).toBe('CLOSED');
  });
});
