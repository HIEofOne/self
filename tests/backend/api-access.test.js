/**
 * Account access: the session decides whose account a request acts on,
 * and a session can only be obtained with proof of ownership.
 *
 * Unit tests for the /api guard, plus integration tests that drive the REAL
 * auth routes (in-memory database, real express-session, signed cookies).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import express from 'express';
import session from 'express-session';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { createApiGuard, isLocalDevRequest, provesAccount, isInternalCall, INTERNAL_CALL_HEADER, TEMP_USER_COOKIE } from '../../server/utils/api-guard.js';
import setupAuthRoutes from '../../server/routes/auth.js';
import { serve } from '../helpers/serve.js';
import { issueCode, checkCode } from '../../server/emailVerification.js';

// ── Guard unit tests ────────────────────────────────────────────────────
const run = async (guard, req) => {
  let status = null; let passed = false;
  const res = { status(n) { status = n; return this; }, json() { return this; } };
  await guard({ method: 'GET', query: {}, body: {}, path: '/api/x', ...req }, res, () => { passed = true; });
  return passed ? 'next' : status;
};

describe('api guard', () => {
  const guard = createApiGuard({ getDeepLinkOwnerId: async () => 'owner01' });

  it('lets requests that name no account through (handlers decide)', async () => {
    expect(await run(guard, { session: {} })).toBe('next');
  });
  it('refuses a named account with no session (401) and a different user (403)', async () => {
    expect(await run(guard, { query: { userId: 'victim01' }, session: {} })).toBe(401);
    expect(await run(guard, { body: { userId: 'victim01' }, session: { userId: 'mallory07' } })).toBe(403);
  });
  it('allows the account owner and the admin', async () => {
    expect(await run(guard, { query: { userId: 'alice01' }, session: { userId: 'alice01' } })).toBe('next');
    expect(await run(guard, { query: { userId: 'alice01' }, session: { userId: 'admin' } })).toBe('next');
  });
  it('restricted (the Personal AS edition): the admin manages accounts, but can\'t open a patient\'s data', async () => {
    const restricted = createApiGuard({ restrictAdmin: () => true });
    const admin = { userId: 'admin' };
    for (const path of ['/api/patient-summary', '/api/user-files', '/api/provisioning-log', '/api/user-settings', '/api/user-groups/requests']) {
      expect(await run(restricted, { path, query: { userId: 'alice01' }, session: admin })).toBe(403);
    }
    expect(await run(restricted, { method: 'POST', path: '/api/admin/credits-grant', body: { userId: 'alice01' }, session: admin })).toBe('next');
    expect(await run(restricted, { path: '/api/billing/balance', query: { userId: 'alice01' }, session: admin })).toBe('next');
    expect(await run(restricted, { path: '/api/patient-summary', query: { userId: 'admin' }, session: admin })).toBe('next');
    expect(await run(restricted, { path: '/api/patient-summary', query: { userId: 'alice01' }, session: { userId: 'alice01' } })).toBe('next');
  });
  it('allows pre-sign-in routes that carry their own proof', async () => {
    expect(await run(guard, { path: '/api/passkey/check-user', query: { userId: 'alice01' }, session: {} })).toBe('next');
    expect(await run(guard, { path: '/api/passkey/registration-complete', body: { userId: 'alice01' }, session: {} })).toBe(401);
  });
  it('limits deep-link guests to themselves, plus reads of the sharing patient on a few routes', async () => {
    const dl = { isDeepLink: true, deepLinkUserId: 'bob-dl-x' };
    expect(await run(guard, { query: { userId: 'bob-dl-x' }, session: dl })).toBe('next');
    expect(await run(guard, { path: '/api/user-settings', query: { userId: 'owner01' }, session: dl })).toBe('next');
    expect(await run(guard, { path: '/api/patient-summary', query: { userId: 'owner01' }, session: dl })).toBe(403);
    expect(await run(guard, { method: 'POST', path: '/api/user-settings', body: { userId: 'owner01' }, session: dl })).toBe(403);
    expect(await run(guard, { path: '/api/user-settings', query: { userId: 'someone-else' }, session: dl })).toBe(403);
  });
});

describe("the server's own loopback calls (the pipeline's indexing worker)", () => {
  const secret = 's'.repeat(43);
  const guard = createApiGuard({ internalSecret: secret });
  const internal = (over = {}) => ({ method: 'POST', path: '/api/update-knowledge-base', body: { userId: 'alice01' }, session: {},
    headers: { [INTERNAL_CALL_HEADER]: secret }, socket: { remoteAddress: '127.0.0.1' }, ...over });
  it('pass with the secret, from loopback', async () => {
    expect(await run(guard, internal())).toBe('next');
    expect(await run(guard, internal({ socket: { remoteAddress: '::1' } }))).toBe('next');
  });
  it('are refused without it, with a wrong one, or from anywhere else', async () => {
    expect(await run(guard, internal({ headers: {} }))).toBe(401);
    expect(await run(guard, internal({ headers: { [INTERNAL_CALL_HEADER]: 'x'.repeat(43) } }))).toBe(401);
    expect(await run(guard, internal({ socket: { remoteAddress: '203.0.113.9' } }))).toBe(401);
    expect(await run(createApiGuard({}), internal())).toBe(401); // no secret configured: nothing is internal
  });
  it('isInternalCall needs both', () => {
    expect(isInternalCall({ headers: { [INTERNAL_CALL_HEADER]: secret }, socket: { remoteAddress: '127.0.0.1' } }, secret)).toBe(true);
    expect(isInternalCall({ headers: { [INTERNAL_CALL_HEADER]: secret }, socket: { remoteAddress: '10.0.0.2' } }, secret)).toBe(false);
    expect(isInternalCall({ headers: {}, socket: { remoteAddress: '127.0.0.1' } }, null)).toBe(false);
  });
});

describe('provesAccount (the welcome page deletes while signed out)', () => {
  it('a session for the account, or the admin, proves it', () => {
    expect(provesAccount({ session: { userId: 'alice01' } }, 'alice01')).toBe(true);
    expect(provesAccount({ session: { userId: 'admin' } }, 'alice01')).toBe(true);
    expect(provesAccount({ session: { userId: 'mallory07' } }, 'alice01')).toBe(false);
  });
  it("so does this browser's SIGNED temporary-account cookie for it — not an unsigned one, not another account's", () => {
    expect(provesAccount({ session: {}, signedCookies: { [TEMP_USER_COOKIE]: 'alice01' } }, 'alice01')).toBe(true);
    expect(provesAccount({ session: {}, signedCookies: { [TEMP_USER_COOKIE]: 'bob02' } }, 'alice01')).toBe(false);
    expect(provesAccount({ session: {}, cookies: { [TEMP_USER_COOKIE]: 'alice01' } }, 'alice01')).toBe(false);
    expect(provesAccount({ session: {} }, 'alice01')).toBe(false);
  });
  it('the guard lets the delete through so the route can check the proof itself', async () => {
    const guard = createApiGuard({});
    expect(await run(guard, { method: 'POST', path: '/api/local/delete', body: { userId: 'alice01' }, session: {} })).toBe('next');
  });
});

describe('isLocalDevRequest', () => {
  const saved = process.env.PUBLIC_APP_URL;
  afterEach(() => { if (saved === undefined) delete process.env.PUBLIC_APP_URL; else process.env.PUBLIC_APP_URL = saved; });
  it('is never true behind an https deployment, whatever the Host headers say', () => {
    process.env.PUBLIC_APP_URL = 'https://maia.example.org';
    expect(isLocalDevRequest({ hostname: 'localhost', socket: { remoteAddress: '127.0.0.1' } })).toBe(false);
  });
  it('needs a loopback socket, not a spoofable hostname', () => {
    process.env.PUBLIC_APP_URL = 'http://localhost:5173';
    expect(isLocalDevRequest({ hostname: 'localhost', socket: { remoteAddress: '203.0.113.9' } })).toBe(false);
    expect(isLocalDevRequest({ socket: { remoteAddress: '::1' } })).toBe(true);
  });
});

// ── Integration: real auth routes ───────────────────────────────────────
class FakeCloudant {
  constructor() { this.docs = new Map(); }
  async getDocument(_db, id) { const d = this.docs.get(id); return d ? JSON.parse(JSON.stringify(d)) : null; }
  async saveDocument(_db, doc) { this.docs.set(doc._id, JSON.parse(JSON.stringify(doc))); return { ok: true }; }
  async findDocuments() { return { docs: [] }; }
}

let server, cloudant;
beforeEach(async () => {
  cloudant = new FakeCloudant();
  cloudant.docs.set('victim01', { _id: 'victim01', userId: 'victim01', type: 'user', temporaryAccount: true, displayName: 'victim01' });
  cloudant.docs.set('keyholder01', { _id: 'keyholder01', userId: 'keyholder01', type: 'user', credentialID: 'cred', displayName: 'keyholder01' });
  const app = express();
  app.use(cookieParser('test-secret'));
  app.use(express.json());
  app.use(session({ secret: 'test-secret', resave: false, saveUninitialized: false }));
  app.use('/api', createApiGuard({}));
  const passkeyService = {
    rpID: 'localhost',
    generateRegistrationOptions: async () => ({ challenge: 'challenge-1' }),
    resolveExpectedOrigin: () => 'http://localhost'
  };
  const doClient = { agent: { list: async () => [], get: async () => null } };
  setupAuthRoutes(app, passkeyService, cloudant, doClient, { logEvent: () => {} }, {});
  // A stand-in account endpoint behind the guard.
  app.get('/api/patient-summary', (req, res) => res.json({ ok: true, userId: req.query.userId }));
  // Stand-ins for a guest's own sign-in on the same browser (the invitation routes set it).
  app.post('/test/guest', (req, res) => { req.session.clinicianId = 'clin01'; res.json({ ok: true }); });
  app.get('/test/session', (req, res) => res.json({ userId: req.session?.userId || null, clinicianId: req.session?.clinicianId || null }));
  server = await serve(app);
});

// A new account needs a verified email (each start its own address).
let starts = 0;
const verifiedStart = () => {
  const email = `start${++starts}@example.org`;
  const { token, code } = issueCode(email);
  expect(checkCode(token, code).email).toBe(email);
  return { forceNew: true, email, emailVerifyToken: token };
};

const signedInAs = async () => {
  const agent = request.agent(server);
  const r = await agent.post('/api/temporary/start').send(verifiedStart());
  expect(r.body.authenticated).toBe(true);
  return { agent, userId: r.body.user.userId };
};

describe('account data needs a session for that account', () => {
  it('anonymous → 401; another signed-in user → 403; the owner → 200', async () => {
    expect((await request(server).get('/api/patient-summary?userId=victim01')).status).toBe(401);
    const { agent, userId } = await signedInAs();
    expect((await agent.get('/api/patient-summary?userId=victim01')).status).toBe(403);
    expect((await agent.get(`/api/patient-summary?userId=${userId}`)).status).toBe(200);
  });
});

describe('no session without proof of ownership', () => {
  it('account/recreate refuses an existing account and signs nobody in', async () => {
    const agent = request.agent(server);
    for (const id of ['victim01', 'keyholder01']) {
      const r = await agent.post('/api/account/recreate').send({ userId: id });
      expect(r.status).toBe(409);
      expect(r.body.error).toBe('ACCOUNT_EXISTS');
    }
    expect((await agent.get('/api/current-user')).body.authenticated).toBe(false);
    expect((await request(server).post('/api/account/recreate').send({ userId: 'admin' })).status).toBe(403);
  });

  it('account/recreate still restores a destroyed account', async () => {
    const r = await request(server).post('/api/account/recreate').send({ userId: 'ghost01' });
    expect(r.status).toBe(200);
    expect(r.body.recreated).toBe(true);
  });

  it('temporary/restore needs this browser\'s signed cookie (or a session)', async () => {
    const anon = await request(server).post('/api/temporary/restore').send({ userId: 'victim01' });
    expect(anon.status).toBe(401);
    expect(anon.body.error).toBe('SIGN_IN_REQUIRED');

    const { agent, userId } = await signedInAs();
    const own = await agent.post('/api/temporary/restore').send({ userId });
    expect(own.status).toBe(200);
    expect(own.body.authenticated).toBe(true);
  });

  it('after sign-out, this browser can reopen its account; another browser still cannot', async () => {
    const { agent, userId } = await signedInAs();
    expect((await agent.post('/api/sign-out')).status).toBe(200);
    // Session gone, signed cookie kept: the same browser comes back.
    const back = await agent.post('/api/temporary/restore').send({ userId });
    expect(back.status).toBe(200);
    expect(back.body.authenticated).toBe(true);
    // A different browser (no cookie) is refused.
    const other = await request(server).post('/api/temporary/restore').send({ userId });
    expect(other.status).toBe(401);
  });

  it('signing a patient out where a guest is signed in too (a phone joining as the physician) keeps the guest', async () => {
    const { agent, userId } = await signedInAs();
    await agent.post('/test/guest');
    expect((await agent.get('/test/session')).body).toEqual({ userId, clinicianId: 'clin01' });
    expect((await agent.post('/api/sign-out').send({ keepGuest: true })).status).toBe(200);
    expect((await agent.get('/test/session')).body).toEqual({ userId: null, clinicianId: 'clin01' });
    expect((await agent.get('/api/current-user')).body.authenticated).toBe(false);
    // Without keepGuest, signing out ends both, as before.
    const two = await signedInAs();
    await two.agent.post('/test/guest');
    await two.agent.post('/api/sign-out');
    expect((await two.agent.get('/test/session')).body).toEqual({ userId: null, clinicianId: null });
  });

  it('a forged, unsigned temporary-account cookie is not a credential', async () => {
    // Not forceNew: the cookie path runs, and the unsigned cookie is ignored.
    const { forceNew: _new, ...body } = verifiedStart();
    const r = await request(server).post('/api/temporary/start').set('Cookie', 'maia_temp_user=victim01').send(body);
    expect(r.body.authenticated).toBe(true);
    expect(r.body.user.userId).not.toBe('victim01');
  });

  it('adding a passkey to an existing account requires being signed in to it', async () => {
    const anon = await request(server).post('/api/passkey/register').send({ userId: 'victim01', displayName: 'x' });
    expect(anon.status).toBe(403);
    expect(anon.body.code).toBe('NOT_ACCOUNT_OWNER');

    const { agent, userId } = await signedInAs();
    const own = await agent.post('/api/passkey/register').send({ userId, displayName: userId });
    expect(own.status).toBe(200);
    expect(own.body.challenge).toBe('challenge-1');
  });
});
