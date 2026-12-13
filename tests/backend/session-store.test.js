/**
 * The Cloudant session store keeps one record per browser session: a patient's sessions on their computer and their phone side by side, and a clinician's (signed in with their passkey, no patient in that browser) the same way.
 */
import { describe, it, expect } from 'vitest';
import { CloudantSessionStore } from '../../lib/cloudant/session-store.js';

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
const fakeCloudant = () => {
  const docs = new Map();
  return {
    docs,
    async getDocument(_db, id) { if (!docs.has(id)) throw Object.assign(new Error('missing'), { statusCode: 404 }); return clone(docs.get(id)); },
    async saveDocument(_db, doc) { docs.set(doc._id, clone(doc)); return { ok: true }; },
    async deleteDocument(_db, id) { docs.delete(id); return { ok: true }; },
    async getAllDocuments() { return [...docs.values()].map(clone); }
  };
};
const call = (fn) => new Promise((resolve, reject) => fn((err, v) => (err ? reject(err) : resolve(v))));

describe('the session store', () => {
  it('keeps a clinician-only session per browser session, and gives it back', async () => {
    const cloudant = fakeCloudant();
    const store = new CloudantSessionStore({ cloudantClient: cloudant });
    await call((cb) => store.set('sidA', { clinicianId: 'clin1', cookie: {} }, cb));
    await call((cb) => store.set('sidB', { clinicianId: 'clin1', cookie: {} }, cb));
    expect(cloudant.docs.get('clinician_session_sidA')).toMatchObject({ userId: null, sessionType: 'clinician', sessionId: 'sidA' });
    // Two browsers of the same clinician don't sign each other out.
    expect((await call((cb) => store.get('sidA', cb))).clinicianId).toBe('clin1');
    expect((await call((cb) => store.get('sidB', cb))).clinicianId).toBe('clin1');
    await call((cb) => store.destroy('sidA', cb));
    expect(await call((cb) => store.get('sidA', cb))).toBeNull();
    expect((await call((cb) => store.get('sidB', cb))).clinicianId).toBe('clin1');
  });

  it('keeps a patient\'s session under their account, with a clinician in it too', async () => {
    const cloudant = fakeCloudant();
    const store = new CloudantSessionStore({ cloudantClient: cloudant });
    await call((cb) => store.set('sidP', { userId: 'pat01', clinicianId: 'clin1', cookie: {} }, cb));
    expect(cloudant.docs.get('pat01__sidP')).toMatchObject({ userId: 'pat01', sessionId: 'sidP' });
    // The mapping names the account, so deleting an account's sessions finds it too.
    expect(cloudant.docs.get('session_sidP')).toMatchObject({ primaryId: 'pat01__sidP', userId: 'pat01', type: 'session_mapping' });
    expect(await call((cb) => store.get('sidP', cb))).toMatchObject({ userId: 'pat01', clinicianId: 'clin1' });
  });

  it('lets a patient be signed in on their computer and their phone at once', async () => {
    const cloudant = fakeCloudant();
    const store = new CloudantSessionStore({ cloudantClient: cloudant });
    await call((cb) => store.set('sidMac', { userId: 'pat01', cookie: {} }, cb));
    await call((cb) => store.set('sidPhone', { userId: 'pat01', cookie: {} }, cb));
    expect((await call((cb) => store.get('sidMac', cb))).userId).toBe('pat01');
    expect((await call((cb) => store.get('sidPhone', cb))).userId).toBe('pat01');
    // Activity on one doesn't touch the other's record.
    const phoneBefore = cloudant.docs.get('pat01__sidPhone').lastActivity;
    await new Promise((r) => setTimeout(r, 5));
    await call((cb) => store.touch('sidMac', {}, cb));
    expect(cloudant.docs.get('pat01__sidPhone').lastActivity).toBe(phoneBefore);
    expect(cloudant.docs.get('pat01__sidMac').lastActivity > phoneBefore).toBe(true);
    // Signing out on one leaves the other signed in.
    await call((cb) => store.destroy('sidMac', cb));
    expect(await call((cb) => store.get('sidMac', cb))).toBeNull();
    expect((await call((cb) => store.get('sidPhone', cb))).userId).toBe('pat01');
  });

  it('still reads a session saved under the account before, and moves it to its own record', async () => {
    const cloudant = fakeCloudant();
    const store = new CloudantSessionStore({ cloudantClient: cloudant });
    const now = new Date().toISOString();
    cloudant.docs.set('pat01', { _id: 'pat01', sessionId: 'sidOld', isActive: true, userId: 'pat01', lastActivity: now, createdAt: now, expiresAt: now, storedData: { userId: 'pat01' } });
    cloudant.docs.set('session_sidOld', { _id: 'session_sidOld', userId: 'pat01', type: 'session_mapping' });
    expect((await call((cb) => store.get('sidOld', cb))).userId).toBe('pat01');
    await call((cb) => store.touch('sidOld', {}, cb));
    expect(cloudant.docs.get('pat01').sessionId).toBe('sidOld');
    // A new sign-in elsewhere doesn't end it.
    await call((cb) => store.set('sidNew', { userId: 'pat01', cookie: {} }, cb));
    expect((await call((cb) => store.get('sidOld', cb))).userId).toBe('pat01');
    // Its next save moves it, and removes the old record.
    await call((cb) => store.set('sidOld', { userId: 'pat01', cookie: {} }, cb));
    expect(cloudant.docs.has('pat01')).toBe(false);
    expect(cloudant.docs.get('pat01__sidOld')).toMatchObject({ sessionId: 'sidOld' });
    expect((await call((cb) => store.get('sidOld', cb))).userId).toBe('pat01');
    expect((await call((cb) => store.get('sidNew', cb))).userId).toBe('pat01');
  });

  it('never removes another browser\'s record when ending a session', async () => {
    const cloudant = fakeCloudant();
    const store = new CloudantSessionStore({ cloudantClient: cloudant });
    const now = new Date().toISOString();
    // An old mapping still points at the account's record, which another browser's session now holds.
    cloudant.docs.set('pat01', { _id: 'pat01', sessionId: 'sidOther', isActive: true, userId: 'pat01', lastActivity: now, createdAt: now, expiresAt: now });
    cloudant.docs.set('session_sidGone', { _id: 'session_sidGone', userId: 'pat01', type: 'session_mapping' });
    await call((cb) => store.destroy('sidGone', cb));
    expect(cloudant.docs.has('pat01')).toBe(true);
    expect(cloudant.docs.has('session_sidGone')).toBe(false);
  });

  it('still refuses a session with nobody in it', async () => {
    const store = new CloudantSessionStore({ cloudantClient: fakeCloudant() });
    await expect(call((cb) => store.set('sidX', { cookie: {} }, cb))).rejects.toThrow(/userId required/);
  });
});
