/**
 * The Cloudant session store keeps a patient's session under their account, and a clinician's (signed in with their passkey, no patient in that browser) per browser session.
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
    expect(cloudant.docs.get('pat01')).toMatchObject({ userId: 'pat01', sessionId: 'sidP' });
    expect(await call((cb) => store.get('sidP', cb))).toMatchObject({ userId: 'pat01', clinicianId: 'clin1' });
  });

  it('still refuses a session with nobody in it', async () => {
    const store = new CloudantSessionStore({ cloudantClient: fakeCloudant() });
    await expect(call((cb) => store.set('sidX', { cookie: {} }, cb))).rejects.toThrow(/userId required/);
  });
});
