/**
 * The phone's records setup (Documentation/Phone_First_Setup.md, phase B):
 * after an upload the server runs the Lists build, indexing where it is part
 * of the journey, and the Patient Summary draft once the private AI is
 * ready, without the phone; and the routes the phone's screens call.
 */
import { describe, it, expect } from 'vitest';
import express from 'express';
import request from 'supertest';
import { serve } from '../helpers/serve.js';
import { createPhoneRecords } from '../../server/phone-records.js';
import { setupPhoneRecordsRoutes } from '../../server/routes/phone-records.js';


class FakeCloudant {
  constructor(docs = []) { this.docs = new Map(docs.map((d) => [d._id, JSON.parse(JSON.stringify(d))])); }
  async getDocument(_db, id) { const d = this.docs.get(id); return d ? JSON.parse(JSON.stringify(d)) : null; }
  async saveDocument(_db, doc) { this.docs.set(doc._id, JSON.parse(JSON.stringify(doc))); return { ok: true }; }
  patch(id, change) { const d = this.docs.get(id); change(d); }
}

const KEY = 'robin42/Health_Records_-_Robin_-_2026.pdf';
const NEW_MAIA = { _id: 'robin42', userId: 'robin42', assignedAgentId: 'agent-1' }; // private AI still deploying

// A clock that moves only when the chain sleeps, and jobs that write what the real ones do.
const setup = (docs = [NEW_MAIA], { agentAfterPolls = 2, listsFail = false } = {}) => {
  const cloudant = new FakeCloudant(docs);
  let clock = Date.parse('2026-12-15T10:00:00Z');
  const calls = { lists: [], indexing: 0, draft: 0, sleeps: 0 };
  const deps = {
    cloudant,
    now: () => clock,
    pollMs: 15_000,
    agentWaitMs: 20 * 60_000,
    log: { error: () => {} },
    sleep: async (ms) => {
      clock += ms;
      calls.sleeps += 1;
      if (calls.sleeps === agentAfterPolls) cloudant.patch('robin42', (d) => { d.agentEndpoint = 'https://agent.example'; });
      // Indexing finishes after a poll.
      cloudant.patch('robin42', (d) => {
        if (d.kbIndexingStatus?.phase === 'starting') d.kbIndexingStatus = { phase: 'complete', backendCompleted: true, completedAt: new Date(clock).toISOString() };
      });
    },
    buildLists: async (args) => {
      calls.lists.push(args);
      cloudant.patch('robin42', (d) => {
        d.listsBuild = listsFail
          ? { status: 'error', startedAt: new Date(clock).toISOString(), error: 'Could not read the PDF' }
          : { status: 'done', startedAt: new Date(clock).toISOString(), finishedAt: new Date(clock).toISOString() };
        if (!listsFail) d.files.forEach((f) => { f.isAppleHealth = true; });
      });
      return listsFail ? { httpStatus: 500, body: { error: 'Could not read the PDF' } } : { httpStatus: 200, body: { success: true } };
    },
    startIndexing: async () => {
      calls.indexing += 1;
      cloudant.patch('robin42', (d) => { d.kbIndexingStatus = { phase: 'starting', startedAt: new Date(clock).toISOString(), backendCompleted: false }; });
    },
    draftSummary: async () => {
      calls.draft += 1;
      cloudant.patch('robin42', (d) => {
        d.draftJob = { status: 'done' };
        d.draftPatientSummary = { text: '**Current Medications**\n- metformin 500 mg', draftAt: new Date(clock).toISOString() };
      });
      return { httpStatus: 200, body: { success: true } };
    }
  };
  return { cloudant, calls, deps, phoneRecords: createPhoneRecords(deps) };
};

const upload = async (pr) => {
  await pr.register('robin42', { bucketKey: KEY, fileName: 'Health Records - Robin - 2026.pdf', fileSize: 123456 });
  pr.run('robin42', { bucketKey: KEY, fileName: 'Health Records - Robin - 2026.pdf' });
  await pr.running('robin42')?.done;
};

describe('the server-run setup chain', () => {

  it('registers the upload once and makes it the Lists file', async () => {
    const { cloudant, phoneRecords } = setup();
    await phoneRecords.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 10 });
    await phoneRecords.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 10 });
    const doc = await cloudant.getDocument('maia_users', 'robin42');
    expect(doc.files).toHaveLength(1);
    expect(doc.files[0]).toMatchObject({ bucketKey: KEY, fileType: 'pdf', fileSize: 10 });
    expect(doc.initialFile.bucketKey).toBe(KEY);
    expect(doc.workflowStage).toBe('files_stored');
    expect(doc.phoneRecordsAt).toBeTruthy(); // a folder is optional from now on
  });

  it('marks the file as Apple Health when the phone found the export sentence', async () => {
    const { cloudant, phoneRecords } = setup();
    await phoneRecords.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 10 });
    expect((await cloudant.getDocument('maia_users', 'robin42')).files[0].isAppleHealth).toBeUndefined();
    await phoneRecords.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 10, isAppleHealth: true });
    expect((await cloudant.getDocument('maia_users', 'robin42')).files[0].isAppleHealth).toBe(true);
  });

  it('reports the record PDFs in File N order, with their keys, for the summary\'s page links', async () => {
    const { phoneRecords } = setup([{
      ...NEW_MAIA,
      files: [
        { fileName: 'notes.txt', bucketKey: 'robin42/notes.txt' },
        { fileName: 'guide.pdf', bucketKey: 'robin42/References/guide.pdf' },
        { fileName: 'Health Records.pdf', bucketKey: 'robin42/Health_Records.pdf', fileSize: 7 },
        { fileName: 'scan.pdf', bucketKey: 'robin42/scan.pdf', isReference: true }
      ]
    }]);
    expect((await phoneRecords.progress('robin42')).files).toEqual([
      { fileName: 'Health Records.pdf', bucketKey: 'robin42/Health_Records.pdf', fileSize: 7 }
    ]);
  });

  it('keeps an existing Lists file', async () => {
    const { cloudant, phoneRecords } = setup([{ ...NEW_MAIA, initialFile: { bucketKey: 'robin42/first.pdf', fileName: 'first.pdf' } }]);
    await phoneRecords.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 10 });
    expect((await cloudant.getDocument('maia_users', 'robin42')).initialFile.bucketKey).toBe('robin42/first.pdf');
  });

  it('builds the Lists, waits for the private AI, then drafts the summary', async () => {
    const { calls, phoneRecords } = setup();
    await upload(phoneRecords);
    expect(calls.lists).toEqual([{ userId: 'robin42', bucketKey: KEY, fileName: 'Health Records - Robin - 2026.pdf', force: false }]);
    expect(calls.draft).toBe(1);
    // Indexing is part of the journey only once "Search all my records" is on.
    expect(calls.indexing).toBe(0);
    const p = await phoneRecords.progress('robin42');
    expect(p.stages.lists.status).toBe('done');
    expect(p.stages.summary.status).toBe('done');
    expect(p.draft).toContain('metformin');
    expect(p.verified).toBe(false);
    expect(p.agent).toBe('ready');
    expect(p.appleHealth).toBe(true);
    expect(p.files).toEqual([{ fileName: 'Health Records - Robin - 2026.pdf', bucketKey: KEY, fileSize: 123456 }]);
    expect('indexed' in p.stages).toBe(false);
  });

  it('says the summary is waiting while the private AI deploys', async () => {
    // A sleep that never ends holds the chain in its first wait for the private AI.
    const held = setup();
    const pr = createPhoneRecords({
      cloudant: held.cloudant,
      buildLists: async () => { held.cloudant.patch('robin42', (d) => { d.listsBuild = { status: 'done' }; }); return { httpStatus: 200, body: {} }; },
      startIndexing: async () => { held.cloudant.patch('robin42', (d) => { d.kbIndexingStatus = { phase: 'complete', backendCompleted: true }; }); },
      draftSummary: async () => ({ httpStatus: 200, body: {} }),
      sleep: () => new Promise(() => {}),
      log: { error: () => {} }
    });
    await pr.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 1 });
    pr.run('robin42', { bucketKey: KEY, fileName: 'a.pdf' });
    for (let i = 0; i < 50 && pr.running('robin42')?.stage !== 'agent'; i++) await new Promise((r) => setTimeout(r, 1));
    const p = await pr.progress('robin42');
    expect(p.stages.summary.status).toBe('waiting');
    expect(p.stages.summary.at).toBeTruthy();
    expect(p.agent).toBe('deploying');
    expect(p.running).toBe(true);
  });

  it('asks DigitalOcean while it waits, so a phone alone moves on once the private AI runs', async () => {
    // No computer polls the AI's status: only the chain's own checks record its address.
    const base = setup([NEW_MAIA], { agentAfterPolls: 1e9 });
    const checks = [];
    let status = 'STATUS_DEPLOYING';
    const pr = createPhoneRecords({
      ...base.deps,
      sleep: async (ms) => { base.deps.sleep(ms); if (checks.length >= 3) status = 'STATUS_RUNNING'; },
      checkAgent: async (userId) => {
        checks.push(status);
        if (status !== 'STATUS_RUNNING') return { success: true, status, endpointReady: false };
        base.cloudant.patch(userId, (d) => { d.agentEndpoint = 'https://agent.example'; d.agentReadyAt = d.agentReadyAt || '2026-12-15T10:01:00.000Z'; });
        return { success: true, status, endpointReady: true };
      }
    });
    await pr.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 1 });
    pr.run('robin42', { bucketKey: KEY, fileName: 'a.pdf' });
    await pr.running('robin42')?.done;
    expect(base.calls.draft).toBe(1);
    expect(checks.slice(0, 3)).toEqual(['STATUS_DEPLOYING', 'STATUS_DEPLOYING', 'STATUS_DEPLOYING']);
    expect(checks.at(-1)).toBe('STATUS_RUNNING');
    expect(checks.length).toBeLessThan(10); // not the 20-minute wait
    const p = await pr.progress('robin42');
    expect(p.stages.ai).toMatchObject({ status: 'done', phase: 'ready', doneAt: '2026-12-15T10:01:00.000Z' });
  });

  it('shows the private AI and the summary as steps of their own', async () => {
    const at = '2026-12-15T10:00:00.000Z';
    const files = [{ bucketKey: KEY, fileName: 'a.pdf', fileSize: 1, uploadedAt: at }];
    const doc = {
      ...NEW_MAIA, files, initialFile: files[0], phoneRecordsAt: at, agentModelName: 'qwen3.8-max',
      agentProfiles: { default: { createdAt: '2026-12-15T09:59:00.000Z', modelDisplayName: 'Qwen3.8-Max' } },
      listsBuild: { status: 'done', startedAt: at, finishedAt: '2026-12-15T10:00:02.000Z', categories: 9, pages: 137 },
      kbIndexingStatus: { phase: 'complete', backendCompleted: true, completedAt: at },
      // A running draft is judged against the real clock (server/records-pipeline.js): a minute old.
      draftJob: { status: 'running', startedAt: new Date(Date.now() - 60_000).toISOString(), phase: 'writing', pages: 137 }
    };
    let answer = { success: true, status: 'STATUS_DEPLOYING', endpointReady: false };
    const base = setup([doc]);
    const pr = createPhoneRecords({ ...base.deps, checkAgent: async () => answer });
    // Before DigitalOcean has answered: deploying, and a check starts in the background.
    let p = await pr.progress('robin42');
    expect(p.startedAt).toBe(at);
    expect(p.stages.lists).toMatchObject({ status: 'done', doneAt: '2026-12-15T10:00:02.000Z', categories: 9, pages: 137 });
    expect(p.stages.ai).toMatchObject({ status: 'running', phase: 'deploying', at: '2026-12-15T09:59:00.000Z', model: 'Qwen3.8-Max' });
    expect(p.stages.summary).toMatchObject({ status: 'running', phase: 'writing', pages: 137, model: 'Qwen3.8-Max' });
    // Running, its address not recorded yet: starting.
    answer = { success: true, status: 'STATUS_RUNNING', endpointReady: false };
    const pr2 = createPhoneRecords({ ...base.deps, checkAgent: async () => answer });
    await pr2.progress('robin42');
    await new Promise((r) => setTimeout(r, 5));
    p = await pr2.progress('robin42');
    expect(p.stages.ai.phase).toBe('starting');
    // The draft done: the clock stops at the draft.
    base.cloudant.patch('robin42', (d) => {
      d.agentEndpoint = 'https://agent.example'; d.agentReadyAt = '2026-12-15T10:03:30.000Z';
      d.draftJob = { status: 'done', startedAt: '2026-12-15T10:04:00.000Z', finishedAt: '2026-12-15T10:04:45.000Z', phase: 'writing', pages: 137 };
      d.draftPatientSummary = { text: 'x', draftAt: '2026-12-15T10:04:44.000Z' };
    });
    p = await pr2.progress('robin42');
    expect(p.stages.ai).toMatchObject({ status: 'done', doneAt: '2026-12-15T10:03:30.000Z' });
    expect(p.stages.summary).toMatchObject({ status: 'done', phase: 'done', startedAt: '2026-12-15T10:04:00.000Z', doneAt: '2026-12-15T10:04:45.000Z' });
    expect(p.readyAt).toBe('2026-12-15T10:04:44.000Z');
  });

  it('asks for the draft anyway when the private AI never arrives', async () => {
    const { calls, phoneRecords } = setup([NEW_MAIA], { agentAfterPolls: 1e9 });
    await upload(phoneRecords);
    expect(calls.draft).toBe(1);
  });

  it('stops at a failed Lists build; Try again rebuilds it', async () => {
    const { calls, phoneRecords } = setup([NEW_MAIA], { listsFail: true });
    await upload(phoneRecords);
    expect(calls.draft).toBe(0);
    const p = await phoneRecords.progress('robin42');
    expect(p.stages.lists).toMatchObject({ status: 'error', error: 'Could not read the PDF' });
    expect(p.running).toBe(false); // an error is not retried by itself
    phoneRecords.run('robin42', { retry: true });
    await phoneRecords.running('robin42')?.done;
    expect(calls.lists.at(-1)).toMatchObject({ force: true });
  });

  it('runs one chain at a time per account', async () => {
    const { phoneRecords } = setup();
    await phoneRecords.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 1 });
    expect(phoneRecords.run('robin42', { bucketKey: KEY, fileName: 'a.pdf' })).toBe(true);
    expect(phoneRecords.run('robin42', { bucketKey: KEY, fileName: 'a.pdf' })).toBe(false);
    await phoneRecords.running('robin42')?.done;
  });

  it('picks up a stage left pending when the phone comes back', async () => {
    const files = [{ bucketKey: KEY, fileName: 'a.pdf', fileSize: 1 }];
    const { calls, phoneRecords } = setup([{ ...NEW_MAIA, agentEndpoint: 'https://agent.example', files, initialFile: files[0] }]);
    const p = await phoneRecords.progress('robin42');
    expect(p.running).toBe(true);
    await phoneRecords.running('robin42')?.done;
    expect(calls.lists).toHaveLength(1);
    expect(calls.lists[0].bucketKey).toBeUndefined(); // the build finds the account's Lists file
    expect(calls.draft).toBe(1);
  });

  it('only reads when asked to (a computer deciding on the setup screens, §6.12), and says where the records came from', async () => {
    const files = [{ bucketKey: KEY, fileName: 'a.pdf', fileSize: 1 }];
    const { calls, phoneRecords } = setup([{ ...NEW_MAIA, agentEndpoint: 'https://agent.example', files, initialFile: files[0] }]);
    const p = await phoneRecords.progress('robin42', { start: false });
    expect(p).toMatchObject({ running: false, fromSetup: false });
    expect(phoneRecords.running('robin42')).toBeNull();
    expect(calls.lists).toHaveLength(0);
    const { phoneRecords: pr2 } = setup();
    await pr2.register('robin42', { bucketKey: KEY, fileName: 'a.pdf', fileSize: 1 });
    expect((await pr2.progress('robin42', { start: false })).fromSetup).toBe(true);
  });

  it('does nothing once a Patient Summary is saved', async () => {
    const files = [{ bucketKey: KEY, fileName: 'a.pdf', fileSize: 1 }];
    const { calls, phoneRecords } = setup([{ ...NEW_MAIA, files, patientSummary: 'Robin, 40', draftPatientSummary: { text: 'old draft' } }]);
    const p = await phoneRecords.progress('robin42');
    expect(p).toMatchObject({ verified: true, draft: null, running: false });
    expect(p.stages.summary.status).toBe('done');
    phoneRecords.run('robin42', { retry: true });
    await phoneRecords.running('robin42')?.done;
    expect(calls.lists).toHaveLength(0);
    expect(calls.draft).toBe(0);
  });
});

const makeApp = async (pr) => {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => { req.session = { userId: req.get('x-test-user') || null }; next(); });
  setupPhoneRecordsRoutes(app, { phoneRecords: pr });
  return serve(app);
};

describe('the phone records routes', () => {

  it('registers an upload and reports progress', async () => {
    const { phoneRecords } = setup();
    const server = await makeApp(phoneRecords);
    const res = await request(server).post('/api/phone-setup/records').set('x-test-user', 'robin42')
      .send({ bucketKey: KEY, fileName: 'a.pdf', fileSize: 5, isAppleHealth: true });
    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.files).toEqual([{ fileName: 'a.pdf', bucketKey: KEY, fileSize: 5 }]);
    await phoneRecords.running('robin42')?.done;
    const again = await request(server).get('/api/phone-setup/records').set('x-test-user', 'robin42');
    expect(again.body.draft).toContain('metformin');
    expect(again.body.appleHealth).toBe(true); // the phone's check, passed on
    expect(again.body.fromSetup).toBe(true);
  });

  it('?peek=1 reads without starting the chain', async () => {
    const files = [{ bucketKey: KEY, fileName: 'a.pdf', fileSize: 1 }];
    const { calls, phoneRecords } = setup([{ ...NEW_MAIA, agentEndpoint: 'https://agent.example', files, initialFile: files[0] }]);
    const server = await makeApp(phoneRecords);
    const res = await request(server).get('/api/phone-setup/records?peek=1').set('x-test-user', 'robin42');
    expect(res.body).toMatchObject({ success: true, running: false, fromSetup: false });
    expect(calls.lists).toHaveLength(0);
  });

  it('refuses without a sign-in, and a file outside the account', async () => {
    const { phoneRecords } = setup();
    const server = await makeApp(phoneRecords);
    expect((await request(server).get('/api/phone-setup/records')).status).toBe(401);
    for (const bucketKey of ['ann01/a.pdf', 'robin42/archived/a.pdf', 'robin42/../ann01/a.pdf', 42]) {
      const res = await request(server).post('/api/phone-setup/records').set('x-test-user', 'robin42')
        .send({ bucketKey, fileName: 'a.pdf' });
      expect(res.status).toBe(400);
    }
    expect((await request(server).post('/api/phone-setup/records').set('x-test-user', 'robin42')
      .send({ bucketKey: KEY })).status).toBe(400);
  });
});
