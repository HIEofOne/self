/**
 * Phone-first setup, phase B (Documentation/Phone_First_Setup.md §6.5): once the phone has uploaded the records, the server runs the stages itself (the Lists build, indexing when it is part of the journey, then the Patient Summary draft once the private AI is ready), so the patient can lock the phone; and what the phone's setup screens show.
 */
import { computeRecordsPipeline } from './records-pipeline.js';

const MINUTE = 60 * 1000;
// A Lists build still "running" after this long died with its process.
const LISTS_STALE_MS = 15 * MINUTE;

const iso = (ms) => new Date(ms).toISOString();
// How often the phone's progress asks DigitalOcean about a private AI still deploying.
const AGENT_PEEK_MS = 8 * 1000;
const text = (v) => String(v || '').trim();
const hasSavedSummary = (doc) => !!text(doc?.patientSummary)
  || (Array.isArray(doc?.patientSummaries) && doc.patientSummaries.some((s) => text(s?.text)));
const records = (doc) => (Array.isArray(doc?.files) ? doc.files : []).filter((f) => f?.bucketKey && !f.isReference);
// The record PDFs in "File N" order, the order the summary's citations use:
// the same filters as recordFilesForLegend (server/advisor-context.js).
const recordPdfs = (doc) => (Array.isArray(doc?.files) ? doc.files : []).filter((f) => f?.bucketKey
  && /\.pdf$/i.test(f.fileName || '') && !f.bucketKey.startsWith(`${doc.userId || doc._id}/References/`)
  && f.isReference !== true);
const agentReady = (doc) => !!(doc?.assignedAgentId && doc?.agentEndpoint);

/**
 * @param {object} deps
 * @param {object} deps.cloudant           getDocument / saveDocument
 * @param {Function} deps.buildLists       ({ userId, bucketKey, fileName, force }) → { httpStatus, body } (runInitialFileBuild)
 * @param {Function} deps.startIndexing    (userId) → starts indexing (runStartIndexing)
 * @param {Function} deps.draftSummary     (userId) → { httpStatus, body } (runDraftGeneration)
 * @param {Function} [deps.checkAgent]     (userId) → /api/agent-setup-status's body (checkAgentSetup):
 *   asks DigitalOcean whether the private AI runs and records its address. Without it the chain
 *   only reads the account, so on a phone alone it waited for a computer to ask.
 */
export function createPhoneRecords({
  cloudant,
  buildLists,
  startIndexing,
  draftSummary,
  checkAgent = null,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  now = () => Date.now(),
  pollMs = 15 * 1000,
  agentPollMs = 10 * 1000,
  agentWaitMs = 20 * MINUTE,
  indexWaitMs = 90 * MINUTE,
  log = console
}) {
  // Chains running in this process: userId → { stage, since }.
  const running = new Map();
  const getDoc = (userId) => cloudant.getDocument('maia_users', userId);

  // The private AI's deployment, last seen: userId → { status, at }; one check at a time per account.
  const agentSeen = new Map();
  const agentChecks = new Map();
  const askAgent = (userId) => {
    if (!checkAgent) return Promise.resolve(null);
    if (agentChecks.has(userId)) return agentChecks.get(userId);
    const p = Promise.resolve()
      .then(() => checkAgent(userId))
      .then((b) => {
        agentSeen.set(userId, { status: b?.endpointReady ? 'ready' : (b?.status || 'unknown'), at: now() });
        return b;
      })
      .catch((e) => { log.error(`[phone-records] ${userId}: agent check: ${e?.message || e}`); return null; })
      .finally(() => agentChecks.delete(userId));
    agentChecks.set(userId, p);
    return p;
  };
  /** Is the private AI serving? Asked of DigitalOcean where possible (which records its address), else read from the account. */
  const aiReady = async (userId) => {
    const b = await askAgent(userId);
    if (b?.endpointReady) return true;
    // DigitalOcean answered "not yet"; a check that failed (its API, or provisioning) falls back to the account.
    if (b && b.success !== false) return false;
    return agentReady(await getDoc(userId));
  };

  /** Change the account with up to three tries on a conflict. */
  const update = async (userId, change) => {
    for (let attempt = 0; ; attempt++) {
      const doc = await getDoc(userId);
      if (!doc) return null;
      change(doc);
      doc.updatedAt = iso(now());
      try {
        await cloudant.saveDocument('maia_users', doc);
        return doc;
      } catch (e) {
        if (e?.statusCode !== 409 || attempt >= 2) throw e;
      }
    }
  };

  /**
   * Add a file the phone uploaded to the account's records, as
   * /api/user-file-metadata does, and make it the file the Lists are built
   * from when there is none yet. `isAppleHealth`: the phone found Apple's
   * export sentence on its first page, as the computer's setup checks
   * before registering a file (the Lists build checks the text again).
   */
  const register = (userId, { bucketKey, fileName, fileSize, isAppleHealth = false }) => update(userId, (doc) => {
    const at = iso(now());
    if (!Array.isArray(doc.files)) doc.files = [];
    const known = doc.files.find((f) => f?.bucketKey === bucketKey);
    if (!known) {
      doc.files.push({
        fileName, bucketKey, bucketPath: `${userId}/`, fileSize: Number(fileSize) || 0,
        fileType: 'pdf', uploadedAt: at, addedAt: at, updatedAt: at,
        ...(isAppleHealth ? { isAppleHealth: true } : {})
      });
    } else if (isAppleHealth && !known.isAppleHealth) {
      known.isAppleHealth = true;
    }
    if (!doc.initialFile?.bucketKey) {
      doc.initialFile = { fileName, bucketKey, fileSize: Number(fileSize) || 0, uploadedAt: at };
    }
    const past = ['files_archived', 'indexing', 'patient_summary', 'link_stored'];
    if (!past.includes(doc.workflowStage)) doc.workflowStage = 'files_stored';
    // Records from a phone: a folder becomes optional (server/routes/setup.js).
    if (!doc.phoneRecordsAt) doc.phoneRecordsAt = at;
  });

  const listsStatus = (doc) => {
    const lb = doc?.listsBuild;
    if (!lb) return 'pending';
    if (lb.status === 'running') {
      return lb.startedAt && now() - Date.parse(lb.startedAt) > LISTS_STALE_MS ? 'error' : 'running';
    }
    return lb.status === 'error' ? 'error' : 'done';
  };

  /** Wait while `busy(doc)` holds, up to `limitMs`; returns the last doc read. */
  const waitWhile = async (userId, busy, limitMs) => {
    const until = now() + limitMs;
    let doc = await getDoc(userId);
    while (doc && busy(doc) && now() < until) {
      await sleep(pollMs);
      doc = await getDoc(userId);
    }
    return doc;
  };

  const chain = async (userId, entry, { bucketKey, fileName, retry }) => {
    let doc = await getDoc(userId);
    if (!doc || hasSavedSummary(doc)) return;

    // 1. The Lists, from the file just uploaded, or the account's first file.
    const lists = listsStatus(doc);
    if (bucketKey || lists === 'pending' || (retry && lists === 'error')) {
      entry.stage = 'lists';
      const out = await buildLists({ userId, bucketKey, fileName, force: !!retry });
      // Another caller's build is already under way: wait for it to end.
      if (out?.body?.alreadyRunning) {
        await waitWhile(userId, (d) => listsStatus(d) === 'running', LISTS_STALE_MS);
      }
    } else if (lists === 'running') {
      entry.stage = 'lists';
      await waitWhile(userId, (d) => listsStatus(d) === 'running', LISTS_STALE_MS);
    }
    doc = await getDoc(userId);
    if (!doc || listsStatus(doc) !== 'done') return; // its error shows, with Try again

    // 2. Indexing, only where it is part of the journey ("Search all my
    //    records"; off for a new MAIA).
    const stagesOf = (d) => computeRecordsPipeline(d, { now: now() }).stages;
    let stages = stagesOf(doc);
    const startIndex = stages.indexed.status === 'pending' || (retry && stages.indexed.status === 'error');
    if (startIndex) await startIndexing(userId);
    if (startIndex || stages.indexed.status === 'running') {
      entry.stage = 'indexing';
      doc = await waitWhile(userId, (d) => stagesOf(d).indexed.status === 'running', indexWaitMs);
      stages = stagesOf(doc);
    }
    if (!doc || !['done', 'skipped'].includes(stages.indexed.status)) return;

    // 3. The draft, once the private AI has deployed (a new MAIA's first
    //    minutes). After the wait the draft job is asked anyway: it
    //    provisions a missing private AI, or records why it couldn't.
    if (text(doc.draftPatientSummary?.text) || hasSavedSummary(doc)) return;
    if (stages.summaryDrafted.status === 'running') {
      entry.stage = 'summary';
      await waitWhile(userId, (d) => stagesOf(d).summaryDrafted.status === 'running', 15 * MINUTE);
      return;
    }
    if (stages.summaryDrafted.status === 'error' && !retry && !bucketKey) return;
    if (!(await aiReady(userId))) {
      entry.stage = 'agent';
      entry.waitingSince = iso(now());
      const until = now() + agentWaitMs;
      while (now() < until) {
        await sleep(agentPollMs);
        if (await aiReady(userId)) break;
      }
    }
    entry.stage = 'summary';
    await draftSummary(userId);
  };

  /** Start the chain for this account unless one is running here. */
  const run = (userId, opts = {}) => {
    if (running.has(userId)) return false;
    const entry = { stage: null, since: iso(now()) };
    running.set(userId, entry);
    entry.done = chain(userId, entry, opts)
      .catch((e) => log.error(`[phone-records] ${userId}: ${e?.message || e}`))
      .finally(() => running.delete(userId));
    return true;
  };

  /** Would the chain do something now that nothing is running? */
  const resumable = (doc) => {
    if (!records(doc).length || hasSavedSummary(doc) || text(doc.draftPatientSummary?.text)) return false;
    const lists = listsStatus(doc);
    if (lists === 'pending') return true;
    if (lists !== 'done') return false;
    const st = computeRecordsPipeline(doc, { now: now() }).stages;
    if (st.indexed.status === 'pending') return true;
    return ['done', 'skipped'].includes(st.indexed.status) && st.summaryDrafted.status === 'pending';
  };

  /**
   * What the phone shows: the records uploaded, each stage, the draft once
   * it is ready, and whether a Patient Summary is saved. A stage left
   * pending (the server restarted, or the phone was away) starts again.
   */
  // `start: false`: only read (a computer's sign-in asking whether to show the setup screens), never start the chain.
  const progress = async (userId, { start = true } = {}) => {
    const doc = await getDoc(userId);
    if (!doc) return null;
    if (start && !running.has(userId) && resumable(doc)) run(userId);
    const entry = running.get(userId) || null;
    // While the private AI deploys, look again every few seconds (in the background), so its step moves on its own.
    const seen = agentSeen.get(userId);
    if (!agentReady(doc) || !doc.agentReadyAt && seen?.status !== 'ready') {
      if (!hasSavedSummary(doc) && (!seen || now() - seen.at > AGENT_PEEK_MS)) void askAgent(userId);
    }
    const pipeline = computeRecordsPipeline(doc, { now: now() });
    const st = pipeline.stages;
    const verified = hasSavedSummary(doc);
    const draft = verified ? null : (text(doc.draftPatientSummary?.text) ? String(doc.draftPatientSummary.text) : null);

    let summary;
    let summaryAt = null;
    let summaryError = null;
    if (verified || draft) summary = 'done';
    else if (entry?.stage === 'agent') { summary = 'waiting'; summaryAt = entry.waitingSince || null; }
    else if (st.summaryDrafted.status === 'running') { summary = 'running'; summaryAt = st.summaryDrafted.at || null; }
    else if (st.summaryDrafted.status === 'error') { summary = 'error'; summaryError = st.summaryDrafted.error || null; }
    else summary = 'pending';

    const lists = listsStatus(doc);
    const dj = doc.draftJob || {};
    const model = doc.agentProfiles?.default?.modelDisplayName || doc.agentModelName || null;
    return {
      // From the upload to the summary on screen: the phone's clock counts from here.
      startedAt: doc.phoneRecordsAt || recordPdfs(doc)[0]?.uploadedAt || null,
      readyAt: verified ? (doc.patientSummaryGeneratedAt || null) : (doc.draftPatientSummary?.draftAt || null),
      serverNow: iso(now()),
      files: recordPdfs(doc).map((f) => ({ fileName: f.fileName, bucketKey: f.bucketKey, fileSize: Number(f.fileSize) || 0 })),
      stages: {
        lists: {
          status: lists, at: doc.listsBuild?.startedAt || null, error: lists === 'error' ? (doc.listsBuild?.error || 'stalled') : null,
          doneAt: lists === 'done' ? (doc.listsBuild?.finishedAt || null) : null,
          categories: Number.isFinite(doc.listsBuild?.categories) ? doc.listsBuild.categories : null,
          pages: Number.isFinite(doc.listsBuild?.pages) ? doc.listsBuild.pages : null
        },
        ...(st.indexed.status === 'skipped' ? {} : {
          indexed: { status: st.indexed.status, at: st.indexed.at || null, error: st.indexed.error || null }
        }),
        ai: aiStage(doc, model),
        summary: {
          status: summary, at: summaryAt, error: summaryError,
          // The draft's own steps (runDraftGeneration): reading the records, then the private AI writing.
          ...(summary === 'running' || summary === 'done' ? {
            phase: summary === 'done' ? 'done' : (dj.phase || null),
            pages: Number.isFinite(dj.pages) ? dj.pages : null,
            startedAt: dj.startedAt || null,
            doneAt: summary === 'done' ? (dj.status === 'done' ? (dj.finishedAt || null) : null) : null
          } : {}),
          model
        }
      },
      appleHealth: pipeline.hasAppleFile,
      // The records came through this setup (a phone's, or now any device's): not from a folder.
      fromSetup: !!doc.phoneRecordsAt,
      agent: agentReady(doc) ? 'ready' : 'deploying',
      draft,
      verified,
      running: !!entry
    };
  };

  /** The private AI as a step of its own: created at sign-up, deploying, then serving. */
  const aiStage = (doc, model) => {
    const at = doc.agentProfiles?.default?.createdAt || doc.emailVerifiedAt || doc.createdAt || null;
    const seen = agentSeen.get(doc.userId || doc._id);
    if (agentReady(doc) && (doc.agentReadyAt || seen?.status === 'ready' || !checkAgent)) {
      return { status: 'done', at, doneAt: doc.agentReadyAt || null, phase: 'ready', model, error: null };
    }
    if (seen?.status === 'provision_failed') return { status: 'error', at, doneAt: null, phase: 'failed', model, error: 'AGENT_NOT_CONFIGURED' };
    // DigitalOcean's words for a deployment: waiting for one, deploying, running (its address not recorded yet).
    const phase = !doc.assignedAgentId || seen?.status === 'not_started' ? 'creating'
      : seen?.status === 'STATUS_RUNNING' || seen?.status === 'ready' ? 'starting' : 'deploying';
    return { status: 'running', at, doneAt: null, phase, model, error: null };
  };

  return { register, run, progress, running: (userId) => running.get(userId) || null };
}
