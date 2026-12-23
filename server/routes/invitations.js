/**
 * Invitations: the patient makes a one-time link for a clinician; the clinician signs in with a passkey on this host, redeems it, and follows their own conversations with the patient's MAIA (Blinded_Notary_Spec.md Steps 1–3, Profile H).
 *
 * The patient's side (their session):
 *   GET   /api/invitations?userId=            their invitations, newest first, and their visitor setting
 *   POST  /api/invitations                    make one: { name, anything, days, askEmail }, or one in
 *                                             person: { inPerson: true, anything } (ten minutes, no name)
 *   POST  /api/invitations/:id/withdraw       withdraw one, before or after it is used; { offList: true }
 *                                             also takes its guest off the list (the trash under History)
 *   POST  /api/invitations/:id/restart        { answer: 'yes' | 'no' }: a guest asked to restart; yes puts
 *                                             the same invitation back (Phone_First_Setup.md §6.10)
 *   POST  /api/invitations/let-in             "Let them in": a waiting request from a verified email, or
 *                                             from someone who says they're with the patient, makes its
 *                                             sender an invited doctor (Phone_First_Setup.md §6.6, §6.10)
 *   POST  /api/invitations/settings           { emailInPerson }: ask someone with them for an email too
 *
 * The clinician's side (outside /api; their own session, `clinicianId`):
 *   POST  /gnap/invite/:token/state           open, redeemed, expired or withdrawn; nothing about the patient
 *   POST  /gnap/clinician/passkey/register-options, …/register-verify   a new clinician
 *   POST  /gnap/clinician/passkey/login-options,    …/login-verify      a returning one
 *   GET   /gnap/clinician/me                  their name, the patients who invited them, and those who
 *                                             stopped them (`past`), with any ask to restart and its answer
 *   POST  /gnap/clinician/logout            signs out here; their patients' phones are told (`signedOutAt`)
 *   POST  /gnap/invite/:token/redeem          signed with this device's request key: redeem once
 *   POST  /gnap/invite/:token/join            signed: an in-person invitation, redeemed with a name only
 *   POST  /gnap/invite/:token/email, …/email/verify   the email an invitation asks for, before it is used
 *   POST  /gnap/clinician/patients/:asId/bind signed: another device of theirs, for a patient who invited them
 *   POST  /gnap/clinician/patients/:asId/claim signed: the device a doctor who was let in asked from opens their conversation
 *   POST  /gnap/clinician/patients/:asId/restart   { thread }: ask the patient to restart, after they stopped
 *                                             them, ended their visit or deleted their conversation
 *   GET   /gnap/clinician/patients/:asId/conversations   what their own device would be told, request by request
 *         (with `askAnything`, whether a rule lets them ask MAIA anything, and the three questions they were given)
 *   POST  /gnap/clinician/patients/:asId/questions   { thread }: three questions to ask about one of their conversations,
 *         if a rule lets them ask MAIA anything; kept, and the patient sees it (Phone_First_Setup.md §6.11)
 *   POST  /gnap/clinician/patients/:asId/questions/:id/shown   their phone showed that answer: it enters their record
 *   GET   /gnap/clinician/patients/:asId/page/:n          one page of the patient's source file, if something they were told cites it
 *   GET   /gnap/clinician/patients/:asId/events           an event stream: told at once when one of their own requests changes
 *
 * Redeeming binds the device's request key to the invitation as a GNAP
 * client instance (gnap/instances.js), marked `invited`: the request
 * endpoint then treats requests from it as from someone the patient
 * invited (`verified-by-me`), with no email check. When the invitation
 * says so, it also adds the rule the patient ticked: this person may ask
 * MAIA anything, with real names (vocabulary v6, policies.js).
 */
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse
} from '@simplewebauthn/server';
import { isoBase64URL } from '@simplewebauthn/server/helpers';
import { randomBytes } from 'crypto';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { PDFDocument } from 'pdf-lib';
import { getSpacesEndpoint, getSpacesBucketName } from '../utils/storage-config.js';
import { streamChanges, publishChange, guestSeen, isGuestHere, HERE_MS } from '../gnap/events.js';
import { isFeatureEnabled } from '../edition.js';
import { requestedUserId } from '../utils/api-guard.js';
import { GNAP_DB, getDoc, updateDoc } from '../gnap/store.js';
import { loadVisit, openVisit, endVisit, newThread } from '../gnap/visit.js';
import { conversationOf } from '../gnap/conversations.js';
import { loadEncounter } from '../gnap/encounters.js';
import { isThreadId, askAnythingForm } from '../gnap/grants.js';
import { guestLines, questionsContext, createQuestionsGate, keepGuestQuestions, guestQuestions, markQuestionsShown } from '../gnap/questions.js';
import { verifyGnapRequest, createNonceCache, isAcceptableClientKey, publicJwk } from '../gnap/httpsig.js';
import {
  INVITE_DAYS, MAX_INVITE_DAYS, MAX_INVITATIONS, INVITED_INSTANCE_DAYS, TOKEN_RE,
  newToken, invitationIdFor, indexIdFor, newSubject, newClinicianId, clinicianCredIdFor,
  invitationState, invitationSummary, indexInvitation, clinicianOfSession, clinicianStanding, markClinicianSignedIn, markSeen,
  clinicianLastInvitation, restartView, RESTART_AGAIN_MS
} from '../gnap/invitations.js';
import { normalizeCard, policySentence } from './policies.js';
import { summaryPatientName } from '../privacyFilter.js';
import * as emailVerification from '../emailVerification.js';
import { registerInstance } from '../gnap/instances.js';
import { requestWords } from '../request-vocabulary.js';

const USERS_DB = 'maia_users';
const AS_REQUESTS_DB = 'maia_as_requests';
const CHALLENGE_TTL_MS = 5 * 60 * 1000;
const MAX_NAME = 60;
/** The most of one clinician's requests their phone is shown (the newest). */
const MAX_ROWS = 60;
const DAY_MS = 24 * 60 * 60 * 1000;
/** An in-person invitation is shown on the patient's phone, and lasts this long (Phone_First_Setup.md §6.10). */
export const IN_PERSON_MINUTES = 10;

const cleanName = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);

/** A cited page, as answers and records write it ("p. 12"); the phones link the same pattern. */
const PAGE_RE = /\bp\.\s?(\d{1,5})\b/g;
/**
 * The pages cited in what a clinician was told, where they see real names:
 * a pseudonymized part (`form`) or a pseudonymized document is skipped, so a
 * page never shows them the names an answer replaced.
 */
export const citedPages = (views, questions = []) => {
  const pages = new Set();
  const walk = (x) => {
    if (typeof x === 'string') { for (const m of x.matchAll(PAGE_RE)) pages.add(Number(m[1])); return; }
    if (Array.isArray(x)) { x.forEach(walk); return; }
    if (!x || typeof x !== 'object') return;
    if (x.form === 'pseudonymized' || x.type === 'document') return;
    Object.values(x).forEach(walk);
  };
  for (const v of Object.values(views || {})) if (v?.state === 'ready') walk(v.response);
  // The three questions they were given with real names (§6.11).
  walk(questions);
  return pages;
};

/** One page of a PDF as a PDF of its own, or null when there is no such page. */
export const onePageOf = async (bytes, n) => {
  const src = await PDFDocument.load(bytes, { ignoreEncryption: true });
  if (!Number.isInteger(n) || n < 1 || n > src.getPageCount()) return null;
  const out = await PDFDocument.create();
  const [page] = await out.copyPages(src, [n - 1]);
  out.addPage(page);
  return Buffer.from(await out.save());
};

/** The patient's source file (the health-record export the Lists come from), from Spaces. */
const readSourcePdfFromSpaces = async (userDoc) => {
  const key = userDoc?.initialFile?.bucketKey;
  if (!key) return null;
  const s3 = new S3Client({
    endpoint: getSpacesEndpoint(), region: 'us-east-1',
    forcePathStyle: process.env.S3_FORCE_PATH_STYLE === 'true',
    credentials: {
      accessKeyId: process.env.DIGITALOCEAN_AWS_ACCESS_KEY_ID || '',
      secretAccessKey: process.env.DIGITALOCEAN_AWS_SECRET_ACCESS_KEY || ''
    }
  });
  const bucket = getSpacesBucketName() || 'maia';
  // A file filed into the knowledge base's folder keeps its name there (files.js, proxy-pdf).
  const kb = userDoc.kbName || userDoc.connectedKB || null;
  const name = key.split('/').pop();
  const keys = [key, ...(kb && name && !key.startsWith(`${userDoc.userId || userDoc._id}/${kb}/`) ? [`${userDoc.userId || userDoc._id}/${kb}/${name}`] : [])];
  for (const k of keys) {
    try {
      const r = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: k }));
      return Buffer.from(await r.Body.transformToByteArray());
    } catch { /* the next place, or none */ }
  }
  return null;
};

/** How long a guest's three questions may take before their phone is told so (a late answer isn't kept). */
const QUESTIONS_TIMEOUT_MS = 120 * 1000;
/** The answer, or TIMEOUT once `ms` pass, or ANSWER_FAILED. */
const answerWithin = (promise, ms) => new Promise((resolve) => {
  const timer = setTimeout(() => resolve({ ok: false, error: 'TIMEOUT' }), ms);
  promise.then(
    (r) => { clearTimeout(timer); resolve(r); },
    (e) => { clearTimeout(timer); console.warn('[clinician] questions failed:', e?.message || e); resolve({ ok: false, error: 'ANSWER_FAILED' }); }
  );
});

export default function setupInvitationRoutes(app, {
  cloudant, gnapHooks = {}, webauthn = null, now = () => Date.now(),
  publicBaseUrl = () => process.env.PUBLIC_APP_URL, auditLog = { logEvent: () => {} },
  readSourcePdf = readSourcePdfFromSpaces, sendEmail = async () => false, hereMs = HERE_MS,
  questionsTimeoutMs = QUESTIONS_TIMEOUT_MS
} = {}) {
  const on = () => isFeatureEnabled('gnap');
  const saveNew = (doc) => cloudant.saveDocument(GNAP_DB, doc);
  const base = () => String(publicBaseUrl() || `http://localhost:${process.env.PORT || 3001}`).replace(/\/$/, '');
  const rp = () => { const u = new URL(base()); return { rpID: u.hostname, origin: u.origin, rpName: 'MAIA' }; };
  const log = (type, details) => { try { auditLog.logEvent({ type, details }); } catch { /* audit is best-effort */ } };
  const iso = (ms) => new Date(ms).toISOString();
  const linkOf = (token) => `${base()}/i/${token}`;

  // Real ceremonies, or a test's stand-in.
  const wa = webauthn || {
    registrationOptions: ({ rpID, rpName, userName, userDisplayName }) => generateRegistrationOptions({
      rpName, rpID, userID: randomBytes(16), userName, userDisplayName, attestation: 'none',
      // Discoverable, so a returning clinician signs in without typing a name.
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' }
    }),
    async verifyRegistration({ response, expectedChallenge, expectedOrigin, expectedRPID }) {
      const v = await verifyRegistrationResponse({ response, expectedChallenge, expectedOrigin, expectedRPID, requireUserVerification: true });
      if (!v.verified) return null;
      return {
        credentialId: v.registrationInfo.credential.id,
        credentialPublicKey: isoBase64URL.fromBuffer(v.registrationInfo.credential.publicKey),
        counter: v.registrationInfo.credential.counter || 0
      };
    },
    authenticationOptions: ({ rpID }) => generateAuthenticationOptions({ rpID, userVerification: 'required', timeout: 60000 }),
    async verifyAuthentication({ response, expectedChallenge, expectedOrigin, expectedRPID, credentialPublicKey, counter }) {
      const v = await verifyAuthenticationResponse({
        response, expectedChallenge, expectedOrigin, expectedRPID, requireUserVerification: true,
        credential: { id: response.id, publicKey: isoBase64URL.toBuffer(credentialPublicKey), counter: counter || 0 }
      });
      return v.verified ? { newCounter: v.authenticationInfo?.newCounter ?? counter ?? 0 } : null;
    }
  };

  // A passkey ceremony in progress: its challenge, for five minutes.
  const challenges = new Map();
  const keepChallenge = (entry) => {
    for (const [k, v] of challenges) if (v.expiresAt < now()) challenges.delete(k);
    const id = randomBytes(16).toString('base64url');
    challenges.set(id, { ...entry, expiresAt: now() + CHALLENGE_TTL_MS });
    return id;
  };
  const takeChallenge = (id) => {
    const c = challenges.get(String(id || ''));
    challenges.delete(String(id || ''));
    return c && c.expiresAt >= now() ? c : null;
  };

  // Signed by the device's request key (RFC 9421), as GNAP requests are.
  const nonceCache = createNonceCache();
  const signedBy = (req, jwk) => verifyGnapRequest({
    method: req.method,
    targetUri: base() + req.originalUrl,
    headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v])),
    rawBody: req.rawBody || Buffer.alloc(0)
  }, jwk, { nonceCache, now: now() });

  const getUser = (userId) => cloudant.getDocument(USERS_DB, userId).catch(() => null);
  const updateUser = async (userId, mutate) => {
    for (let attempt = 0; attempt < 3; attempt++) {
      const d = await getUser(userId);
      if (!d) return null;
      if (mutate(d) === false) return d;
      try { await cloudant.saveDocument(USERS_DB, d); return d; } catch (e) { if (e?.statusCode !== 409 || attempt === 2) throw e; }
    }
    return null;
  };
  const sessionUser = (req, res) => {
    const userId = requestedUserId(req) || req.session?.userId;
    if (!userId || req.session?.userId !== userId) { res.status(401).json({ success: false, error: 'NOT_AUTHENTICATED' }); return null; }
    return userId;
  };
  const clinicianOf = (req) => clinicianOfSession(cloudant, req, now());
  const off = (res) => res.status(404).json({ success: false, error: 'NOT_FOUND' });
  /** A page opens in a browser tab, so its refusals are a sentence, not JSON. */
  const say = (res, status, text) => res.status(status).type('text/plain; charset=utf-8').send(text);

  // ── The patient's side ────────────────────────────────────────────────

  // Every one of them: a guest left off this list would still have their access.
  const listOf = async (userId) => {
    const idx = await getDoc(cloudant, indexIdFor(userId));
    const docs = await Promise.all((idx?.ids || []).map((id) => getDoc(cloudant, id)));
    return docs.filter((d) => d && d.type === 'gnap_invitation' && d.userId === userId);
  };
  /** Links and codes nobody used that ended over a day ago: they leave the list as a new one joins it. */
  const unusedAndOver = (docs) => docs.filter((d) => !d.redeemedAt && invitationState(d, now()) !== 'open'
    && now() - Date.parse(d.withdrawnAt || d.expiresAt) > DAY_MS).map((d) => d._id);
  /** What the patient sees of a guest beyond the invitation: whether they have a passkey, and their page open now. */
  const guestDetails = async (d) => {
    if (invitationState(d, now()) !== 'redeemed') return {};
    const clin = d.clinicianId ? await getDoc(cloudant, `clin_${d.clinicianId}`) : null;
    return { hasPasskey: !!(clin?.credentials || []).length, here: !d.signedOutAt && isGuestHere(d.userId, d.subject) };
  };

  app.get('/api/invitations', async (req, res) => {
    if (!on()) return off(res);
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      const list = (await Promise.all((await listOf(userId)).map(async (d) => ({
        ...invitationSummary(d, now()), ...(await guestDetails(d)), ...(d.token && invitationState(d, now()) === 'open' ? { url: linkOf(d.token) } : {})
      }))))
        .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
      const userDoc = await getUser(userId);
      res.set('Cache-Control', 'no-store');
      res.json({ success: true, invitations: list, settings: { emailInPerson: userDoc?.visitorEmailInPerson === true } });
    } catch (e) {
      console.error('[invitations] list failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to load invitations' });
    }
  });

  app.post('/api/invitations', async (req, res) => {
    if (!on()) return off(res);
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      // In person (§6.10): shown on the patient's phone for ten minutes; whoever scans it gives their own name.
      const inPerson = req.body?.inPerson === true;
      const name = cleanName(req.body?.name);
      if (!name && !inPerson) return res.status(400).json({ success: false, error: 'NAME_NEEDED' });
      const days = Math.min(MAX_INVITE_DAYS, Math.max(1, Math.round(Number(req.body?.days) || INVITE_DAYS)));
      const before = await listOf(userId);
      const standing = before.filter((d) => ['open', 'redeemed'].includes(invitationState(d, now())));
      if (standing.length >= MAX_INVITATIONS) return res.status(409).json({ success: false, error: 'TOO_MANY' });
      const userDoc = await getUser(userId);
      if (!userDoc?.asId) return res.status(409).json({ success: false, error: 'NO_REQUEST_LINK' });
      const token = newToken();
      // The email: a link asks for one only if the patient ticked it (D12); in person, only if their setting says so (D11).
      const askEmail = inPerson ? userDoc.visitorEmailInPerson === true : req.body?.askEmail === true;
      const doc = {
        _id: invitationIdFor(token), type: 'gnap_invitation', userId, token, name,
        anything: req.body?.anything !== false,
        ...(inPerson ? { inPerson: true } : {}), ...(askEmail ? { askEmail: true } : {}),
        createdAt: iso(now()), expiresAt: iso(now() + (inPerson ? IN_PERSON_MINUTES * 60 * 1000 : days * DAY_MS))
      };
      await saveNew(doc);
      await indexInvitation(cloudant, saveNew, userId, doc._id, unusedAndOver(before));
      log('gnap_invitation_created', { userId, invitation: doc._id, anything: doc.anything, inPerson, askEmail, ...(inPerson ? {} : { days }) });
      res.json({ success: true, invitation: { ...invitationSummary(doc, now()), url: linkOf(token) } });
    } catch (e) {
      console.error('[invitations] create failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to make the invitation' });
    }
  });

  app.post('/api/invitations/:id/withdraw', async (req, res) => {
    if (!on()) return off(res);
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      const id = String(req.params.id || '');
      const d = id.startsWith('inv_') ? await getDoc(cloudant, id) : null;
      if (!d || d.type !== 'gnap_invitation' || d.userId !== userId) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      // `offList`: the trash under History, the only thing that takes a guest off the patient's list (§6.10).
      const offList = req.body?.offList === true;
      let newly = false;
      const done = await updateDoc(cloudant, id, (x) => {
        newly = !x.withdrawnAt;
        let changed = newly;
        if (newly) { x.withdrawnAt = iso(now()); delete x.token; }
        if (offList && !x.offListAt) { x.offListAt = iso(now()); changed = true; }
        // An ask to restart still waiting is answered: no.
        if (x.restartAsk && !x.restartAsk.answer) { x.restartAsk = { ...x.restartAsk, answer: 'no', answeredAt: iso(now()) }; changed = true; }
        return changed;
      });
      // Every device it stood on stops, and so does the rule it added.
      for (const ci of newly ? done?.instanceIds || [] : []) {
        await updateDoc(cloudant, `ci_${ci}`, (i) => { if (i.forgottenAt) return false; i.forgottenAt = iso(now()); i.forgottenBy = id; return true; });
      }
      if (newly && done?.subject) {
        await updateUser(userId, (u) => {
          const before = (u.sharingPolicies || []).length;
          u.sharingPolicies = (u.sharingPolicies || []).filter((p) => p?.elements?.party?.invitee !== done.subject);
          return u.sharingPolicies.length !== before;
        });
        await endVisit(cloudant, userId, { subject: done.subject, by: 'patient' }, now());
      }
      if (newly) log('gnap_invitation_withdrawn', { userId, invitation: id, redeemed: !!done?.redeemedAt });
      if (offList) log('gnap_guest_off_list', { userId, invitation: id });
      res.json({ success: true, invitation: invitationSummary(done || d, now()) });
    } catch (e) {
      console.error('[invitations] withdraw failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to withdraw the invitation' });
    }
  });

  /** A conversation of this guest's: its encounter is theirs, or, with none, a request of theirs is in it. */
  const ownThread = async (inv, thread) => {
    if (!isThreadId(thread)) return null;
    const enc = await loadEncounter(cloudant, inv.userId, thread).catch(() => null);
    if (enc) return enc.subject === inv.subject ? thread : null;
    const all = (await cloudant.getAllDocuments(AS_REQUESTS_DB).catch(() => [])) || [];
    return all.some((r) => r?.type === 'as_request' && r.userId === inv.userId && r.invitee === inv.subject && conversationOf(r) === thread) ? thread : null;
  };

  // A guest asked to restart: the patient stopped them, ended their visit or
  // deleted their conversation (Phone_First_Setup.md §6.10). Yes puts the same
  // invitation back, with the devices it stood on, the rule it added and their
  // conversations, and for a guest in the room opens the visit again where
  // they asked from. Nothing else puts a withdrawn invitation back.
  app.post('/api/invitations/:id/restart', async (req, res) => {
    if (!on()) return off(res);
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      const id = String(req.params.id || '');
      const d = id.startsWith('inv_') ? await getDoc(cloudant, id) : null;
      if (!d || d.type !== 'gnap_invitation' || d.userId !== userId || !d.redeemedAt) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      if (!d.restartAsk || d.restartAsk.answer || d.offListAt) return res.status(409).json({ success: false, error: 'NOT_ASKED' });
      const at = iso(now());
      if (req.body?.answer !== 'yes') {
        const done = await updateDoc(cloudant, id, (x) => {
          if (!x.restartAsk || x.restartAsk.answer) return false;
          x.restartAsk = { ...x.restartAsk, answer: 'no', answeredAt: at };
          return true;
        });
        log('gnap_restart_answered', { userId, invitation: id, yes: false });
        return res.json({ success: true, invitation: invitationSummary(done || d, now()) });
      }
      if (d.withdrawnAt) {
        const standing = (await listOf(userId)).filter((x) => ['open', 'redeemed'].includes(invitationState(x, now())));
        if (standing.length >= MAX_INVITATIONS) return res.status(409).json({ success: false, error: 'TOO_MANY' });
      }
      const stoppedAt = d.withdrawnAt || null;
      const done = await updateDoc(cloudant, id, (x) => {
        if (!x.restartAsk || x.restartAsk.answer || x.offListAt) return false;
        x.restartAsk = { ...x.restartAsk, answer: 'yes', answeredAt: at };
        if (x.withdrawnAt) { x.restoredAt = at; delete x.withdrawnAt; }
        // Back: a new session on the patient's list of guests, and signed in (they asked from their session).
        x.sessionAt = at;
        x.seenAt = at;
        delete x.sessionOver;
        delete x.signedOutAt;
        return true;
      });
      if (done?.restartAsk?.answeredAt !== at) return res.status(409).json({ success: false, error: 'NOT_ASKED' });
      if (stoppedAt) {
        // The devices the withdrawal stopped, and the rule it took away.
        const since = Date.parse(stoppedAt) - 60 * 1000;
        for (const ci of done.instanceIds || []) {
          await updateDoc(cloudant, `ci_${ci}`, (i) => {
            const stopped = i.invited?.invitationId === id && !!i.forgottenAt && (i.forgottenBy === id || Date.parse(i.forgottenAt) >= since);
            if (!stopped) return false;
            delete i.forgottenAt;
            delete i.forgottenBy;
            return true;
          });
        }
        if (done.anything) await addAnythingRule(done, done.redeemerName || done.name || 'Your guest');
      }
      // In the room: the visit opens again, in the conversation they asked from when it is theirs.
      if (done.inPerson || done.letIn?.withPatient) {
        const thread = (await ownThread(done, done.restartAsk.thread)) || newThread();
        await openVisit(cloudant, {
          userId, thread, subject: done.subject, invitation: id, physicianName: done.redeemerName || done.name || '', how: 'restart', anything: !!done.anything
        }, now());
      }
      log('gnap_restart_answered', { userId, invitation: id, yes: true, restored: !!stoppedAt });
      res.json({ success: true, invitation: invitationSummary(done, now()) });
    } catch (e) {
      console.error('[invitations] restart failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to answer' });
    }
  });

  /** The rule an invitation adds: this person may read the records and ask MAIA anything, with real names (vocabulary v7). */
  const addAnythingRule = async (inv, name) => {
    const card = normalizeCard({
      outcome: 'allow', enabled: true, provenance: 'user', createdFrom: 'request',
      elements: {
        party: { type: 'requester', invitee: inv.subject, alias: name },
        action: 'ask', purpose: 'any', scope: 'everything', filtered: false, signature: 'verified-by-me', payment: 'none'
      }
    });
    if (!card) return;
    const at = iso(now());
    await updateUser(inv.userId, (u) => {
      if ((u.sharingPolicies || []).some((p) => p?.elements?.party?.invitee === inv.subject)) return false;
      u.sharingPolicies = [...(u.sharingPolicies || []), {
        id: `pol_${now()}_${randomBytes(3).toString('hex')}`, ...card, authoredSentence: policySentence(card),
        fromInvitation: inv._id, createdAt: at, updatedAt: at, confirmedAt: inv.createdAt
      }];
      return true;
    });
  };

  // The patient's own rule for visitors who say they're with them (D11): ask
  // them for an email too. Off by default; it also applies to the in-person
  // code made after it is changed.
  app.post('/api/invitations/settings', async (req, res) => {
    if (!on()) return off(res);
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      const want = req.body?.emailInPerson === true;
      await updateUser(userId, (u) => {
        if ((u.visitorEmailInPerson === true) === want) return false;
        u.visitorEmailInPerson = want;
        return true;
      });
      log('gnap_visitor_setting', { userId, emailInPerson: want });
      res.json({ success: true, settings: { emailInPerson: want } });
    } catch (e) {
      console.error('[invitations] settings failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to save' });
    }
  });

  // "Let them in" (Phone_First_Setup.md §6.6, S10): the doctor in the room
  // scanned the patient's QR code, asked, and verified an email; the patient,
  // who can see who is asking, taps once. That does what redeeming an
  // invitation does, with no link and no passkey: an invitation, already
  // redeemed, by a clinician known by this request's email and device key;
  // their client instance becomes an invited one (a per-patient subject,
  // real names); the "may read my records and ask MAIA anything" rule; and
  // this request answered. Withdrawing it later stops them, as for any
  // invitation. Their passkey comes with the record of the visit (phase D).
  app.post('/api/invitations/let-in', async (req, res) => {
    if (!on()) return off(res);
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      const rowId = String(req.body?.requestId || '');
      const row = rowId.startsWith('asreq_gnap_') ? await cloudant.getDocument(AS_REQUESTS_DB, rowId).catch(() => null) : null;
      if (!row || row.type !== 'as_request' || row.userId !== userId || row.route !== 'gnap-direct') {
        return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      }
      if (row.requester?.invited) return res.status(409).json({ success: false, error: 'ALREADY_IN' });
      if (row.status !== 'pending') return res.status(409).json({ success: false, error: 'DECIDED' });
      if (row.action === 'add') return res.status(409).json({ success: false, error: 'NOT_FOR_DOCUMENTS' });
      // Decision D2: someone whose email the patient can see verified; or,
      // since D11, someone who says they're with the patient, unless the
      // patient asks for an email in person too. The tap is the check.
      const owner = await getUser(userId);
      const withPatient = !!row.requester?.withPatient && owner?.visitorEmailInPerson !== true;
      const emailed = !!row.requester?.emailVerified && !!row.requester?.email;
      if (!emailed && !withPatient) return res.status(409).json({ success: false, error: 'EMAIL_NOT_VERIFIED' });
      let grant = await getDoc(cloudant, `gr_${row.gnapGrant}`);
      if (!grant || grant.route !== 'direct' || grant.state !== 'pending' || grant.invited || (!grant.instanceId && !withPatient)) {
        return res.status(409).json({ success: false, error: 'NOT_AVAILABLE' });
      }
      // With the patient and no email: the device they asked from becomes theirs now (an instance with no
      // email, only ever used as an invited one), and its next check is told which it is.
      if (!grant.instanceId) {
        const id = await registerInstance(cloudant, {
          userId, asId: grant.asId, clientKey: grant.clientKey, keyThumbprint: grant.keyThumbprint, email: null, displayName: grant.displayName
        }, now());
        grant = await updateDoc(cloudant, grant._id, (g) => { if (g.instanceId) return false; g.instanceId = id; return true; });
        if (!grant?.instanceId) return res.status(409).json({ success: false, error: 'NOT_AVAILABLE' });
      }
      const standing = (await listOf(userId)).filter((d) => ['open', 'redeemed'].includes(invitationState(d, now())));
      if (standing.length >= MAX_INVITATIONS) return res.status(409).json({ success: false, error: 'TOO_MANY' });
      const userDoc = await getUser(userId);
      if (!userDoc?.asId || userDoc.asId !== grant.asId) return res.status(409).json({ success: false, error: 'NOT_AVAILABLE' });

      const at = iso(now());
      const email = emailed ? row.requester.email : null;
      const name = cleanName(grant.displayName || row.requester?.name) || cleanName(email) || 'Your guest';
      const clinicianId = newClinicianId();
      const subject = newSubject();
      const invId = invitationIdFor(newToken());
      // The device they asked from, claimed once: a second tap finds it taken.
      const inst = await updateDoc(cloudant, `ci_${grant.instanceId}`, (i) => {
        if (i.invited || i.forgottenAt || i.userId !== userId) return false;
        i.invited = { subject, invitationId: invId };
        i.expiresAt = iso(now() + INVITED_INSTANCE_DAYS * DAY_MS);
        return true;
      });
      if (!inst || inst.invited?.invitationId !== invId) return res.status(409).json({ success: false, error: 'ALREADY_IN' });

      await saveNew({
        _id: `clin_${clinicianId}`, type: 'gnap_clinician', name, ...(email ? { email } : {}), createdAt: at, credentials: [],
        letIn: true, patients: [{ userId, invitationId: invId, since: at }]
      });
      const inv = {
        _id: invId, type: 'gnap_invitation', userId, name, anything: true,
        createdAt: at, expiresAt: at, redeemedAt: at, clinicianId, subject, redeemerName: name,
        letIn: { requestId: rowId, email, ...(row.requester?.withPatient ? { withPatient: true } : {}) }, instanceIds: [grant.instanceId]
      };
      await saveNew(inv);
      await indexInvitation(cloudant, saveNew, userId, invId);
      await addAnythingRule(inv, name);
      // With the patient: the visit opens in the conversation they asked in (gnap/visit.js).
      const asked = conversationOf(row);
      if (row.requester?.withPatient && isThreadId(asked)) {
        await openVisit(cloudant, { userId, thread: asked, subject, invitation: invId, physicianName: name, how: 'let-in', anything: true }, now());
      }
      const out = typeof gnapHooks.letInGrant === 'function'
        ? await gnapHooks.letInGrant(row.gnapGrant, { subject, invitationId: invId }) : { ok: false };
      log('gnap_let_in', { userId, invitation: invId, clinician: clinicianId, answered: !!out.ok });
      res.json({ success: true, invitation: invitationSummary(inv, now()), answered: !!out.ok });
    } catch (e) {
      console.error('[invitations] let-in failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to let them in' });
    }
  });

  // ── The clinician's side ──────────────────────────────────────────────

  const invitationOf = async (token) => {
    if (!TOKEN_RE.test(String(token || ''))) return null;
    const d = await getDoc(cloudant, invitationIdFor(token));
    return d && d.type === 'gnap_invitation' ? d : null;
  };
  const patientNameOf = (userDoc) => summaryPatientName(userDoc?.patientSummary) || 'the patient';
  /** The email this browser verified for this invitation, if it did. */
  const inviteEmailOf = (req, inv) => (req.session?.inviteEmail?.invitationId === inv._id ? req.session.inviteEmail.email : null);

  // Read-only and without the patient's name: a link checker or a preview
  // bot that opens the page learns only whether it can still be used.
  app.post('/gnap/invite/:token/state', async (req, res) => {
    if (!on()) return off(res);
    res.set('Cache-Control', 'no-store');
    const d = await invitationOf(req.params.token).catch(() => null);
    if (!d) return res.json({ state: 'unknown' });
    const state = invitationState(d, now());
    const me = req.session?.clinicianId;
    // The clinician who redeemed it may go on to the patient.
    if (state === 'redeemed' && me && d.clinicianId === me) {
      const userDoc = await getUser(d.userId);
      return res.json({ state, mine: true, asId: userDoc?.asId || null, patientName: patientNameOf(userDoc) });
    }
    // Open: how it is used (a name only, in person; an email first, if asked), and whether this browser verified that email.
    if (state === 'open') {
      // The patient who made it, signed in on this browser, is told it's theirs (scanning their own code, as in a demonstration).
      const own = !!req.session?.userId && req.session.userId === d.userId;
      return res.json({ state, inPerson: !!d.inPerson, askEmail: !!d.askEmail, ...(d.askEmail ? { emailVerified: !!inviteEmailOf(req, d) } : {}), ...(own ? { own: true } : {}) });
    }
    res.json({ state });
  });

  app.post('/gnap/clinician/passkey/register-options', async (req, res) => {
    if (!on()) return off(res);
    // Signed in here without a passkey (let in, or in person, §6.10): the passkey is theirs, saved later (D13).
    const sess = await clinicianOf(req).catch(() => null);
    const later = sess && !(sess.credentials || []).length ? sess : null;
    const name = later ? later.name : cleanName(req.body?.name);
    if (!name) return res.status(400).json({ success: false, error: 'NAME_NEEDED' });
    try {
      const { rpID, rpName } = rp();
      const options = await wa.registrationOptions({ rpID, rpName, userName: `${name} (MAIA clinician)`, userDisplayName: `${name} · MAIA clinician` });
      const entry = { type: 'register', name, challenge: options.challenge, ...(later ? { clinicianId: later._id.slice(5) } : {}) };
      res.json({ success: true, challengeId: keepChallenge(entry), options });
    } catch (e) {
      console.error('[clinician] register options failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to start the passkey' });
    }
  });

  app.post('/gnap/clinician/passkey/register-verify', async (req, res) => {
    if (!on()) return off(res);
    const c = takeChallenge(req.body?.challengeId);
    if (!c || c.type !== 'register') return res.status(400).json({ success: false, error: 'CHALLENGE_EXPIRED' });
    try {
      const { rpID, origin } = rp();
      const v = await wa.verifyRegistration({ response: req.body?.response, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: rpID });
      if (!v) return res.status(400).json({ success: false, error: 'PASSKEY_FAILED' });
      const cred = { id: v.credentialId, publicKey: v.credentialPublicKey, counter: v.counter || 0, createdAt: iso(now()) };
      if (c.clinicianId) {
        // Their first passkey, added to who they already are here: the same patients, the same devices.
        const clin = await updateDoc(cloudant, `clin_${c.clinicianId}`, (d) => {
          if ((d.credentials || []).length) return false;
          d.credentials = [cred];
          return true;
        });
        if (!clin || clin.credentials?.[0]?.id !== cred.id) return res.status(409).json({ success: false, error: 'ALREADY_HAS_PASSKEY' });
        await saveNew({ _id: clinicianCredIdFor(v.credentialId), type: 'gnap_clinician_credential', clinicianId: c.clinicianId });
        req.session.clinicianId = c.clinicianId;
        log('gnap_clinician_passkey_added', { clinician: c.clinicianId });
        // Their patients' phones show it (§6.10).
        for (const p of clin.patients || []) publishChange(p.userId);
        return res.json({ success: true, name: clin.name });
      }
      const id = newClinicianId();
      await saveNew({
        _id: `clin_${id}`, type: 'gnap_clinician', name: c.name, createdAt: iso(now()),
        credentials: [cred],
        patients: []
      });
      await saveNew({ _id: clinicianCredIdFor(v.credentialId), type: 'gnap_clinician_credential', clinicianId: id });
      req.session.clinicianId = id;
      log('gnap_clinician_registered', { clinician: id });
      res.json({ success: true, name: c.name });
    } catch (e) {
      console.error('[clinician] register failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to save the passkey' });
    }
  });

  app.post('/gnap/clinician/passkey/login-options', async (req, res) => {
    if (!on()) return off(res);
    try {
      const options = await wa.authenticationOptions({ rpID: rp().rpID });
      res.json({ success: true, challengeId: keepChallenge({ type: 'login', challenge: options.challenge }), options });
    } catch (e) {
      console.error('[clinician] login options failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to start the passkey' });
    }
  });

  app.post('/gnap/clinician/passkey/login-verify', async (req, res) => {
    if (!on()) return off(res);
    const c = takeChallenge(req.body?.challengeId);
    if (!c || c.type !== 'login') return res.status(400).json({ success: false, error: 'CHALLENGE_EXPIRED' });
    try {
      const response = req.body?.response;
      const link = response?.id ? await getDoc(cloudant, clinicianCredIdFor(response.id)) : null;
      const clin = link ? await getDoc(cloudant, `clin_${link.clinicianId}`) : null;
      const cred = clin?.credentials?.find((x) => x.id === response.id);
      // A patient's own passkey for this site is not a clinician's.
      if (!clin || !cred) return res.status(404).json({ success: false, error: 'NOT_A_CLINICIAN_PASSKEY' });
      const { rpID, origin } = rp();
      const v = await wa.verifyAuthentication({
        response, expectedChallenge: c.challenge, expectedOrigin: origin, expectedRPID: rpID,
        credentialPublicKey: cred.publicKey, counter: cred.counter
      });
      if (!v) return res.status(400).json({ success: false, error: 'PASSKEY_FAILED' });
      await updateDoc(cloudant, clin._id, (d) => {
        const x = d.credentials.find((y) => y.id === cred.id);
        if (x) { x.counter = v.newCounter; x.usedAt = iso(now()); }
        return true;
      });
      req.session.clinicianId = clin._id.slice(5);
      res.json({ success: true, name: clin.name });
    } catch (e) {
      console.error('[clinician] login failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to sign in' });
    }
  });

  app.get('/gnap/clinician/me', async (req, res) => {
    if (!on()) return off(res);
    res.set('Cache-Control', 'no-store');
    const clin = await clinicianOf(req).catch(() => null);
    if (!clin) return res.json({ signedIn: false });
    const patients = [];
    // Patients who stopped them (their latest invitation there was withdrawn): what they may still do, ask to restart (§6.10).
    const stopped = new Map();
    for (const p of clin.patients || []) {
      const d = await getDoc(cloudant, p.invitationId);
      if (!d || d.type !== 'gnap_invitation' || !d.redeemedAt || d.clinicianId !== clin._id.slice(5)) continue;
      const userDoc = await getUser(p.userId);
      if (!userDoc?.asId) continue;
      const restart = restartView(d);
      if (d.withdrawnAt) {
        stopped.set(userDoc.asId, {
          asId: userDoc.asId, patientName: patientNameOf(userDoc), since: p.since, stoppedAt: d.withdrawnAt, removed: !!d.offListAt,
          ...(restart && !d.offListAt ? { restart } : {})
        });
        continue;
      }
      stopped.delete(userDoc.asId);
      const visit = await loadVisit(cloudant, p.userId, now());
      patients.push({
        asId: userDoc.asId, patientName: patientNameOf(userDoc), since: p.since,
        ...(visit && visit.subject === d.subject ? { visit: true } : {}), ...(restart ? { restart } : {})
      });
    }
    const past = [...stopped.values()].filter((x) => !patients.some((p) => p.asId === x.asId));
    res.json({ signedIn: true, name: clin.name, hasPasskey: (clin.credentials || []).length > 0, patients, past });
  });

  app.post('/gnap/clinician/logout', async (req, res) => {
    // Their patients' phones are told they signed out (§6.10).
    const clin = await clinicianOf(req).catch(() => null);
    if (clin) await markClinicianSignedIn(cloudant, clin, false, iso(now())).catch(() => {});
    // A browser where a patient is signed in keeps the patient's session; a clinician-only one ends.
    if (req.session && !req.session.userId && typeof req.session.destroy === 'function') {
      return req.session.destroy(() => res.json({ success: true }));
    }
    if (req.session) delete req.session.clinicianId;
    res.json({ success: true });
  });

  /** This device's request key, proved by a signature on the call that names it. */
  const provenKey = (req) => {
    const jwk = req.body?.key;
    if (!isAcceptableClientKey(jwk)) return { error: 'KEY_NEEDED' };
    const sig = signedBy(req, publicJwk(jwk));
    return sig.ok ? { jwk: publicJwk(jwk), thumbprint: sig.thumbprint } : { error: 'BAD_SIGNATURE' };
  };
  /** A client instance for this device: requests from it are from the person the patient invited. */
  const invitedInstance = async (invitation, clin, userDoc, key) => {
    const id = randomBytes(16).toString('base64url');
    await saveNew({
      _id: `ci_${id}`, type: 'gnap_instance', userId: invitation.userId, asId: userDoc.asId,
      clientKey: key.jwk, displayName: clin.name, email: null,
      invited: { subject: invitation.subject, invitationId: invitation._id },
      createdAt: iso(now()), expiresAt: iso(now() + INVITED_INSTANCE_DAYS * DAY_MS)
    });
    await updateDoc(cloudant, invitation._id, (d) => { d.instanceIds = [...(d.instanceIds || []), id].slice(-20); return true; });
    return id;
  };

  app.post('/gnap/invite/:token/redeem', async (req, res) => {
    if (!on()) return off(res);
    try {
      const clin = await clinicianOf(req);
      if (!clin) return res.status(401).json({ success: false, error: 'SIGN_IN' });
      const key = provenKey(req);
      if (key.error) return res.status(400).json({ success: false, error: key.error });
      const found = await invitationOf(req.params.token);
      if (!found) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      const me = clin._id.slice(5);
      const state = invitationState(found, now());
      if (state === 'redeemed' && found.clinicianId !== me) return res.status(409).json({ success: false, error: 'ALREADY_USED' });
      if (state === 'withdrawn' || state === 'expired') return res.status(409).json({ success: false, error: state.toUpperCase() });
      // The email the patient asked for (D12), verified on this browser first.
      const email = state === 'open' && found.askEmail ? inviteEmailOf(req, found) : null;
      if (state === 'open' && found.askEmail && !email) return res.status(403).json({ success: false, error: 'EMAIL_NEEDED' });
      // Once: the first clinician to save it holds it.
      const inv = await updateDoc(cloudant, found._id, (d) => {
        if (d.redeemedAt || d.withdrawnAt || Date.parse(d.expiresAt) < now()) return false;
        Object.assign(d, { redeemedAt: iso(now()), clinicianId: me, subject: newSubject(), redeemerName: clin.name, ...(email ? { redeemerEmail: email } : {}) });
        delete d.token;
        return true;
      });
      if (!inv || inv.clinicianId !== me || inv.withdrawnAt) return res.status(409).json({ success: false, error: 'ALREADY_USED' });
      const userDoc = await getUser(inv.userId);
      if (!userDoc?.asId) return res.status(409).json({ success: false, error: 'NOT_AVAILABLE' });
      const first = state === 'open';
      if (first) {
        await updateDoc(cloudant, clin._id, (d) => {
          d.patients = [...(d.patients || []).filter((p) => p.invitationId !== inv._id), { userId: inv.userId, invitationId: inv._id, since: inv.redeemedAt }];
          if (email && !d.email) d.email = email;
          return true;
        });
        // The rule the patient ticked when inviting: they may ask anything, with real names.
        if (inv.anything) await addAnythingRule(inv, clin.name);
        log('gnap_invitation_redeemed', { userId: inv.userId, invitation: inv._id, clinician: me });
      }
      const instanceId = await invitedInstance(inv, clin, userDoc, key);
      res.json({ success: true, asId: userDoc.asId, instanceId, displayName: clin.name, patientName: patientNameOf(userDoc) });
    } catch (e) {
      console.error('[invitations] redeem failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to use the invitation' });
    }
  });

  // In person (Phone_First_Setup.md §6.10, D13): the patient's phone shows a
  // one-time code for ten minutes, and whoever scans it gives a name and is
  // in, on that phone, with no passkey yet: a clinician with no credential,
  // whose device's request key (this call is signed by it) becomes their
  // invited client instance, and this browser is signed in as them. That
  // device signs them in again later (claim); a passkey can be saved at any
  // time (register-options, above).
  app.post('/gnap/invite/:token/join', async (req, res) => {
    if (!on()) return off(res);
    try {
      const key = provenKey(req);
      if (key.error) return res.status(400).json({ success: false, error: key.error });
      const name = cleanName(req.body?.name);
      if (!name) return res.status(400).json({ success: false, error: 'NAME_NEEDED' });
      const found = await invitationOf(req.params.token);
      if (!found) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      if (!found.inPerson) return res.status(409).json({ success: false, error: 'PASSKEY_NEEDED' });
      const state = invitationState(found, now());
      if (state !== 'open') return res.status(409).json({ success: false, error: state === 'redeemed' ? 'ALREADY_USED' : state.toUpperCase() });
      const email = found.askEmail ? inviteEmailOf(req, found) : null;
      if (found.askEmail && !email) return res.status(403).json({ success: false, error: 'EMAIL_NEEDED' });
      const clinicianId = newClinicianId();
      const inv = await updateDoc(cloudant, found._id, (d) => {
        if (d.redeemedAt || d.withdrawnAt || Date.parse(d.expiresAt) < now()) return false;
        Object.assign(d, { redeemedAt: iso(now()), clinicianId, subject: newSubject(), redeemerName: name, ...(email ? { redeemerEmail: email } : {}) });
        delete d.token;
        return true;
      });
      if (!inv || inv.clinicianId !== clinicianId || inv.withdrawnAt) return res.status(409).json({ success: false, error: 'ALREADY_USED' });
      const userDoc = await getUser(inv.userId);
      if (!userDoc?.asId) return res.status(409).json({ success: false, error: 'NOT_AVAILABLE' });
      const clin = {
        _id: `clin_${clinicianId}`, type: 'gnap_clinician', name, ...(email ? { email } : {}), createdAt: inv.redeemedAt,
        credentials: [], inPerson: true, patients: [{ userId: inv.userId, invitationId: inv._id, since: inv.redeemedAt }]
      };
      await saveNew(clin);
      if (inv.anything) await addAnythingRule(inv, name);
      const instanceId = await invitedInstance(inv, clin, userDoc, key);
      // Their visit opens now, in a conversation both phones share from the start (gnap/visit.js).
      await openVisit(cloudant, { userId: inv.userId, thread: newThread(), subject: inv.subject, invitation: inv._id, physicianName: name, how: 'in-person', anything: !!inv.anything }, now());
      req.session.clinicianId = clinicianId;
      await seen(inv); // their page is opening
      log('gnap_invitation_joined', { userId: inv.userId, invitation: inv._id, clinician: clinicianId });
      res.json({ success: true, asId: userDoc.asId, instanceId, displayName: name, patientName: patientNameOf(userDoc) });
    } catch (e) {
      console.error('[invitations] join failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to use the invitation' });
    }
  });

  // The email an invitation asks for (D12, or D11 in person), verified on
  // this browser before it is used: kept in this browser's session for that
  // invitation only.
  app.post('/gnap/invite/:token/email', async (req, res) => {
    if (!on()) return off(res);
    try {
      const found = await invitationOf(req.params.token);
      if (!found || invitationState(found, now()) !== 'open' || !found.askEmail) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      const email = String(req.body?.email || '').trim();
      if (emailVerification.bypassesVerification(email)) {
        const v = emailVerification.issueVerified(email);
        req.session.inviteCode = { invitationId: found._id, token: v.token };
        return res.json({ success: true, autoVerified: true });
      }
      const prior = req.session.inviteCode?.invitationId === found._id ? req.session.inviteCode.token : undefined;
      const r = emailVerification.issueCode(email, prior);
      if (r.error) return res.status(r.error === 'RATE_LIMITED' ? 429 : 400).json({ success: false, error: r.error });
      req.session.inviteCode = { invitationId: found._id, token: r.token };
      const sent = await sendEmail(r.email, 'Your MAIA verification code',
        `Your MAIA email verification code is ${r.code}. It expires in 10 minutes.\n\nIf you didn't request this, you can ignore this message.`);
      res.json({ success: true, sent: !!sent, ...(sent ? {} : { devCode: r.code }) });
    } catch (e) {
      res.status(500).json({ success: false, error: 'SEND_FAILED' });
    }
  });
  app.post('/gnap/invite/:token/email/verify', async (req, res) => {
    if (!on()) return off(res);
    try {
      const found = await invitationOf(req.params.token);
      if (!found || invitationState(found, now()) !== 'open' || !found.askEmail) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      const code = req.session.inviteCode?.invitationId === found._id ? req.session.inviteCode.token : null;
      if (!code) return res.status(400).json({ success: false, error: 'NO_PENDING' });
      let email = null;
      const status = emailVerification.statusOf(code);
      if (status.verified) email = status.email;
      else {
        const r = emailVerification.checkCode(code, req.body?.code);
        if (r.error) return res.status(r.error === 'TOO_MANY_ATTEMPTS' ? 429 : 400).json({ success: false, error: r.error });
        email = r.email;
      }
      delete req.session.inviteCode;
      req.session.inviteEmail = { invitationId: found._id, email };
      res.json({ success: true, email });
    } catch (e) {
      res.status(500).json({ success: false, error: 'VERIFY_FAILED' });
    }
  });

  /** The invitation by which this clinician stands with the patient at this address, if it still does. */
  const standingWith = (clin, asId) => clinicianStanding(cloudant, clin, asId);

  app.post('/gnap/clinician/patients/:asId/bind', async (req, res) => {
    if (!on()) return off(res);
    try {
      const clin = await clinicianOf(req);
      if (!clin) return res.status(401).json({ success: false, error: 'SIGN_IN' });
      const key = provenKey(req);
      if (key.error) return res.status(400).json({ success: false, error: key.error });
      const inv = await standingWith(clin, req.params.asId);
      if (!inv) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      const userDoc = await getUser(inv.userId);
      if (!userDoc?.asId) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      const instanceId = await invitedInstance(inv, clin, userDoc, key);
      log('gnap_clinician_device', { userId: inv.userId, invitation: inv._id, clinician: clin._id.slice(5) });
      res.json({ success: true, asId: userDoc.asId, instanceId, displayName: clin.name, patientName: patientNameOf(userDoc) });
    } catch (e) {
      console.error('[clinician] bind failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to add this device' });
    }
  });

  // A doctor the patient let in has no passkey yet (it comes with the record
  // of the visit, phase D): the device they asked from is how they are
  // known. A call signed by that device's request key, naming its client
  // instance, signs them in on this browser as that clinician, for the
  // patients they were let in to. A clinician with a passkey signs in with it.
  app.post('/gnap/clinician/patients/:asId/claim', async (req, res) => {
    if (!on()) return off(res);
    try {
      const id = String(req.body?.instanceId || '');
      const inst = /^[A-Za-z0-9_-]{8,64}$/.test(id) ? await getDoc(cloudant, `ci_${id}`) : null;
      const usable = inst && inst.type === 'gnap_instance' && inst.asId === req.params.asId && inst.invited
        && !inst.forgottenAt && Date.parse(inst.expiresAt) >= now();
      if (!usable) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      if (!signedBy(req, inst.clientKey).ok) return res.status(400).json({ success: false, error: 'BAD_SIGNATURE' });
      const inv = await getDoc(cloudant, inst.invited.invitationId);
      // Let in (§6.6) or in person (§6.10): the two ways in with no passkey first.
      if (!inv || inv.type !== 'gnap_invitation' || !inv.redeemedAt || inv.withdrawnAt || !(inv.letIn || inv.inPerson) || !inv.clinicianId) {
        return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      }
      const clin = await getDoc(cloudant, `clin_${inv.clinicianId}`);
      if (!clin || clin.type !== 'gnap_clinician') return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      if ((clin.credentials || []).length) return res.status(403).json({ success: false, error: 'SIGN_IN' });
      const userDoc = await getUser(inv.userId);
      if (!userDoc?.asId || userDoc.asId !== req.params.asId) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      req.session.clinicianId = inv.clinicianId;
      log('gnap_clinician_device', { userId: inv.userId, invitation: inv._id, clinician: inv.clinicianId, letIn: true });
      res.json({ success: true, asId: userDoc.asId, instanceId: id, displayName: clin.name, patientName: patientNameOf(userDoc) });
    } catch (e) {
      console.error('[clinician] claim failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to open the conversation' });
    }
  });

  // The patient stopped them, ended their visit or deleted their conversation
  // (Phone_First_Setup.md §6.10): one ask to restart, shown on the patient's
  // phones with Let them in. Asked again while it waits, it is the same ask;
  // after "Not now", again after RESTART_AGAIN_MS. Not once the patient took
  // them off their list. The answer is on /gnap/clinician/me.
  app.post('/gnap/clinician/patients/:asId/restart', async (req, res) => {
    if (!on()) return off(res);
    try {
      const clin = await clinicianOf(req);
      if (!clin) return res.status(401).json({ success: false, error: 'SIGN_IN' });
      const inv = await clinicianLastInvitation(cloudant, clin, req.params.asId);
      if (!inv || inv.offListAt) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      const thread = isThreadId(req.body?.thread) ? req.body.thread : null;
      const at = iso(now());
      let refused = '';
      const done = await updateDoc(cloudant, inv._id, (d) => {
        refused = '';
        const r = d.restartAsk;
        if (d.offListAt) { refused = 'NOT_INVITED'; return false; }
        if (r && !r.answer) return false;
        if (r?.answer === 'no' && now() - Date.parse(r.answeredAt) < RESTART_AGAIN_MS) { refused = 'TOO_SOON'; return false; }
        d.restartAsk = { askedAt: at, ...(thread ? { thread } : {}) };
        return true;
      });
      if (refused === 'NOT_INVITED') return res.status(404).json({ success: false, error: refused });
      if (refused) return res.status(409).json({ success: false, error: refused, restart: restartView(done) });
      if (done?.restartAsk?.askedAt === at) log('gnap_restart_asked', { userId: inv.userId, invitation: inv._id, clinician: clin._id.slice(5), stopped: !!inv.withdrawnAt });
      res.json({ success: true, restart: restartView(done) });
    } catch (e) {
      console.error('[clinician] restart failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to ask' });
    }
  });

  // What their own device would be told about each of their requests (the
  // same view as the Mobile Preview's physician phone, gnap.js requesterView):
  // never the patient's reasons, options, rules or private questions.
  /** This clinician's requests to one patient, and what their own device is told about each. */
  const conversationsOf = async (clin, inv, userDoc) => {
    const all = (await cloudant.getAllDocuments(AS_REQUESTS_DB).catch(() => [])) || [];
    const theirs = all
      .filter((r) => r?.type === 'as_request' && r.userId === inv.userId && r.route === 'gnap-direct' && r.invitee === inv.subject)
      .sort((a, b) => String(a.receivedAt).localeCompare(String(b.receivedAt)))
      .slice(-MAX_ROWS);
    const rows = [];
    const views = {};
    for (const r of theirs) {
      const view = typeof gnapHooks.requesterView === 'function' ? await gnapHooks.requesterView(r, userDoc) : null;
      if (!view) continue;
      const told = view.state === 'waiting' ? 'pending' : view.state === 'ready' ? 'accepted' : view.state;
      rows.push({
        id: r._id, requester: { name: r.requester?.name || clin.name, invited: true },
        action: r.action, resource: r.resource, purpose: r.purpose || 'any',
        ...(Array.isArray(r.datatypes) && r.datatypes.length ? {
          datatypes: r.datatypes, period: r.period || null, question: r.question || null,
          what: requestWords({ datatypes: r.datatypes, period: r.period })
        } : {}),
        payload: r.payload || '', thread: r.thread || null, spoken: r.spoken || null, receivedAt: r.receivedAt,
        decidedAt: told === 'pending' ? null : (r.decidedAt || null),
        status: told, route: 'gnap-direct',
        replies: view.state === 'ready' ? (view.response?.replies || []) : []
      });
      views[r._id] = view;
    }
    return { rows, views };
  };

  /** Their phone has this patient's page on screen: the patient's phones show them as here, then when they were last seen (§6.10). */
  const seen = async (inv) => {
    const at = now();
    const tell = (saved) => { if (!saved) publishChange(inv.userId); };
    const fresh = guestSeen(inv.userId, inv.subject, () => { void markSeen(cloudant, inv, at, { leaving: true }).catch(() => false).then(tell); }, hereMs);
    const saved = await markSeen(cloudant, inv, at).catch(() => false);
    if (fresh) tell(saved);
  };

  app.get('/gnap/clinician/patients/:asId/conversations', async (req, res) => {
    if (!on()) return off(res);
    res.set('Cache-Control', 'no-store');
    try {
      const clin = await clinicianOf(req);
      if (!clin) return res.status(401).json({ success: false, error: 'SIGN_IN' });
      const inv = await standingWith(clin, req.params.asId);
      if (!inv) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      await seen(inv);
      const userDoc = await getUser(inv.userId);
      const { rows, views } = await conversationsOf(clin, inv, userDoc);
      // Three questions to ask (§6.11): whether a rule lets them ask MAIA anything, and the ones their phone showed, for their record.
      const askAnything = !!askAnythingForm(userDoc, { invitee: inv.subject });
      const kept = await guestQuestions(cloudant, inv.userId, { subject: inv.subject, shown: true }).catch(() => []);
      const questions = kept.map(({ id, thread, at, text, shownAt }) => ({ id, thread, at, text, shownAt }));
      // The pages of the patient's file they may open from what they were told (the page route checks again).
      const pages = [...citedPages(views, kept)].sort((a, b) => a - b);
      res.json({ success: true, patientName: patientNameOf(userDoc), name: clin.name, rows, views, pages, askAnything, questions });
    } catch (e) {
      console.error('[clinician] conversations failed:', e?.message || e);
      res.status(500).json({ success: false, error: 'Failed to load the conversations' });
    }
  });

  // Three questions to ask, from their phone (Phone_First_Setup.md §6.11): only
  // while a rule lets them ask MAIA anything, about a conversation their phone
  // shows, told only what it shows. The answer is kept and shown to the
  // patient; it enters their record (the conversations route gives it back)
  // only once their phone says it was on screen. Nothing is added to the
  // conversation.
  const questionsGate = createQuestionsGate({ now });
  app.post('/gnap/clinician/patients/:asId/questions', async (req, res) => {
    if (!on()) return off(res);
    res.set('Cache-Control', 'no-store');
    let gate = null;
    try {
      const clin = await clinicianOf(req);
      if (!clin) return res.status(401).json({ success: false, error: 'SIGN_IN' });
      const inv = await standingWith(clin, req.params.asId);
      if (!inv) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      const thread = req.body?.thread;
      if (typeof thread !== 'string' || !/^[A-Za-z0-9_.:-]{1,160}$/.test(thread)) return res.status(400).json({ success: false, error: 'thread is not a conversation id' });
      const userDoc = await getUser(inv.userId);
      if (!userDoc) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      const form = askAnythingForm(userDoc, { invitee: inv.subject });
      if (!form) return res.status(403).json({ success: false, error: 'NOT_ALLOWED' });
      // Their rows carry `id` as their phone does; a conversation is named from the row's own `_id` (conversations.js conversationOf).
      const rows = (await conversationsOf(clin, inv, userDoc)).rows.map((r) => ({ ...r, _id: r.id }));
      const encDoc = await loadEncounter(cloudant, inv.userId, thread).catch(() => null);
      const enc = encDoc && encDoc.subject === inv.subject && !encDoc.solo ? encDoc : null;
      const visit = await loadVisit(cloudant, inv.userId, now()).catch(() => null);
      const ours = visit && visit.subject === inv.subject && visit.thread === thread;
      if (!enc && !ours && !rows.some((r) => conversationOf(r) === thread)) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      gate = questionsGate(`${inv.userId}:${inv.subject}`);
      if (gate.refused) return res.status(429).json({ success: false, error: gate.refused });
      const name = clin.name || inv.redeemerName || inv.name || 'The clinician';
      const context = questionsContext({ lines: guestLines({ convId: thread, rows, enc }), guest: name, visitOn: !!ours });
      const result = typeof gnapHooks.guestQuestions === 'function'
        ? await answerWithin(Promise.resolve().then(() => gnapHooks.guestQuestions({ userDoc, context, requester: name, form, subject: inv.subject })), questionsTimeoutMs)
        : { ok: false, error: 'NO_ANSWERS' };
      if (!result.ok) return res.status(result.error === 'NO_AGENT' ? 409 : 503).json({ success: false, error: result.error });
      const at = iso(now());
      const kept = await keepGuestQuestions(cloudant, inv.userId, { subject: inv.subject, name, thread, at, text: result.text, model: result.model || null, form });
      // The patient's phones show that they asked; their own other devices pick it up for the record.
      publishChange(inv.userId, { id: `questions:${thread}`, subject: inv.subject });
      res.json({ success: true, thread, id: kept.id, text: kept.text, at });
    } catch (e) {
      console.error('[clinician] questions failed:', e?.message || e);
      if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed to ask' });
    } finally { gate?.release?.(); }
  });

  // Their phone showed one of their answers on screen (§6.11): their record of
  // the patient is what they saw, so only now does it go in.
  app.post('/gnap/clinician/patients/:asId/questions/:id/shown', async (req, res) => {
    if (!on()) return off(res);
    res.set('Cache-Control', 'no-store');
    try {
      const clin = await clinicianOf(req);
      if (!clin) return res.status(401).json({ success: false, error: 'SIGN_IN' });
      const inv = await standingWith(clin, req.params.asId);
      if (!inv) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      const id = String(req.params.id || '');
      const set = /^q[0-9a-z]{6,24}$/.test(id) ? await markQuestionsShown(cloudant, inv.userId, { subject: inv.subject, id, at: iso(now()) }) : null;
      if (!set) return res.status(404).json({ success: false, error: 'NOT_FOUND' });
      publishChange(inv.userId, { id: `questions:${set.thread}`, subject: inv.subject });
      res.json({ success: true, question: { id: set.id, thread: set.thread, at: set.at, text: set.text, shownAt: set.shownAt } });
    } catch (e) {
      console.error('[clinician] questions shown failed:', e?.message || e);
      if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed to save' });
    }
  });

  // The clinician's phone is told at once when one of their own requests to
  // this patient changes, or the invitation does (gnap/events.js): never of
  // the patient's other requests.
  app.get('/gnap/clinician/patients/:asId/events', async (req, res) => {
    if (!on()) return off(res);
    try {
      const clin = await clinicianOf(req);
      if (!clin) return res.status(401).json({ success: false, error: 'SIGN_IN' });
      const inv = await standingWith(clin, req.params.asId);
      if (!inv) return res.status(404).json({ success: false, error: 'NOT_INVITED' });
      streamChanges(req, res, inv.userId, (change) => !!change.subject && change.subject === inv.subject);
    } catch (e) {
      console.error('[clinician] events failed:', e?.message || e);
      if (!res.headersSent) res.status(500).json({ success: false, error: 'Failed to follow the conversations' });
    }
  });

  // A page the patient's MAIA cited to this clinician ("p. 12"), cut from the
  // patient's source file: only a page cited in what they were told with real
  // names, and only that page.
  app.get('/gnap/clinician/patients/:asId/page/:n', async (req, res) => {
    if (!on()) return off(res);
    res.set('Cache-Control', 'private, no-store');
    try {
      const n = Number(req.params.n);
      if (!Number.isInteger(n) || n < 1 || n > 99999) return say(res, 400, 'There is no such page.');
      const clin = await clinicianOf(req);
      if (!clin) return say(res, 401, 'Your sign-in has ended. Open MAIA and sign in again.');
      const inv = await standingWith(clin, req.params.asId);
      if (!inv) return say(res, 404, 'This patient\'s invitation was withdrawn.');
      const userDoc = await getUser(inv.userId);
      const { views } = await conversationsOf(clin, inv, userDoc);
      const kept = await guestQuestions(cloudant, inv.userId, { subject: inv.subject, shown: true }).catch(() => []);
      if (!citedPages(views, kept).has(n)) return say(res, 404, 'This page was not cited to you.');
      const bytes = await readSourcePdf(userDoc);
      const page = bytes ? await onePageOf(bytes, n) : null;
      if (!page) return say(res, 404, 'This page is not available.');
      log('gnap_clinician_page', { userId: inv.userId, invitation: inv._id, page: n });
      res.set('Content-Type', 'application/pdf');
      res.set('Content-Disposition', `inline; filename="page-${n}.pdf"`);
      res.send(page);
    } catch (e) {
      console.error('[clinician] page failed:', e?.message || e);
      say(res, 500, 'The page could not be read. Try again.');
    }
  });
}
