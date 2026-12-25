/**
 * Setting up a MAIA on a phone (Documentation/Phone_First_Setup.md, phase A):
 * what a verified email opens (POST /api/phone-setup/email), and a passkey
 * sign-in from a signed-out browser, whose challenge waits under a token
 * because the session store keeps no session without an account.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import express from 'express';
import session from 'express-session';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { serve } from '../helpers/serve.js';
import setupAuthRoutes from '../../server/routes/auth.js';
import { issueCode, issueVerified } from '../../server/emailVerification.js';

const b64u = (s) => Buffer.from(s, 'utf8').toString('base64url');

class FakeCloudant {
  constructor(docs = []) { this.docs = new Map(docs.map((d) => [d._id, JSON.parse(JSON.stringify(d))])); }
  async getDocument(_db, id) { const d = this.docs.get(id); return d ? JSON.parse(JSON.stringify(d)) : null; }
  async saveDocument(_db, doc) { this.docs.set(doc._id, JSON.parse(JSON.stringify({ ...doc, _rev: String(Date.now()) }))); return { ok: true }; }
  async getAllDocuments() { return [...this.docs.values()]; }
  async findDocuments(_db, q) {
    const s = q.selector || {};
    let docs = [...this.docs.values()];
    if (s.credentialID?.$eq) docs = docs.filter((d) => d.credentialID === s.credentialID.$eq);
    if (s.email?.$regex) {
      // CouchDB's Mango $regex is PCRE: (?i) turns on case-insensitive matching.
      const src = String(s.email.$regex);
      const re = new RegExp(src.replace(/^\(\?i\)/, ''), src.startsWith('(?i)') ? 'i' : '');
      docs = docs.filter((d) => typeof d.email === 'string' && re.test(d.email));
    }
    return { docs };
  }
}

const fakePasskeys = {
  rpID: 'agropper.xyz',
  hostname: () => 'maia.agropper.xyz',
  resolveExpectedOrigin: () => 'https://maia.agropper.xyz',
  generateDiscoverableOptions: async () => ({ challenge: `chal-${Math.random().toString(36).slice(2)}`, rpId: 'agropper.xyz', userVerification: 'required' }),
  verifyAuthentication: async ({ response, expectedChallenge, userDoc }) => ({
    verified: typeof expectedChallenge === 'string' && expectedChallenge.startsWith('chal-') && response.response.signature === 'good',
    userDoc: { ...userDoc, counter: (userDoc.counter || 0) + 1 }
  })
};

const makeApp = async (docs) => {
  const cloudant = new FakeCloudant(docs);
  const app = express();
  app.use(express.json());
  app.use(cookieParser('t'));
  app.use(session({ secret: 't', resave: false, saveUninitialized: false }));
  // An account with a private AI already: signing in finds it.
  const doClient = { agent: { get: async (id) => ({ uuid: id, name: id, deployment: { status: 'STATUS_RUNNING', url: 'https://agent.example' } }) } };
  setupAuthRoutes(app, fakePasskeys, cloudant, doClient, { logEvent: async () => {} });
  app.get('/whoami', (req, res) => res.json({ userId: req.session?.userId || null }));
  return { cloudant, server: await serve(app) };
};

const ANN = {
  _id: 'ann01', userId: 'ann01', displayName: 'ann01', email: 'Ann@Example.com', emailVerified: true,
  credentialID: 'cred-ann', credentialPublicKey: 'pk', counter: 1, updatedAt: '2026-12-01T00:00:00.000Z'
};

describe('what a verified email opens', () => {
  const verified = (email) => issueVerified(email).token;

  it('needs an email whose code was right', async () => {
    const { server } = await makeApp([ANN]);
    expect((await request(server).post('/api/phone-setup/email').send({})).status).toBe(403);
    const { token } = issueCode('ann@example.com');
    const r = await request(server).post('/api/phone-setup/email').send({ token });
    expect(r.status).toBe(403);
    expect(r.body.error).toBe('VERIFY_EMAIL');
  });

  it('an email whose MAIA has a passkey signs in to it, and signs nobody in yet', async () => {
    const { server } = await makeApp([ANN]);
    const agent = request.agent(server);
    const r = await agent.post('/api/phone-setup/email').send({ token: verified('ann@example.com') });
    expect(r.body).toEqual({ success: true, next: 'sign-in', userId: 'ann01' });
    expect((await agent.get('/whoami')).body.userId).toBeNull();
  });

  it('with two MAIAs for one email, the one used last, and the other named beside it', async () => {
    const newer = { ...ANN, _id: 'ann02', userId: 'ann02', credentialID: 'cred-ann2', email: 'ann@example.com', updatedAt: '2026-12-10T00:00:00.000Z' };
    const { server } = await makeApp([ANN, newer]);
    const r = await request(server).post('/api/phone-setup/email').send({ token: verified('ann@example.com') });
    expect(r.body).toEqual({ success: true, next: 'sign-in', userId: 'ann02', others: ['ann01'] });
  });

  it('"Make a new MAIA" passes over the MAIAs with a passkey: a new one, or the one still waiting for its passkey', async () => {
    const { server } = await makeApp([ANN]);
    const fresh = await request(server).post('/api/phone-setup/email').send({ token: verified('ann@example.com'), fresh: true });
    expect(fresh.body).toEqual({ success: true, next: 'new' });
    const waiting = { _id: 'ann03', userId: 'ann03', displayName: 'ann03', email: 'ann@example.com', emailVerified: true, temporaryAccount: true };
    const { server: s2 } = await makeApp([ANN, waiting]);
    const agent = request.agent(s2);
    const again = await agent.post('/api/phone-setup/email').send({ token: verified('ann@example.com'), fresh: true });
    expect(again.body).toMatchObject({ success: true, next: 'passkey', user: { userId: 'ann03' } });
    expect((await agent.get('/whoami')).body.userId).toBe('ann03');
    // Without it, the email still signs in to its MAIA.
    expect((await request(s2).post('/api/phone-setup/email').send({ token: verified('ann@example.com') })).body.next).toBe('sign-in');
  });

  it('an email whose MAIA has no passkey yet goes on to make it, in a session for that MAIA', async () => {
    const waiting = { _id: 'cy03', userId: 'cy03', displayName: 'cy03', email: 'cy@example.com', emailVerified: true, temporaryAccount: true };
    const { server } = await makeApp([ANN, waiting]);
    const agent = request.agent(server);
    const r = await agent.post('/api/phone-setup/email').send({ token: verified('cy@example.com') });
    expect(r.body).toMatchObject({ success: true, next: 'passkey', user: { userId: 'cy03', isTemporary: true } });
    expect(String(r.headers['set-cookie'] || '')).toContain('maia_temp_user=');
    expect((await agent.get('/whoami')).body.userId).toBe('cy03');
  });

  it('any other email starts a new MAIA: none, an unverified one, the admin\'s, or one that only looks alike', async () => {
    const unverified = { _id: 'dee04', userId: 'dee04', email: 'dee@example.com', emailVerified: false, credentialID: 'cred-dee' };
    const admin = { _id: 'admin', userId: 'admin', email: 'boss@example.com', emailVerified: true, credentialID: 'cred-admin' };
    const lookalike = { _id: 'eve05', userId: 'eve05', email: 'aXb@example.com', emailVerified: true, credentialID: 'cred-eve' };
    const { server } = await makeApp([ANN, unverified, admin, lookalike]);
    for (const email of ['new@example.com', 'dee@example.com', 'boss@example.com', 'a.b@example.com']) {
      const r = await request(server).post('/api/phone-setup/email').send({ token: verified(email) });
      expect(r.body, email).toEqual({ success: true, next: 'new' });
    }
  });
});

describe('signing in with a passkey from a signed-out browser', () => {
  afterEach(() => vi.useRealTimers());
  const assertion = (id, handle, signature = 'good') => ({ id, rawId: id, type: 'public-key', response: { userHandle: b64u(handle), signature } });
  const SIGNED = { ...ANN, assignedAgentId: 'agent-ann' };

  it('the challenge comes back with its token, without a session', async () => {
    const { server } = await makeApp([SIGNED]);
    const opts = await request(server).post('/api/passkey/discover');
    const token = opts.headers['x-maia-discover-token'];
    expect(token).toMatch(/^[a-f0-9]{32}$/);
    // A separate request, no cookie: only the token links the two.
    const ok = await request(server).post('/api/passkey/discover-verify').send({ response: assertion('cred-ann', 'ann01@maia.agropper.xyz'), token });
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ userId: 'ann01' });
    const again = await request(server).post('/api/passkey/discover-verify').send({ response: assertion('cred-ann', 'ann01@maia.agropper.xyz'), token });
    expect(again.status).toBe(400);
  });

  it('refuses an unknown token, and one older than five minutes', async () => {
    const { server } = await makeApp([SIGNED]);
    const bad = await request(server).post('/api/passkey/discover-verify').send({ response: assertion('cred-ann', 'ann01@maia.agropper.xyz'), token: 'f'.repeat(32) });
    expect(bad.status).toBe(400);
    vi.useFakeTimers({ toFake: ['Date'] });
    const opts = await request(server).post('/api/passkey/discover');
    vi.setSystemTime(Date.now() + 6 * 60 * 1000);
    const late = await request(server).post('/api/passkey/discover-verify')
      .send({ response: assertion('cred-ann', 'ann01@maia.agropper.xyz'), token: opts.headers['x-maia-discover-token'] });
    expect(late.status).toBe(400);
  });
});
