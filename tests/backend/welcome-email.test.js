/**
 * The start of a new MAIA (Documentation/Phone_First_Setup.md §6.12): the "Welcome to MAIA" email,
 * sent once to the verified email when a new MAIA saves its first passkey, and the cookie that
 * names the MAIA that last signed in on a browser, for the welcome page's "Sign in to <MAIA ID>".
 */
import { describe, it, expect, vi } from 'vitest';
import express from 'express';
import session from 'express-session';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { serve } from '../helpers/serve.js';
import setupAuthRoutes from '../../server/routes/auth.js';
import { sendWelcomeOnce, welcomeEmail, welcomeLink } from '../../server/welcome-email.js';

const quiet = { log: () => {}, warn: () => {} };

class FakeCloudant {
  constructor(docs = []) { this.docs = new Map(docs.map((d) => [d._id, JSON.parse(JSON.stringify(d))])); }
  async getDocument(_db, id) { const d = this.docs.get(id); return d ? JSON.parse(JSON.stringify(d)) : null; }
  async saveDocument(_db, doc) { this.docs.set(doc._id, JSON.parse(JSON.stringify({ ...doc, _rev: String(Date.now()) }))); return { ok: true }; }
  async getAllDocuments() { return [...this.docs.values()]; }
  async findDocuments() { return { docs: [] }; }
}

describe('the Welcome to MAIA email', () => {
  it('names the MAIA ID, says where its passkey works, and links to its sign-in; nothing from the records', () => {
    const m = welcomeEmail({ userId: 'robin42', appUrl: 'https://maia.example/' });
    expect(m.subject).toBe('Welcome to MAIA');
    expect(m.text).toContain('Your MAIA ID is robin42.');
    expect(m.text).toMatch(/any phone or computer that shares your passkey/);
    expect(m.text).toContain('https://maia.example/?signin=robin42');
    expect(m.text).toMatch(/MAIA Patient Folder/);
    expect(welcomeLink('https://maia.example', 'pat-07')).toBe('https://maia.example/?signin=pat-07');
  });

  it('goes once, only to a verified email', async () => {
    const cloudant = new FakeCloudant([
      { _id: 'robin42', userId: 'robin42', email: 'robin@example.com', emailVerified: true },
      { _id: 'pat07', userId: 'pat07', email: 'pat@example.com', emailVerified: false }
    ]);
    const sendEmail = vi.fn(async () => true);
    const args = { cloudant, sendEmail, appUrl: 'https://maia.example', log: quiet };
    expect(await sendWelcomeOnce({ ...args, userId: 'robin42' })).toBe('sent');
    expect(sendEmail).toHaveBeenCalledWith('robin@example.com', 'Welcome to MAIA', expect.stringContaining('robin42'));
    expect((await cloudant.getDocument('maia_users', 'robin42')).welcomeEmailSentAt).toBeTruthy();
    expect(await sendWelcomeOnce({ ...args, userId: 'robin42' })).toBe('skipped');
    expect(await sendWelcomeOnce({ ...args, userId: 'pat07' })).toBe('skipped');
    expect(await sendWelcomeOnce({ ...args, userId: 'nobody' })).toBe('skipped');
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });

  it('without an email service it is not sent, and stays to be sent', async () => {
    const cloudant = new FakeCloudant([{ _id: 'robin42', userId: 'robin42', email: 'robin@example.com', emailVerified: true }]);
    expect(await sendWelcomeOnce({ cloudant, sendEmail: async () => false, userId: 'robin42', appUrl: 'x', log: quiet })).toBe('not-sent');
    expect((await cloudant.getDocument('maia_users', 'robin42')).welcomeEmailSentAt).toBeUndefined();
  });
});

// A passkey service that accepts any registration or sign-in answering its challenge.
const fakePasskeys = {
  rpID: 'example.com',
  hostname: () => 'maia.example.com',
  resolveExpectedOrigin: () => 'https://maia.example.com',
  generateRegistrationOptions: async ({ userId }) => ({ challenge: `chal-${userId}`, rp: { id: 'example.com' }, user: { id: userId, name: userId } }),
  generateAuthenticationOptions: async () => ({ challenge: `chal-${Math.random().toString(36).slice(2)}`, rpId: 'example.com' }),
  verifyRegistration: async ({ response, expectedChallenge }) => ({
    verified: response?.ok === true && typeof expectedChallenge === 'string',
    credentialInfo: { credentialID: `cred-${response.id}`, credentialPublicKey: 'pk', counter: 0 }
  }),
  verifyAuthentication: async ({ response, expectedChallenge, userDoc }) => ({
    verified: response?.response?.signature === 'good' && typeof expectedChallenge === 'string',
    userDoc: { ...userDoc, counter: (userDoc.counter || 0) + 1 }
  })
};

const makeApp = async (docs) => {
  const cloudant = new FakeCloudant(docs);
  const sendEmail = vi.fn(async () => true);
  const app = express();
  app.use(express.json());
  app.use(cookieParser('t'));
  app.use(session({ secret: 't', resave: false, saveUninitialized: false }));
  const doClient = { agent: { get: async (id) => ({ uuid: id, name: id, deployment: { status: 'STATUS_RUNNING', url: 'https://agent.example' } }) } };
  setupAuthRoutes(app, fakePasskeys, cloudant, doClient, { logEvent: async () => {} }, { sendEmail });
  return { cloudant, sendEmail, server: await serve(app) };
};

const NEW = { _id: 'robin42', userId: 'robin42', displayName: 'robin42', email: 'robin@example.com', emailVerified: true, temporaryAccount: true, challenge: 'chal-robin42', assignedAgentId: 'agent-robin' };
const cookieNamed = (res, name) => (res.headers['set-cookie'] || []).find((c) => c.startsWith(`${name}=`)) || '';

describe('a new MAIA\'s first passkey', () => {

  it('sends the welcome once and names the MAIA in a year-long cookie', async () => {
    const { server, sendEmail, cloudant } = await makeApp([NEW]);
    const agent = request.agent(server);
    const r = await agent.post('/api/passkey/register-verify').send({ userId: 'robin42', response: { id: 'one', ok: true } });
    expect(r.body.success).toBe(true);
    const last = cookieNamed(r, 'maia_last_user');
    expect(last).toMatch(/robin42/);
    expect(last).toMatch(/HttpOnly/i);
    expect(last).toMatch(/Max-Age=31536000/);
    await vi.waitFor(() => expect(sendEmail).toHaveBeenCalledTimes(1));
    expect(sendEmail.mock.calls[0][0]).toBe('robin@example.com');
    await vi.waitFor(async () => expect((await cloudant.getDocument('maia_users', 'robin42')).welcomeEmailSentAt).toBeTruthy());

    // A replaced passkey later is not a new MAIA: no second email.
    const doc = await cloudant.getDocument('maia_users', 'robin42');
    await cloudant.saveDocument('maia_users', { ...doc, challenge: 'chal-again', welcomeEmailSentAt: undefined });
    await agent.post('/api/passkey/register-verify').send({ userId: 'robin42', response: { id: 'two', ok: true } });
    await new Promise((ok) => setTimeout(ok, 20));
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});

describe('the last-MAIA cookie on the welcome page', () => {

  it('welcome-status names it, signed out; deleting that MAIA clears it', async () => {
    const { server } = await makeApp([NEW]);
    const agent = request.agent(server);
    await agent.post('/api/passkey/register-verify').send({ userId: 'robin42', response: { id: 'one', ok: true } });
    await agent.post('/api/sign-out').send({});
    expect((await agent.get('/api/welcome-status')).body).toMatchObject({ lastUserId: 'robin42' });
    // Another MAIA's deletion leaves it; its own clears it.
    await agent.post('/api/auth/clear-temp-cookie').send({ userId: 'pat07' });
    expect((await agent.get('/api/welcome-status')).body.lastUserId).toBe('robin42');
    await agent.post('/api/auth/clear-temp-cookie').send({ userId: 'robin42' });
    expect((await agent.get('/api/welcome-status')).body.lastUserId).toBeUndefined();
  });

  it('a passkey sign-in sets it too; a cookie naming a deleted account is dropped', async () => {
    const PAT = { _id: 'pat07', userId: 'pat07', displayName: 'pat07', credentialID: 'cred-pat', credentialPublicKey: 'pk', counter: 1, assignedAgentId: 'agent-pat' };
    const { server, cloudant } = await makeApp([PAT]);
    const agent = request.agent(server);
    await agent.post('/api/passkey/authenticate').send({ userId: 'pat07' });
    const r = await agent.post('/api/passkey/authenticate-verify').send({ userId: 'pat07', response: { id: 'cred-pat', response: { signature: 'good' } } });
    expect(r.body.success).toBe(true);
    expect(cookieNamed(r, 'maia_last_user')).toMatch(/pat07/);
    await agent.post('/api/sign-out').send({});
    cloudant.docs.delete('pat07');
    const ws = await agent.get('/api/welcome-status');
    expect(ws.body.lastUserId).toBeUndefined();
    expect(cookieNamed(ws, 'maia_last_user')).toMatch(/Expires=Thu, 01 Jan 1970/);
  });
});
