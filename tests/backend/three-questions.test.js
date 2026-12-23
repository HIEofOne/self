/**
 * Three questions to ask (Documentation/Phone_First_Setup.md §6.11): the conversation as the patient's private AI is told it, the route under both editions, one ask at a time, and nothing saved; for a guest, what their phone shows, the rule that lets them ask, and the answers kept for their record (their route is tested in gnap-invitations.test.js).
 */
import { describe, it, expect, afterAll, onTestFinished } from 'vitest';
import express from 'express';
import request from 'supertest';
import { serve } from '../helpers/serve.js';
import { setupMyMaiaRoutes } from '../../server/routes/my-maia.js';
import setupGnapRoutes from '../../server/routes/gnap.js';
import {
  THREE_QUESTIONS, MAX_LINE, MAX_KEPT, conversationLines, linesText, questionsContext, readConversation, createQuestionsGate,
  guestLines, keepGuestQuestions, guestQuestions, removeGuestQuestions, questionsIdFor, markQuestionsShown
} from '../../server/gnap/questions.js';
import { askAnythingForm } from '../../server/gnap/grants.js';
import { normalizeCard } from '../../server/routes/policies.js';
import { newEncounter } from '../../server/gnap/encounters.js';
import { myMaiaIdFor } from '../../server/gnap/my-maia.js';
import { visitIdFor } from '../../server/gnap/visit.js';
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
  async getAllDocuments() { return [...this.docs.values()].map((d) => JSON.parse(JSON.stringify(d))); }
  async saveDocument(db, doc) {
    this.saves.push({ db, doc: JSON.parse(JSON.stringify(doc)) });
    this.docs.set(doc._id, JSON.parse(JSON.stringify(doc)));
    return { ok: true };
  }
  async deleteDocument(_db, id) { this.docs.delete(id); return { ok: true }; }
}

const PATIENT = { _id: 'robin42', userId: 'robin42' };
const T0 = Date.parse('2026-12-22T10:00:00Z');
const at = (min) => new Date(T0 + min * 60000).toISOString();

const row = (over = {}) => ({
  _id: 'asreq_gnap_g1', type: 'as_request', userId: 'robin42', route: 'gnap-direct', thread: 't1', receivedAt: at(1),
  requester: { name: 'Dr. Lee Park', invited: true }, status: 'accepted', ...over
});
const encounter = (over = {}) => ({
  ...newEncounter({ userId: 'robin42', thread: 't1', physicianName: 'Dr. Lee Park', now: T0 }),
  statements: [
    { id: 's1', at: at(2), speaker: 'physician', text: 'How have you been sleeping?' },
    { id: 's2', at: at(3), speaker: 'patient', text: 'Not well since the new medicine.' },
    { id: 's3', at: at(4), speaker: 'other', name: 'Sam Doe', text: 'She wakes up twice a night.' },
    { id: 's4', at: at(5), speaker: null, text: 'Is that normal?' },
    { id: 's5', at: at(6), speaker: 'physician', text: 'stop listening', command: 'stop-listening' }
  ],
  ...over
});

describe('the conversation as the private AI is told it', () => {
  it('has what was asked, written, shared, asked privately and said, in time order, and nothing from other conversations', () => {
    const rows = [
      row({ question: 'What was her last A1c?', replies: [{ at: at(7), text: 'I can bring my log.' }, { at: at(8), kind: 'twin', question: 'My A1c?', answer: '6.1% (p. 4)' }],
        twinAsks: [{ at: at(9), question: 'Is my sleep medicine safe?', answer: 'Ask about the dose (p. 7).' }, { at: at(8), question: 'My A1c?', answer: '6.1% (p. 4)', sharedAt: at(8) }] }),
      row({ _id: 'asreq_gnap_g2', receivedAt: at(10), question: null, resource: 'notification-only', payload: 'Please fast before the lab.' }),
      // Another conversation, with one of the patient's words filed under this one.
      row({ _id: 'asreq_gnap_g3', thread: 't2', question: 'Any allergies?', replies: [{ at: at(11), text: 'Filed here.', thread: 't1' }, { at: at(12), text: 'Not here.' }] })
    ];
    const mine = [{ id: 'x1', kind: 'ask', thread: 't1', at: at(13), question: 'What should I ask?', status: 'done', answer: 'Ask about sleep.' }, { id: 'x2', kind: 'ask', at: at(14), question: 'My own page' }];
    const lines = conversationLines({ convId: 't1', rows, enc: encounter(), mine });
    expect(lines.map((l) => l.text)).toEqual([
      'Dr. Lee Park asked MAIA: "What was her last A1c?"',
      'Dr. Lee Park said: "How have you been sleeping?"',
      'The patient said: "Not well since the new medicine."',
      'Sam Doe said: "She wakes up twice a night."',
      'Someone not yet named said: "Is that normal?"',
      'The patient wrote: "I can bring my log."',
      'The patient shared what MAIA answered them to "My A1c?": 6.1% (p. 4)',
      'The patient asked MAIA privately: "Is my sleep medicine safe?". MAIA answered with this, written by AI: Ask about the dose (p. 7).',
      'Dr. Lee Park wrote: "Please fast before the lab."',
      'The patient wrote: "Filed here."',
      'The patient asked MAIA: "What should I ask?". MAIA answered with this, written by AI: Ask about sleep.'
    ]);
    expect(lines.map((l) => l.text).join(' ')).not.toMatch(/stop listening|Any allergies|Not here|My own page/);
  });

  it('says what a records request asked for, and that it waits or was declined', () => {
    const lines = conversationLines({ convId: 't1', rows: [
      row({ datatypes: ['lab-results'], status: 'pending' }),
      row({ _id: 'asreq_gnap_g2', receivedAt: at(2), datatypes: ['medications'], status: 'declined', decidedAt: at(3) })
    ] });
    expect(lines.map((l) => l.text)).toEqual([
      'Dr. Lee Park asked MAIA for their lab-results',
      "(Dr. Lee Park's request waits for the patient.)",
      'Dr. Lee Park asked MAIA for their medications',
      "(The patient declined Dr. Lee Park's request.)"
    ]);
  });

  it('shortens long lines, keeps the latest lines within the limit, and dates each one', () => {
    const long = conversationLines({ convId: 't1', rows: [], enc: encounter({ statements: [{ id: 's1', at: at(1), speaker: 'patient', text: 'x'.repeat(2000) }] }) });
    expect(long[0].text.length).toBeLessThan(MAX_LINE + 40);
    const lines = Array.from({ length: 50 }, (_, i) => ({ at: at(i), text: `line ${i} ${'y'.repeat(80)}` }));
    const text = linesText(lines, { max: 1000 });
    expect(text.length).toBeLessThanOrEqual(1000 + 40);
    expect(text).toMatch(/^\[… earlier lines left out\]/);
    expect(text).toContain('line 49');
    expect(text).not.toContain('line 0 ');
    expect(text).toContain('[2026-12-22 10:49 UTC] line 49');
  });

  it('tells the private AI where it is asked, how to answer, and the conversation', () => {
    const lines = conversationLines({ convId: 't1', rows: [], enc: encounter() });
    const ctx = questionsContext({ lines, who: 'Dr. Lee Park', visitOn: true });
    expect(ctx).toContain('the conversation with Dr. Lee Park, a visit going on now');
    expect(ctx).toMatch(/exactly three numbered questions/);
    expect(ctx).toMatch(/not added to the conversation/);
    expect(ctx).toMatch(/sharing rules, requests and MAIA settings out/);
    expect(ctx).toContain('THE CONVERSATION SO FAR:');
    expect(ctx).toContain('Sam Doe said: "She wakes up twice a night."');
    expect(questionsContext({ lines: [], solo: true })).toMatch(/someone who is not on MAIA[\s\S]*Nothing has been said or asked in this conversation yet\./);
    expect(THREE_QUESTIONS).toBe('What are the 3 most important questions to ask?');
  });

  it('finds a conversation by its requests, its words filed elsewhere, what was said, or a Just me page', async () => {
    const c = new FakeCloudant([PATIENT, row(), row({ _id: 'asreq_gnap_g9', thread: 't9', replies: [{ at: at(2), text: 'Filed.', thread: 't8' }] }),
      encounter({ _id: newEncounter({ userId: 'robin42', thread: 't7', now: T0 })._id, thread: 't7', physicianName: '', solo: true }),
      { _id: myMaiaIdFor('robin42'), type: 'gnap_my_maia', userId: 'robin42', seq: 1, entries: [{ id: 'x1', kind: 'ask', thread: 't6', at: at(1), question: 'Hm?' }] },
      row({ _id: 'asreq_gnap_x', userId: 'someone-else', thread: 't5' })]);
    expect((await readConversation(c, 'robin42', 't1')).found).toBe(true);
    expect((await readConversation(c, 'robin42', 't1')).who).toBe('Dr. Lee Park');
    expect((await readConversation(c, 'robin42', 't8')).found).toBe(true);
    const solo = await readConversation(c, 'robin42', 't7');
    expect([solo.found, solo.solo]).toEqual([true, true]);
    expect((await readConversation(c, 'robin42', 't6')).found).toBe(true);
    expect((await readConversation(c, 'robin42', 't5')).found).toBe(false);
    expect((await readConversation(c, 'robin42', 'nothing')).found).toBe(false);
  });

  it('lets one ask run at a time per patient, and a limited number an hour', () => {
    let clock = T0;
    const gate = createQuestionsGate({ now: () => clock, perHour: 3 });
    const a = gate('robin42');
    expect(gate('robin42')).toEqual({ refused: 'BUSY' });
    expect(gate('pat7').release).toBeTypeOf('function');
    a.release();
    gate('robin42').release();
    gate('robin42').release();
    expect(gate('robin42')).toEqual({ refused: 'TOO_MANY' });
    clock += 60 * 60 * 1000 + 1;
    expect(gate('robin42').release).toBeTypeOf('function');
  });
});

describe('a guest\'s three questions', () => {
  const INVITEE = 'Ab3dEf6hIj9kLm2nOp5qRs';
  const rule = (over = {}, elements = {}) => ({
    id: 'pol_1', ...normalizeCard({
      outcome: 'allow', enabled: true, provenance: 'user',
      elements: { party: { type: 'requester', invitee: INVITEE, alias: 'Dr. Lee Park' }, action: 'ask', purpose: 'any', scope: 'everything', filtered: false, signature: 'verified-by-me', payment: 'none', ...elements }
    }),
    confirmedAt: at(0),
    ...over
  });

  it('is told only what their phone shows: their requests, what the patient sent them, and what named voices said', () => {
    const rows = [row({ question: 'Any change in her thyroid?', twinAsks: [{ at: at(2), question: 'A private question?', answer: 'Private.' }], replies: [{ at: at(3), text: 'It has been fine.' }] })];
    const enc = encounter({
      statements: [
        { id: 's1', at: at(4), speaker: 'patient', text: 'Mornings are worse.' },
        { id: 's2', at: at(5), speaker: null, voice: 'B', session: 'x', text: 'Not named yet.' }
      ]
    });
    expect(guestLines({ convId: 't1', rows, enc }).map((l) => l.text)).toEqual([
      'Dr. Lee Park asked MAIA: "Any change in her thyroid?"',
      'The patient wrote: "It has been fine."',
      'The patient said: "Mornings are worse."'
    ]);
    // A Just me page is never theirs.
    expect(guestLines({ convId: 't1', rows: [], enc: encounter({ solo: true, statements: [{ id: 's1', at: at(4), speaker: 'patient', text: 'Hi.' }] }) })).toEqual([]);
  });

  it('the private AI is told who asks, that the patient sees it, and that it is kept in their record', () => {
    const c = questionsContext({ lines: [{ at: at(1), text: 'Dr. Lee Park asked MAIA: "Any change?"' }], guest: 'Dr. Lee Park', visitOn: true });
    expect(c).toMatch(/^Dr\. Lee Park, a clinician the patient invited, swiped past their conversation with the patient on their phone to ask you this, in a visit going on now\./);
    expect(c).toMatch(/The patient sees that Dr\. Lee Park asked and what you answer\. It is not added to the conversation; it is kept in Dr\. Lee Park's record of the patient\./);
    expect(c).toMatch(/ones Dr\. Lee Park could ask the patient, or look into/);
    expect(c).toMatch(/THE CONVERSATION SO FAR:\n\[2026-12-22 10:01 UTC\] Dr\. Lee Park asked MAIA/);
  });

  it('only a rule that lets them ask MAIA anything allows it: real names when it says so, never while sharing is paused', () => {
    // Sharing is paused, and rules confirmed, only in the Personal AS edition.
    setEditionForTests('personal-as');
    onTestFinished(() => setEditionForTests(originalEdition));
    const user = (policies, over = {}) => ({ ...PATIENT, asState: 'active', sharingPolicies: policies, ...over });
    expect(askAnythingForm(user([rule()]), { invitee: INVITEE })).toBe('identified');
    expect(askAnythingForm(user([rule({}, { filtered: true })]), { invitee: INVITEE })).toBe('pseudonymized');
    expect(askAnythingForm(user([]), { invitee: INVITEE })).toBeNull();
    expect(askAnythingForm(user([rule()]), { invitee: 'Zz3dEf6hIj9kLm2nOp5qRs' })).toBeNull();
    expect(askAnythingForm(user([rule()], { asState: 'paused' }), { invitee: INVITEE })).toBeNull();
    expect(askAnythingForm(user([rule({ enabled: false })]), { invitee: INVITEE })).toBeNull();
    expect(askAnythingForm(user([rule()]), {})).toBeNull();
    expect(askAnythingForm(user([rule({ confirmedAt: undefined })]), { invitee: INVITEE })).toBeNull();
    // A rule to read their lab results is not a rule to ask anything.
    expect(askAnythingForm(user([rule({}, { action: 'read', scope: 'categories', categories: ['lab-results'] })]), { invitee: INVITEE })).toBeNull();
  });

  it('each answer is kept, newest last and at most MAX_KEPT, enters their record once shown, and goes with its conversation', async () => {
    const cloudant = new FakeCloudant();
    const one = await keepGuestQuestions(cloudant, 'robin42', { subject: INVITEE, name: 'Dr. Lee Park', thread: 't1', at: at(1), text: '1. A?', model: 'm', form: 'identified' });
    expect(one).toMatchObject({ id: expect.stringMatching(/^q[0-9a-z]+$/), subject: INVITEE, name: 'Dr. Lee Park', thread: 't1', at: at(1), text: '1. A?', form: 'identified', model: 'm' });
    await keepGuestQuestions(cloudant, 'robin42', { subject: 'other', name: 'Dr. Ana Ruiz', thread: 't2', at: at(2), text: '1. B?' });
    expect((await guestQuestions(cloudant, 'robin42')).map((x) => x.text)).toEqual(['1. A?', '1. B?']);
    expect((await guestQuestions(cloudant, 'robin42', { subject: INVITEE })).map((x) => x.text)).toEqual(['1. A?']);
    expect((await guestQuestions(cloudant, 'robin42', { subject: 'other' }))[0].form).toBe('pseudonymized');
    expect(await guestQuestions(cloudant, 'someone-else')).toEqual([]);
    // In their record only once their phone showed it, and only by them.
    expect(await guestQuestions(cloudant, 'robin42', { subject: INVITEE, shown: true })).toEqual([]);
    expect(await markQuestionsShown(cloudant, 'robin42', { subject: 'other', id: one.id, at: at(3) })).toBeNull();
    expect((await markQuestionsShown(cloudant, 'robin42', { subject: INVITEE, id: one.id, at: at(3) })).shownAt).toBe(at(3));
    expect((await markQuestionsShown(cloudant, 'robin42', { subject: INVITEE, id: one.id, at: at(4) })).shownAt).toBe(at(3));
    expect((await guestQuestions(cloudant, 'robin42', { subject: INVITEE, shown: true })).map((x) => x.text)).toEqual(['1. A?']);
    expect(await guestQuestions(cloudant, 'robin42', { subject: 'other', shown: true })).toEqual([]);
    expect(await removeGuestQuestions(cloudant, 'robin42', 't1')).toBe(1);
    expect((await guestQuestions(cloudant, 'robin42')).map((x) => x.thread)).toEqual(['t2']);
    for (let i = 0; i < MAX_KEPT + 5; i++) await keepGuestQuestions(cloudant, 'robin42', { subject: INVITEE, thread: 't3', at: at(10 + i), text: `${i}` });
    const kept = await guestQuestions(cloudant, 'robin42');
    expect(kept).toHaveLength(MAX_KEPT);
    expect(kept.at(-1).text).toBe(`${MAX_KEPT + 4}`);
    expect(cloudant.docs.get(questionsIdFor('robin42'))).toMatchObject({ type: 'gnap_questions', userId: 'robin42' });
  });
});

describe('the patient\'s private AI, asked for the three questions', () => {
  const hooksWith = (privateAsk) => {
    const logged = [];
    const hooks = setupGnapRoutes(express(), { cloudant: new FakeCloudant([PATIENT]), auditLog: { logEvent: (e) => logged.push(e) }, privateAsk });
    return { hooks, logged };
  };
  it('asks the fixed question as a private turn with the conversation as context, and logs it without the words', async () => {
    const asked = [];
    const { hooks, logged } = hooksWith(Object.assign(async (input) => { asked.push(input); return { text: '1. A?\n2. B?\n3. C?', model: 'patients-own-model' }; }, { ready: () => true }));
    const r = await hooks.patientQuestions({ userDoc: PATIENT, context: 'THE CONVERSATION SO FAR: …' });
    expect(r).toEqual({ ok: true, text: '1. A?\n2. B?\n3. C?', model: 'patients-own-model' });
    expect(asked).toEqual([{ userDoc: PATIENT, question: THREE_QUESTIONS, context: 'THE CONVERSATION SO FAR: …', audience: 'patient' }]);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toMatchObject({ type: 'gnap_patient_asked', details: { userId: 'robin42', purpose: 'three-questions', answeredFrom: 'model' } });
    expect(JSON.stringify(logged)).not.toMatch(/A\?|CONVERSATION/);
  });
  it('says when there is no private AI, or it fails', async () => {
    expect(await hooksWith(null).hooks.patientQuestions({ userDoc: PATIENT })).toEqual({ ok: false, error: 'NO_ANSWERS' });
    const none = Object.assign(async () => { throw Object.assign(new Error('none'), { code: 'NO_AGENT' }); }, { ready: () => true });
    expect(await hooksWith(none).hooks.patientQuestions({ userDoc: PATIENT })).toEqual({ ok: false, error: 'NO_AGENT' });
    const broken = Object.assign(async () => { throw new Error('down'); }, { ready: () => true });
    expect(await hooksWith(broken).hooks.patientQuestions({ userDoc: PATIENT })).toEqual({ ok: false, error: 'ANSWER_FAILED' });
  });
});

describe.each(EDITIONS)('the three questions route, edition "%s"', (edition) => {
  const makeApp = async ({ docs = [PATIENT, row(), encounter()], patientQuestions } = {}) => {
    setEditionForTests(edition);
    const cloudant = new FakeCloudant(docs);
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => { req.session = { userId: req.get('x-test-user') || null }; next(); });
    const calls = [];
    const hooks = { patientQuestions: patientQuestions || (async (args) => { calls.push(args); return { ok: true, text: '1. How is your sleep?\n2. …\n3. …', model: 'test-model' }; }) };
    let clock = T0 + 10 * 60000;
    setupMyMaiaRoutes(app, { cloudant, gnapHooks: hooks, now: () => (clock += 1000) });
    app.use((_req, res) => res.status(404).json({ success: false, error: 'not here' }));
    return { server: await serve(app), cloudant, calls };
  };
  const ask = (server, body, user = 'robin42') => request(server).post('/api/user-groups/my-maia/questions').set('x-test-user', user).send(body);

  it(edition === 'personal-as' ? 'asks the private AI about that conversation and saves nothing' : 'is not there', async () => {
    const { server, cloudant, calls } = await makeApp();
    const res = await ask(server, { thread: 't1' });
    if (edition !== 'personal-as') { expect(res.status).toBe(404); expect(calls).toHaveLength(0); return; }
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ success: true, thread: 't1', text: '1. How is your sleep?\n2. …\n3. …', model: 'test-model' });
    expect(Date.parse(res.body.at)).toBeGreaterThan(T0);
    expect(calls).toHaveLength(1);
    expect(calls[0].userDoc.userId).toBe('robin42');
    expect(calls[0].context).toContain('the conversation with Dr. Lee Park');
    expect(calls[0].context).not.toContain('a visit going on now');
    expect(calls[0].context).toContain('Dr. Lee Park said: "How have you been sleeping?"');
    expect(cloudant.saves).toHaveLength(0);
  });

  if (edition !== 'personal-as') return;

  it('says so when the visit going on is that conversation', async () => {
    const visit = { _id: visitIdFor('robin42'), type: 'gnap_visit', userId: 'robin42', thread: 't1', activeAt: at(5), openedAt: at(1) };
    const { server, calls } = await makeApp({ docs: [PATIENT, row(), encounter(), visit] });
    expect((await ask(server, { thread: 't1' })).status).toBe(200);
    expect(calls[0].context).toContain('the conversation with Dr. Lee Park, a visit going on now');
  });

  it('refuses another account, no session, a bad or unknown conversation', async () => {
    const { server, calls } = await makeApp();
    expect((await ask(server, { thread: 't1', userId: 'robin42' }, 'pat7')).status).toBe(401);
    expect((await request(server).post('/api/user-groups/my-maia/questions').send({ thread: 't1' })).status).toBe(401);
    expect((await ask(server, { thread: 'not a thread!' })).status).toBe(400);
    expect((await ask(server, {})).status).toBe(400);
    const unknown = await ask(server, { thread: 't404' });
    expect([unknown.status, unknown.body.error]).toEqual([404, 'NOT_FOUND']);
    expect(calls).toHaveLength(0);
  });

  it('says why there is no answer', async () => {
    for (const [error, status] of [['NO_AGENT', 409], ['ANSWER_FAILED', 503], ['NO_ANSWERS', 503]]) {
      const { server, cloudant } = await makeApp({ patientQuestions: async () => ({ ok: false, error }) });
      const res = await ask(server, { thread: 't1' });
      expect([res.status, res.body.error]).toEqual([status, error]);
      expect(cloudant.saves).toHaveLength(0);
    }
  });

  it('asks one at a time, then again once the first is done', async () => {
    let finish;
    const slow = new Promise((resolve) => { finish = resolve; });
    let n = 0;
    const { server } = await makeApp({ patientQuestions: async () => { n++; if (n === 1) await slow; return { ok: true, text: `answer ${n}` }; } });
    const first = ask(server, { thread: 't1' }).then((r) => r);
    await new Promise((r) => setTimeout(r, 50));
    const second = await ask(server, { thread: 't1' });
    expect([second.status, second.body.error]).toEqual([429, 'BUSY']);
    finish();
    expect((await first).body.text).toBe('answer 1');
    const third = await ask(server, { thread: 't1' });
    expect([third.status, third.body.text]).toEqual([200, 'answer 2']);
  });
});
