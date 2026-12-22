/**
 * Me and my MAIA (Documentation/Phone_First_Setup.md §6.9): the patient's own conversation with their twin on the phone — saved as pending, then the records or a model's answer; topics; deletion; only the patient's session; Personal AS edition only.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { serve } from '../helpers/serve.js';
import { setupMyMaiaRoutes } from '../../server/routes/my-maia.js';
import {
  MAX_EXCHANGES, PENDING_STALE_MS, MY_MAIA_CONTEXT, JUST_ME_CONTEXT, myMaiaIdFor, addQuestion, settle, addTopic, removeEntry, removePage, historyOf, myMaiaView, busy
} from '../../server/gnap/my-maia.js';
import { newEncounter } from '../../server/gnap/encounters.js';
import { changeOf, MY_MAIA_EVENT } from '../../server/gnap/events.js';
import { EDITIONS, getEdition, setEditionForTests } from '../../server/edition.js';

const originalEdition = getEdition();
afterAll(() => setEditionForTests(originalEdition));

class FakeCloudant {
  constructor(docs = []) { this.docs = new Map(docs.map((d) => [d._id, JSON.parse(JSON.stringify(d))])); this.saves = []; }
  async getDocument(_db, id) {
    const d = this.docs.get(id);
    if (!d) { const e = new Error('not_found'); e.statusCode = 404; throw e; }
    return JSON.parse(JSON.stringify(d));
  }
  async saveDocument(db, doc) {
    this.saves.push({ db, doc: JSON.parse(JSON.stringify(doc)) });
    this.docs.set(doc._id, JSON.parse(JSON.stringify(doc)));
    return { ok: true };
  }
  async deleteDocument(_db, id) { this.docs.delete(id); return { ok: true }; }
}

const PATIENT = { _id: 'robin42', userId: 'robin42' };
const T0 = Date.parse('2026-12-15T10:00:00Z');

const makeApp = async ({ cloudant = new FakeCloudant([PATIENT]), patientAsk, answerTimeoutMs } = {}) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: req.get('x-test-user') || null }; next(); });
  const calls = [];
  const hooks = {
    patientAsk: patientAsk || (async (args) => {
      calls.push(args);
      return /allerg/i.test(args.text)
        ? { ok: true, records: [{ datatype: 'allergies', label: 'Allergies', count: 1, text: 'Penicillin [File 1 p.3]' }], unavailable: [], access: { action: 'read', datatypes: ['allergies'] } }
        : { ok: true, text: `About "${args.text}": see your record.`, model: 'test-model' };
    })
  };
  let clock = T0;
  const logged = [];
  setupMyMaiaRoutes(app, { cloudant, gnapHooks: hooks, auditLog: { logEvent: (e) => logged.push(e) }, now: () => (clock += 1000), ...(answerTimeoutMs ? { answerTimeoutMs } : {}) });
  return { server: await serve(app), cloudant, calls, logged };
};

describe('the conversation document', () => {
  const doc = () => ({ _id: myMaiaIdFor('robin42'), type: 'gnap_my_maia', userId: 'robin42', seq: 0, entries: [] });

  it('saves a question as pending, then the records or a model answer', () => {
    const d = doc();
    const a = addQuestion(d, 'Show me my allergies', T0);
    expect(a).toMatchObject({ id: 'x1', kind: 'ask', question: 'Show me my allergies', status: 'pending' });
    expect(busy(d, T0 + 1000)).toBe(true);
    settle(d, 'x1', { ok: true, records: [{ datatype: 'allergies' }], unavailable: [], access: { action: 'read' } }, T0 + 2000);
    expect(d.entries[0]).toMatchObject({ status: 'done', generated: false, records: [{ datatype: 'allergies' }] });
    expect(busy(d, T0 + 3000)).toBe(false);
    const b = addQuestion(d, 'Why do I take it?', T0 + 4000);
    settle(d, b.id, { ok: true, text: 'Because…', model: 'm1' }, T0 + 5000);
    expect(d.entries[1]).toMatchObject({ status: 'done', generated: true, answer: 'Because…', model: 'm1' });
    const c = addQuestion(d, 'And this?', T0 + 6000);
    settle(d, c.id, { ok: false, error: 'NO_AGENT' }, T0 + 7000);
    expect(d.entries[2]).toMatchObject({ status: 'error', error: 'NO_AGENT' });
    expect(d.entries[2].answer).toBeUndefined();
  });

  it('shows a pending exchange whose server stopped as not finished, and never shows what was read', () => {
    const d = doc();
    addQuestion(d, 'Q', T0);
    expect(myMaiaView(d, T0 + PENDING_STALE_MS + 1).entries[0]).toMatchObject({ status: 'error', error: 'STALLED' });
    expect(busy(d, T0 + PENDING_STALE_MS + 1)).toBe(false);
    settle(d, 'x1', { ok: true, records: [], unavailable: [], access: { action: 'read', datatypes: ['allergies'] } }, T0 + 1);
    expect(myMaiaView(d, T0 + 2).entries[0].access).toBeUndefined();
  });

  it('gives the private AI only the answers it wrote since the last topic', () => {
    const d = doc();
    settle(d, addQuestion(d, 'one', T0).id, { ok: true, text: 'first' }, T0);
    addTopic(d, T0 + 1);
    settle(d, addQuestion(d, 'two', T0 + 2).id, { ok: true, text: 'second' }, T0 + 3);
    settle(d, addQuestion(d, 'records', T0 + 4).id, { ok: true, records: [] }, T0 + 5);
    expect(historyOf(d)).toEqual([{ role: 'user', content: 'two' }, { role: 'assistant', content: 'second' }]);
  });

  it('draws a topic line only after something, never two in a row, and drops one left first', () => {
    const d = doc();
    expect(addTopic(d, T0)).toBe(false);
    addQuestion(d, 'one', T0);
    expect(addTopic(d, T0 + 1)).toMatchObject({ kind: 'topic' });
    expect(addTopic(d, T0 + 2)).toBe(false);
    addQuestion(d, 'two', T0 + 3);
    expect(removeEntry(d, 'x1')).toBe(true);
    expect(d.entries.map((e) => e.kind)).toEqual(['ask']);
    expect(removeEntry(d, 'nope')).toBe(false);
  });

  it('keeps a Just me page\'s exchanges apart: their own history, no topics, and deleted with the page', () => {
    const d = doc();
    settle(d, addQuestion(d, 'mine', T0).id, { ok: true, text: 'own answer' }, T0);
    const onPage = addQuestion(d, 'on the call', T0 + 1, { thread: 'page-justme-1', said: 's4' });
    expect(onPage).toMatchObject({ thread: 'page-justme-1', said: 's4' });
    settle(d, onPage.id, { ok: true, text: 'page answer' }, T0 + 2);
    // `said` only goes with a page.
    expect(addQuestion(d, 'no page', T0 + 3, { said: 's5' }).said).toBeUndefined();
    expect(historyOf(d, 'page-justme-1')).toEqual([{ role: 'user', content: 'on the call' }, { role: 'assistant', content: 'page answer' }]);
    expect(historyOf(d).map((t) => t.content)).toEqual(['mine', 'own answer']);
    // A topic is drawn on the patient's own page: the last thing there decides, not a Just me page's exchange.
    addTopic(d, T0 + 4);
    addQuestion(d, 'second on the call', T0 + 5, { thread: 'page-justme-1' });
    expect(addTopic(d, T0 + 6)).toBe(false);
    expect(historyOf(d, 'page-justme-1').map((t) => t.content)).toEqual(['on the call', 'page answer']);
    expect(removePage(d, 'page-justme-1')).toBe(2);
    expect(removePage(d, 'page-justme-1')).toBe(false);
    expect(d.entries.map((e) => e.question || e.kind)).toEqual(['mine', 'no page', 'topic']);
  });

  it(`keeps the latest ${MAX_EXCHANGES} exchanges`, () => {
    const d = doc();
    for (let i = 0; i < MAX_EXCHANGES + 3; i++) {
      settle(d, addQuestion(d, `q${i}`, T0 + i).id, { ok: true, text: 'a' }, T0 + i);
      if (i === 1) addTopic(d, T0 + i);
    }
    const asks = d.entries.filter((e) => e.kind === 'ask');
    expect(asks).toHaveLength(MAX_EXCHANGES);
    expect(asks[0].question).toBe('q3');
    expect(d.entries[0].kind).toBe('ask');
  });

  it('tells only the patient\'s phones when it changes', () => {
    expect(changeOf('maia_gnap', doc())).toEqual({ userId: 'robin42', id: MY_MAIA_EVENT, subject: null });
  });
});

describe.each(EDITIONS)('the My MAIA routes, edition "%s"', (edition) => {
  beforeEach(() => setEditionForTests(edition));

  it(edition === 'personal-as' ? 'asks the twin, keeps the exchange, and lists it' : 'are not there', async () => {
    const { server, cloudant, calls } = await makeApp();
    const res = await request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: 'Show me my allergies' });
    if (edition !== 'personal-as') {
      expect(res.status).toBe(404);
      expect((await request(server).get('/api/user-groups/my-maia').set('x-test-user', 'robin42')).status).toBe(404);
      return;
    }
    expect(res.status).toBe(200);
    expect(res.body.entry).toMatchObject({ question: 'Show me my allergies', status: 'done', generated: false });
    // Saved as pending before the answer was asked for, so other devices see it.
    const saved = cloudant.saves.filter((s) => s.db === 'maia_gnap').map((s) => s.doc.entries.at(-1).status);
    expect(saved).toEqual(['pending', 'done']);
    expect(calls[0]).toMatchObject({ text: 'Show me my allergies', history: [], context: MY_MAIA_CONTEXT });
    expect(calls[0].userDoc.userId).toBe('robin42');

    await request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: 'Why that one?' });
    const third = await request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: 'And then?' });
    expect(third.body.entry).toMatchObject({ generated: true, model: 'test-model' });
    // The model's earlier answer is its history; the records read are not.
    expect(calls[2].history).toEqual([{ role: 'user', content: 'Why that one?' }, { role: 'assistant', content: 'About "Why that one?": see your record.' }]);

    const list = await request(server).get('/api/user-groups/my-maia').set('x-test-user', 'robin42');
    expect(list.body.success).toBe(true);
    expect(list.body.busy).toBe(false);
    expect(list.body.entries.map((e) => e.question)).toEqual(['Show me my allergies', 'Why that one?', 'And then?']);
    expect(list.body.entries[0].access).toBeUndefined();
  });

  if (edition !== 'personal-as') return;

  it('starts a topic, deletes one exchange, then all of it', async () => {
    const { server, cloudant, logged } = await makeApp();
    const as = (r) => r.set('x-test-user', 'robin42');
    await as(request(server).post('/api/user-groups/my-maia/ask')).send({ text: 'one' });
    const topic = await as(request(server).post('/api/user-groups/my-maia/topic')).send({});
    expect(topic.body.entries.map((e) => e.kind)).toEqual(['ask', 'topic']);
    await as(request(server).post('/api/user-groups/my-maia/ask')).send({ text: 'two' });
    const after = await as(request(server).delete('/api/user-groups/my-maia/x1'));
    // The topic line had nothing before it any more, so it went too.
    expect(after.body.entries.map((e) => e.question || e.kind)).toEqual(['two']);
    expect((await as(request(server).delete('/api/user-groups/my-maia/x1'))).status).toBe(404);
    const cleared = await as(request(server).delete('/api/user-groups/my-maia'));
    expect(cleared.body.entries).toEqual([]);
    expect(cloudant.docs.has(myMaiaIdFor('robin42'))).toBe(false);
    expect(logged.map((e) => e.type)).toEqual(['gnap_my_maia_deleted', 'gnap_my_maia_deleted']);
    expect(JSON.stringify(logged)).not.toContain('two');
  });

  it('keeps a failed answer under its question, and says why', async () => {
    const { server } = await makeApp({ patientAsk: async () => ({ ok: false, error: 'NO_AGENT' }) });
    const res = await request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: 'Why?' });
    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({ success: false, error: 'NO_AGENT', entry: { status: 'error', error: 'NO_AGENT' } });
    // Kept, so the patient's other devices show it too.
    const list = await request(server).get('/api/user-groups/my-maia').set('x-test-user', 'robin42');
    expect(list.body).toMatchObject({ busy: false, entries: [{ question: 'Why?', status: 'error', error: 'NO_AGENT' }] });
  });

  it('says so when the twin takes too long, and frees the conversation', async () => {
    const { server } = await makeApp({ patientAsk: () => new Promise(() => {}), answerTimeoutMs: 50 });
    const res = await request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: 'Why?' });
    expect(res.status).toBe(503);
    expect(res.body.entry).toMatchObject({ status: 'error', error: 'TIMEOUT' });
    expect((await request(server).get('/api/user-groups/my-maia').set('x-test-user', 'robin42')).body.busy).toBe(false);
  });

  it('answers one question at a time', async () => {
    let release;
    const gate = new Promise((r) => { release = r; });
    const { server } = await makeApp({ patientAsk: async () => { await gate; return { ok: true, text: 'done' }; } });
    const first = request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: 'one' }).then((r) => r);
    await new Promise((r) => setTimeout(r, 50));
    const second = await request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: 'two' });
    expect(second.status).toBe(409);
    expect(second.body.error).toBe('BUSY');
    release();
    expect((await first).status).toBe(200);
  });

  it('asks on a Just me page, only one of the patient\'s with no guest, and keeps it when their own page is cleared', async () => {
    const solo = newEncounter({ userId: 'robin42', thread: 'page-justme-1', solo: true, now: T0 });
    const withGuest = newEncounter({ userId: 'robin42', thread: 'page-guest-01', subject: 'subj', physicianName: 'Dr. Lee Park', now: T0 });
    const { server, cloudant, calls } = await makeApp({ cloudant: new FakeCloudant([PATIENT, solo, withGuest]) });
    const as = (r) => r.set('x-test-user', 'robin42');
    await as(request(server).post('/api/user-groups/my-maia/ask')).send({ text: 'mine' });
    const asked = await as(request(server).post('/api/user-groups/my-maia/ask')).send({ text: 'What was my last A1c?', thread: 'page-justme-1', said: 's3' });
    expect(asked.status).toBe(200);
    expect(asked.body.entry).toMatchObject({ thread: 'page-justme-1', said: 's3', status: 'done', generated: true });
    expect(calls[1].context).toBe(JUST_ME_CONTEXT);
    expect(calls[1].history).toEqual([]);
    expect((await as(request(server).post('/api/user-groups/my-maia/ask')).send({ text: 'x', thread: 'page-guest-01' })).status).toBe(404);
    expect((await as(request(server).post('/api/user-groups/my-maia/ask')).send({ text: 'x', thread: 'page-nobody-1' })).status).toBe(404);
    expect((await as(request(server).post('/api/user-groups/my-maia/ask')).send({ text: 'x', thread: 'bad thread!' })).status).toBe(400);
    const cleared = await as(request(server).delete('/api/user-groups/my-maia'));
    expect(cleared.body.entries.map((e) => [e.question, e.thread])).toEqual([['What was my last A1c?', 'page-justme-1']]);
    expect(cloudant.docs.has(myMaiaIdFor('robin42'))).toBe(true);
  });

  it('refuses another account, no session, and empty or long words', async () => {
    const { server } = await makeApp();
    expect((await request(server).get('/api/user-groups/my-maia')).status).toBe(401);
    expect((await request(server).get('/api/user-groups/my-maia?userId=other').set('x-test-user', 'robin42')).status).toBe(401);
    expect((await request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: '  ' })).status).toBe(400);
    expect((await request(server).post('/api/user-groups/my-maia/ask').set('x-test-user', 'robin42').send({ text: 'x'.repeat(1001) })).status).toBe(400);
  });
});
