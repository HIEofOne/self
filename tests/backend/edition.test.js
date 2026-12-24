/**
 * The feature registry (server/edition.js; group_requests.md §4). There is
 * one MAIA (the full edition and MAIA_EDITION are gone): core features are
 * on, the rest unlockable, and the server gates them (I-26).
 */
import { describe, it, expect, beforeEach } from 'vitest';
import express from 'express';
import request from 'supertest';
import { serve } from '../helpers/serve.js';
import { FEATURES, FEATURE_MODES, featureMode, isFeatureEnabled, mayCreatePrimaryAgent } from '../../server/edition.js';
import setupEditionRoutes from '../../server/routes/edition.js';
import setupChatRoutes from '../../server/routes/chat.js';
import { ensureUserAgent } from '../../server/routes/auth.js';

// group_requests.md §4.2
const CORE = ['account', 'groups-core', 'policies', 'requests', 'summary', 'advisor', 'notifications',
  'gnap', 'documents-in', 'requests-out', 'saved-chats', 'deep-links'];
const UNLOCKABLE = ['records-index', 'lists-full', 'second-ai', 'public-ai',
  'peer-messaging', 'vouch', 'diary', 'references', 'privacy-filter-editor', 'mobile-preview', 'encounter-listening'];

describe('feature registry', () => {
  it('covers exactly the features of group_requests.md §4.2', () => {
    expect(Object.keys(FEATURES).sort()).toEqual([...CORE, ...UNLOCKABLE, 'legacy-requests'].sort());
  });

  it('gives every feature user-facing text and a valid mode', () => {
    for (const [key, f] of Object.entries(FEATURES)) {
      expect(f.name, key).toBeTruthy();
      expect(f.description.length, key).toBeGreaterThan(20);
      expect(FEATURE_MODES, key).toContain(f.mode);
    }
  });

  it('core on, the rest unlockable, the retired request path off', () => {
    for (const key of CORE) expect(featureMode(key), key).toBe('on');
    for (const key of UNLOCKABLE) expect(featureMode(key), key).toBe('unlockable');
    expect(featureMode('legacy-requests')).toBe('off');
  });

  it('an unknown feature is off', () => {
    expect(isFeatureEnabled('no-such-feature', null)).toBe(false);
  });

  it('unlocking needs a stored enabledAt, and never turns on a feature that is off', () => {
    const unlocked = { features: { vouch: { enabledAt: '2026-09-24T00:00:00Z' }, 'legacy-requests': { enabledAt: '2026-09-24T00:00:00Z' } } };
    expect(isFeatureEnabled('vouch', null)).toBe(false);
    expect(isFeatureEnabled('vouch', { features: { vouch: {} } })).toBe(false);
    expect(isFeatureEnabled('vouch', unlocked)).toBe(true);
    expect(isFeatureEnabled('legacy-requests', unlocked)).toBe(false);
  });
});

class FakeCloudant {
  constructor(docs = {}) { this.docs = new Map(Object.entries(docs)); }
  async getDocument(_db, id) { const d = this.docs.get(id); return d ? JSON.parse(JSON.stringify(d)) : null; }
  async saveDocument(_db, doc) { this.docs.set(doc._id, JSON.parse(JSON.stringify(doc))); return { ok: true }; }
  async findDocuments() { return { docs: [] }; }
}

const UNLOCKED_AT = '2026-09-24T12:00:00Z';
const makeCloudant = () => new FakeCloudant({
  alice01: { _id: 'alice01', userId: 'alice01', features: { 'records-index': { enabledAt: UNLOCKED_AT, via: 'settings' } } },
  bob02: { _id: 'bob02', userId: 'bob02' }
});

// A signed-in user is simulated with the x-test-user header.
const withSession = (app) => app.use((req, _res, next) => {
  const user = req.get('x-test-user');
  req.session = user ? { userId: user } : {};
  next();
});
const makeApp = (cloudant, auditLog = null) => {
  const app = express();
  app.use(express.json());
  withSession(app);
  setupEditionRoutes(app, cloudant, auditLog);
  return app;
};

describe('the feature routes', () => {
  let cloudant;
  beforeEach(() => {
    cloudant = makeCloudant();
  });

  it('GET /api/edition answers before sign-in and describes every feature', async () => {
    const res = await request(await serve(makeApp(cloudant))).get('/api/edition');
    expect(res.status).toBe(200);
    expect(res.body).not.toHaveProperty('edition');
    expect(Object.keys(res.body.features).sort()).toEqual(Object.keys(FEATURES).sort());
    expect(res.body.features.account).toMatchObject({ available: true, defaultOn: true, enabled: true });
    expect(res.body.features['records-index']).toMatchObject({
      name: FEATURES['records-index'].name,
      available: true,
      defaultOn: false,
      unlockable: true,
      enabled: false
    });
    expect(res.body.features.gnap.enabled).toBe(true);
    expect(res.body.features['legacy-requests'].enabled).toBe(false);
  });

  it("GET /api/edition reflects the signed-in user's own unlocks", async () => {
    const server = await serve(makeApp(cloudant));
    const alice = await request(server).get('/api/edition').set('x-test-user', 'alice01');
    expect(alice.body.features['records-index'].enabled).toBe(true);
    expect(alice.body.features['second-ai'].enabled).toBe(false);
    const bob = await request(server).get('/api/edition').set('x-test-user', 'bob02');
    expect(bob.body.features['records-index'].enabled).toBe(false);
  });

  it('POST /api/user-features turns an unlockable feature on and off, and logs it', async () => {
    const events = [];
    const server = await serve(makeApp(cloudant, { logEvent: (e) => events.push(e) }));
    const turnOn = await request(server).post('/api/user-features').set('x-test-user', 'bob02')
      .send({ feature: 'diary', on: true });
    expect(turnOn.status).toBe(200);
    expect(turnOn.body.features.diary.enabled).toBe(true);
    expect(cloudant.docs.get('bob02').features.diary).toMatchObject({ via: 'settings' });
    const turnOff = await request(server).post('/api/user-features').set('x-test-user', 'bob02')
      .send({ feature: 'diary', on: false, via: 'advisor' });
    expect(turnOff.body.features.diary.enabled).toBe(false);
    expect(cloudant.docs.get('bob02').features.diary).toMatchObject({ enabledAt: null, via: 'advisor' });
    expect(events.map((e) => e.type)).toEqual(['feature_turned_on', 'feature_turned_off']);
  });

  it('POST /api/user-features refuses core, off and unknown features, and anonymous callers', async () => {
    const server = await serve(makeApp(cloudant));
    const as = (body) => request(server).post('/api/user-features').set('x-test-user', 'bob02').send(body);
    expect((await as({ feature: 'account', on: true })).body.error).toBe('NOT_UNLOCKABLE');
    expect((await as({ feature: 'legacy-requests', on: true })).body.error).toBe('NOT_UNLOCKABLE');
    expect((await as({ feature: 'no-such-feature', on: true })).status).toBe(400);
    expect((await as({ feature: 'diary', on: 'yes' })).body.error).toBe('INVALID_REQUEST');
    expect((await request(server).post('/api/user-features').send({ feature: 'diary', on: true })).status).toBe(401);
  });
});

describe('creating the private AI agent', () => {
  // A DO client that records every call and fails it, so no test can
  // create a real resource.
  const recordingDoClient = (calls) => new Proxy({}, {
    get: (_t, prop) => {
      if (prop === 'agent') {
        return new Proxy({}, { get: (_a, method) => async () => { calls.push(`agent.${String(method)}`); throw new Error('DO_CALLED'); } });
      }
      return async () => { calls.push(String(prop)); throw new Error('DO_CALLED'); };
    }
  });
  const attempt = async (userDoc) => {
    const calls = [];
    try { await ensureUserAgent(recordingDoClient(calls), makeCloudant(), userDoc); } catch { /* DO_CALLED */ }
    return calls;
  };

  it('mayCreatePrimaryAgent waits for a verified email', () => {
    expect(mayCreatePrimaryAgent({})).toBe(false);
    expect(mayCreatePrimaryAgent({ emailVerified: true })).toBe(true);
  });

  it('an unverified account creates nothing and calls DO not at all', async () => {
    expect(await attempt({ _id: 'carol03', userId: 'carol03' })).toEqual([]);
  });

  it('once the email is verified, creation goes ahead', async () => {
    expect((await attempt({ _id: 'dave04', userId: 'dave04', emailVerified: true })).length).toBeGreaterThan(0);
  });
});

describe('GET /api/chat/providers', () => {
  const running = { deployment: { status: 'STATUS_RUNNING', url: 'https://agent.example' } };
  const doClient = { agent: { get: async () => running } };
  const chatClient = {
    getAvailableProviders: () => ['digitalocean', 'anthropic', 'gemini'],
    getProviderModels: () => ({}),
    isProviderAvailable: () => true
  };
  const userWith = (features = {}) => ({
    _id: 'frank06', userId: 'frank06', features,
    assignedAgentId: 'agent-default', agentEndpoint: 'https://agent.example/api/v1',
    agentProfiles: { gpt: { agentId: 'agent-gpt', endpoint: 'https://gpt.example/api/v1', modelName: 'qwen3.8-max' } }
  });
  const providersFor = async (doc) => {
    const app = express();
    withSession(app);
    setupChatRoutes(app, chatClient, new FakeCloudant({ frank06: doc }), doClient);
    return (await request(await serve(app)).get('/api/chat/providers').set('x-test-user', 'frank06')).body;
  };

  it('hides public AIs and the secondary unless the account has them on', async () => {
    const body = await providersFor(userWith());
    expect(body.providers).toEqual(['digitalocean']);
    expect(body.privateAiProfiles.map((p) => p.key)).toEqual(['default']);
  });

  it('shows them once the account turned them on', async () => {
    const body = await providersFor(userWith({ 'public-ai': { enabledAt: UNLOCKED_AT }, 'second-ai': { enabledAt: UNLOCKED_AT } }));
    expect(body.providers).toEqual(['digitalocean', 'anthropic', 'gemini']);
    expect(body.privateAiProfiles.map((p) => p.key)).toEqual(['default', 'gpt']);
  });

  // The public AIs of server/public-ais.js: listed below the private AI,
  // locked until the patient turns Public AIs on.
  const PUBLIC = [{ id: 'openai-gpt-5.4-pro', label: 'GPT-5.4 Pro', reasoning: true, images: true }, { id: 'anthropic-claude-fable-5.1', label: 'Claude Fable 5.1', reasoning: false, images: true }];
  const withPublic = {
    ...chatClient,
    getAvailableProviders: () => ['digitalocean', 'anthropic', 'gemini', ...PUBLIC.map((m) => m.id)],
    getPublicModels: () => PUBLIC.map((m) => ({ ...m }))
  };
  const providersWithPublic = async (doc, { guest = false } = {}) => {
    const app = express();
    withSession(app);
    if (guest) app.use((req, _res, next) => { req.session.isDeepLink = true; next(); });
    setupChatRoutes(app, withPublic, new FakeCloudant({ frank06: doc }), doClient);
    const r = request(await serve(app)).get('/api/chat/providers');
    return (await (guest ? r : r.set('x-test-user', 'frank06'))).body;
  };

  it('lists the public AIs below the private AI, locked until Public AIs are on', async () => {
    const off = await providersWithPublic(userWith());
    const on = await providersWithPublic(userWith({ 'public-ai': { enabledAt: UNLOCKED_AT } }));
    expect(off.providers).toEqual(['digitalocean', 'openai-gpt-5.4-pro', 'anthropic-claude-fable-5.1']);
    expect(off.publicAis.map((m) => m.label)).toEqual(['GPT-5.4 Pro', 'Claude Fable 5.1']);
    expect(off.publicAiOn).toBe(false);
    expect(on.providers).toEqual(off.providers);
    expect(on.publicAiOn).toBe(true);
  });

  it('a clinician\'s guest session never sees locked public AIs', async () => {
    const body = await providersWithPublic(userWith(), { guest: true });
    expect(body.providers).not.toContain('openai-gpt-5.4-pro');
    expect(body.publicAis).toEqual([]);
  });
});
