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
  let server, cloudant, clock, baseUrl, sessions, privatelyAsked, answered;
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
      cloudant, sendEmail: async () => true, now: () => clock, publicBaseUrl: () => baseUrl, holds,
      answerer: async (input) => { answered.push(input); return { text: 'From the lists.', model: 'm', truncated: false }; }, answerWaitMs: 2000, privateAsk
    });
    setupGroupRoutes(app, cloudant, { logEvent: () => {} }, { sendEmail: async () => true, gnapHooks });
    setupInvitationRoutes(app, { cloudant, gnapHooks, webauthn, now: () => clock, publicBaseUrl: () => baseUrl, readSourcePdf: async (u) => (u?.userId === 'pat01' ? SOURCE_PDF : null) });
    server = await serve(app);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  const asPatient = (r) => r.set('x-test-user', 'pat01');
  const invite = (body = {}) => asPatient(request(server).post('/api/invitations')).send({ userId: 'pat01', name: 'Dr. Lee Park', ...body });
  const tokenOf = (url) => url.split('/i/')[1];

  if (!live) {
    it('has no invitations', async () => {
      expect((await invite()).status).toBe(404);
      expect((await request(server).post(`/gnap/invite/${'a'.repeat(32)}/state`)).status).toBe(404);
      expect((await request(server).get('/gnap/clinician/me')).status).toBe(404);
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
    expect(state.body).toEqual({ state: 'open' });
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
});
