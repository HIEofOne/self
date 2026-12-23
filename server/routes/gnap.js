/**
 * GNAP for a patient's personal AS — the direct route (group_requests.md
 * §10.1–10.8, phase P4). Every request enters through one grant handler
 * (I-30) and data leaves only through the co-located resource server, to a
 * key-bound token (I-28, I-31).
 *
 *   OPTIONS /gnap/as/:asId              discovery (RFC 9635 §9)
 *   POST    /gnap/as/:asId              grant request
 *   POST    /gnap/continue/:grant       continue (poll, or after interaction)
 *   DELETE  /gnap/continue/:grant       the client cancels
 *   GET     /gnap/interact/:ix          requester's page: verify email
 *   POST    /gnap/interact/:ix/code     … send a code
 *   POST    /gnap/interact/:ix/verify   … check it (then finish, or offer credits)
 *   GET     /gnap/interact/:ix/credits  … the verified requester's balance here
 *   POST    /gnap/interact/:ix/finish   … attach credits (optional), then finish
 *   DELETE  /gnap/token/:tok            token management: revoke
 *   GET     /gnap/rs/:res               resource server: the filtered artifact, or for a
 *                                        request that names record categories, the
 *                                        records or an answer to its question
 *   PUT     /gnap/rs/:res               resource server: a document added on an
 *                                        add or offer token, sealed to the folder key
 * and, for the signed-in patient:
 *   GET     /api/gnap/request-link      the personal AS address (made on first use)
 *   POST    /api/gnap/request-link/rotate   a new address; every direct grant stops
 *
 * Personal AS edition only (feature `gnap`); elsewhere these paths don't exist.
 */
import { randomBytes } from 'crypto';
import express from 'express';
import { isFeatureEnabled } from '../edition.js';
import { requestedUserId } from '../utils/api-guard.js';
import * as emailVerification from '../emailVerification.js';
import { verifyGnapRequest, createNonceCache, isAcceptableClientKey, publicJwk } from '../gnap/httpsig.js';
import {
  GnapError, parseGrantRequest, toPolicyRequest, decideGrant, artifactFor, mayStillRead,
  newHandle, newTokenValue, hashToken, nextWait, interactionHash, isAddAccess, uploadVerdict,
  isCategoryAccess, isAskAccess, answerForm, asksAnything, ACCESS_TYPE, ACCESS_TYPE_V2, GRANT_TTL_MS, TOKEN_TTL_S
} from '../gnap/grants.js';
import { applyPseudonymMapping, releaseMapping, summaryPatientName } from '../privacyFilter.js';
import { readDatatypes, availableDatatypes } from '../gnap/records.js';
import { createDrafter, MAX_WORDS } from '../gnap/draft.js';
import { requestWords, datatypeLabel, listWords } from '../request-vocabulary.js';
import { explainDecision } from '../policy-explain.js';
import {
  MAX_DOCUMENT_BYTES, sha256Hex, matchesDeclaredType, sealDocument, hasFolderKey, holdKeyFor,
  capExceeded, createMemoryHoldStore, KIND_WORDS
} from '../gnap/documents.js';
import { GNAP_DB, getDoc, updateDoc, addPatientEntry, entryClosed, recordPatientDecision } from '../gnap/store.js';
import { issueInstance, resolveInstance, registerInstance } from '../gnap/instances.js';
import { publishChange, streamChanges } from '../gnap/events.js';
import { invitationStands, clinicianOfSession, clinicianStanding } from '../gnap/invitations.js';
import { attachPayment, settleGrantPayment, creditsFor, GNAP_PAYMENTS } from '../gnap/payments.js';
import { verifyAttestation, bodySha256, COPY_SENDER_PREFIX } from '../gnap/group.js';
import { sealTo, isX25519PublicJwk } from '../utils/sealed-box.js';
import { createNotices } from '../gnap/notices.js';
import { markSpokenRequest } from '../gnap/encounters.js';
import { THREE_QUESTIONS } from '../gnap/questions.js';
import { scopeCovers, evaluationOptionsFor, policySentence } from './policies.js';

const USERS_DB = 'maia_users';
const AS_REQUESTS_DB = 'maia_as_requests';
const MAX_BODY = 64 * 1024;
const MAX_PENDING_PER_AS = 50;
const GRANTS_PER_IP_PER_10MIN = 30;
/** Drafts of a request from typed or spoken words (gnap/draft.js): each may call a model. */
const DRAFTS_PER_IP_PER_10MIN = 60;
/** One question is answered at most this many times (each is a model call). */
const MAX_ANSWER_CALLS = 3;
/** A read waits this long for an answer, then says "preparing: come back". */
const ANSWER_WAIT_MS = 20000;
const ANSWER_RETRY_S = 5;

const ATTRIBUTION = {
  pseudonymized: "Released by the patient's MAIA under the patient's sharing rules. Names are replaced with made-up ones.",
  identified: "Released by the patient's MAIA under the patient's sharing rules, with real names."
};
const ANSWER_NOTE = ' An AI wrote this answer from the records named here; check it against them before relying on it.';
const OWN_WORDS_NOTE = 'Written by the patient, in their own words. Nothing here comes from the records.';
/** When the patient also shared what their twin answered them: who wrote what. */
const TWIN_NOTES = {
  pseudonymized: 'Written by the patient in their own words, and by their MAIA twin where the patient asked it a question and chose to share the answer: an AI wrote those answers from the patient\'s whole record, with names replaced with made-up ones. Check them against the records before relying on them.',
  identified: 'Written by the patient in their own words, and by their MAIA twin where the patient asked it a question and chose to share the answer: an AI wrote those answers from the patient\'s whole record, with real names. Check them against the records before relying on them.'
};
/** When everything of the twin's the patient shared is records copied from their file (spec §3.2.4). */
const COPIED_NOTES = {
  pseudonymized: 'Written by the patient in their own words, with records the patient chose to share, copied from their file and not written by AI, with names replaced with made-up ones.',
  identified: 'Written by the patient in their own words, with records the patient chose to share, copied from their file and not written by AI, with real names.'
};
/**
 * The form a twin's answer the patient shares leaves in: real names only
 * for someone the patient invited (spec §1.1); the patient chose to share
 * it, so no rule is consulted.
 */
export const sharedTwinForm = (grant) => (grant?.policyRequest?.signature === 'verified-by-me' ? 'identified' : 'pseudonymized');
/** What an answer drawn from the whole record rests on (a rule that lets one requester ask anything, v5). */
/** The Link relation naming the grant endpoint on the request page (an extension relation type, RFC 8288 §2.1.2). */
export const GNAP_LINK_REL = 'https://www.rfc-editor.org/rfc/rfc9635';
const WHOLE_RECORD = [{ datatype: 'everything', label: 'The whole record' }];
const WHOLE_RECORD_NOTE = ' An AI wrote this answer from the whole record, under the patient\'s rule that lets you ask anything; check it against the records before relying on it.';

export const SCOPE_WORDS = {
  'notification-only': 'a notification', 'meds-allergies': 'current medications and allergies',
  'patient-summary': 'the patient summary', 'not-sensitive': 'non-sensitive records',
  everything: 'all records', 'ah-category': 'Apple Health records'
};

export default function setupGnapRoutes(app, {
  cloudant, auditLog = { logEvent: () => {} }, sendEmail = async () => false,
  now = () => Date.now(), publicBaseUrl = () => process.env.PUBLIC_APP_URL, notices = null,
  holds = createMemoryHoldStore(),
  // The patient's stored files (`get(key)`): record categories are read from
  // `<userId>/Lists/`. The same storage as the holds unless given.
  records = null,
  // Answers a question from the records a request was granted
  // (gnap/answers.js); without one, this host refuses questions.
  answerer = null, answerWaitMs = ANSWER_WAIT_MS,
  // Turns a requester's words into a request (gnap/draft.js). Without a
  // model access key it drafts from a keyword table.
  drafter = createDrafter(),
  // The patient's own private AI (private-ask.js): answers the patient's
  // question to their twin as a private chat turn would, and the question
  // of a requester a rule lets ask anything. Without one, neither is answered.
  privateAsk = null
} = {}) {
  const recordStore = records || holds;
  const canAnswer = () => !!answerer && (typeof answerer.ready !== 'function' || answerer.ready());
  const canAskPrivately = () => !!privateAsk && (typeof privateAsk.ready !== 'function' || privateAsk.ready());
  const answerJobs = new Map(); // grant handle → { form, state, result, basedOn, unavailable, promise, at }
  /**
   * What the patient sent on a request (store.js addPatientEntry), as a
   * response member: their own words, and the answers of their twin they
   * chose to share, with the question they asked it. An entry from before
   * answers were shared this way has `answer: null` (it was only held).
   */
  const entriesOf = (grant) => {
    const list = Array.isArray(grant?.replies) ? grant.replies : [];
    if (!list.length) return {};
    return {
      replies: list.map((e) => {
        const base = { at: e.at, ...(e.thread ? { thread: e.thread } : {}) };
        if (e.kind !== 'twin') return { ...base, text: e.text };
        // `generated`: a model wrote the answer (every answer kept before records could be shared was one).
        return Array.isArray(e.records)
          ? { ...base, kind: 'twin', question: e.question, records: e.records, generated: false, ...(e.form ? { form: e.form } : {}) }
          : { ...base, kind: 'twin', question: e.question, answer: e.answer ?? null, generated: true, ...(e.form ? { form: e.form } : {}) };
      })
    };
  };
  /** The attribution of a response that is only what the patient sent. */
  const entriesNote = (grant) => {
    const twins = (grant?.replies || []).filter((e) => e.kind === 'twin');
    if (!twins.length) return OWN_WORDS_NOTE;
    const form = twins.every((e) => e.form === 'identified') ? 'identified' : 'pseudonymized';
    return twins.every((e) => Array.isArray(e.records)) ? COPIED_NOTES[form] : TWIN_NOTES[form];
  };
  const nonceCache = createNonceCache();
  const ipWindow = new Map(); // ip → [timestamps]
  const draftWindow = new Map(); // ip → [timestamps]
  const on = () => isFeatureEnabled('gnap');
  const base = () => String(publicBaseUrl() || `http://localhost:${process.env.PORT || 3001}`).replace(/\/$/, '');
  const log = (type, details) => { try { auditLog.logEvent({ type, details }); } catch { /* audit is best-effort */ } };

  const fail = (res, e) => {
    const code = e instanceof GnapError ? e.code : 'invalid_request';
    const status = e instanceof GnapError ? e.status : 400;
    return res.status(status).json({ error: { code, description: e?.message || code } });
  };

  // The request as signed: target URI rebuilt from the public URL (the
  // platform proxies requests), headers lowercased, exact body bytes.
  const signedMessage = (req) => ({
    method: req.method,
    targetUri: base() + req.originalUrl,
    headers: Object.fromEntries(Object.entries(req.headers).map(([k, v]) => [k.toLowerCase(), v])),
    rawBody: req.rawBody || Buffer.alloc(0)
  });
  const checkSignature = (req, jwk) => {
    const r = verifyGnapRequest(signedMessage(req), jwk, { nonceCache, now: now() });
    if (!r.ok) throw new GnapError('invalid_client', `Signature: ${r.error}`, 401);
    return r;
  };
  const presentedToken = (req) => {
    const m = /^GNAP\s+(\S+)$/.exec(String(req.headers.authorization || ''));
    return m ? m[1] : null;
  };
  const cors = (res) => {
    res.set('Access-Control-Allow-Origin', '*');
    res.set('Access-Control-Allow-Headers', 'Authorization, Content-Type, Content-Digest, Signature, Signature-Input');
    res.set('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  };

  const saveNew = (doc) => cloudant.saveDocument(GNAP_DB, doc);
  const rateLimited = (ip) => {
    const t = now();
    const list = (ipWindow.get(ip) || []).filter((x) => t - x < 10 * 60 * 1000);
    list.push(t);
    ipWindow.set(ip, list);
    return list.length > GRANTS_PER_IP_PER_10MIN;
  };

  const draftLimited = (ip) => {
    const t = now();
    const list = (draftWindow.get(ip) || []).filter((x) => t - x < 10 * 60 * 1000);
    list.push(t);
    draftWindow.set(ip, list);
    return list.length > DRAFTS_PER_IP_PER_10MIN;
  };

  // ── Responses ──────────────────────────────────────────────────────────

  /** "Wait, then continue here": a fresh continuation token every time
   *  (§10.8). Deny-silent and an unanswered ask look exactly alike (I-29). */
  const waitResponse = async (grant, extra = {}) => {
    const value = newTokenValue();
    const wait = nextWait(grant.polls || 0);
    await updateDoc(cloudant, grant._id, (g) => {
      g.continueTokenHash = hashToken(value);
      g.polls = (g.polls || 0) + 1;
      g.nextPollAt = now() + wait * 1000;
      return true;
    });
    return { continue: { access_token: { value }, uri: `${base()}/gnap/continue/${grant._id.slice(3)}`, wait }, ...extra };
  };

  /** Issue a key-bound access token (never bearer, I-28). A document gets
   *  a single-use `add` token (the cards accept it) or `offer` token (it is
   *  held for the patient), for exactly the document described (§10.12). */
  const tokenResponse = async (grant, { kind = 'read' } = {}) => {
    const value = newTokenValue();
    const manage = newTokenValue();
    const manageHandle = newHandle();
    const tokenId = `tok_${hashToken(value)}`;
    const expiresAt = new Date(now() + TOKEN_TTL_S * 1000).toISOString();
    await saveNew({
      _id: tokenId, type: 'gnap_token', grant: grant._id.slice(3), userId: grant.userId,
      clientKey: grant.clientKey, keyThumbprint: grant.keyThumbprint, rsHandle: grant.rsHandle,
      datatype: grant.access.datatypes[0], expiresAt, revoked: false,
      ...(isCategoryAccess(grant.access) ? { datatypes: grant.access.datatypes } : {}),
      ...(kind !== 'read' ? { kind, document: grant.access.document, usedAt: null } : {}),
      manageHandle, manageTokenHash: hashToken(manage), createdAt: new Date(now()).toISOString()
    });
    await saveNew({ _id: `tm_${manageHandle}`, type: 'gnap_tm', tokenId });
    await updateDoc(cloudant, grant._id, (g) => {
      g.state = 'finalized';
      g.continueTokenHash = null;
      g.tokenIds = [...(g.tokenIds || []), tokenId];
      return true;
    });
    log('gnap_token_issued', { grant: grant._id.slice(3), userId: grant.userId, expiresAt });
    return {
      access_token: {
        value,
        access: [{ ...grant.access, ...(kind === 'offer' ? { actions: ['offer'] } : {}), locations: [`${base()}/gnap/rs/${grant.rsHandle}`] }],
        expires_in: TOKEN_TTL_S,
        manage: { uri: `${base()}/gnap/token/${manageHandle}`, access_token: { value: manage } }
      }
    };
  };

  const deniedResponse = async (grant) => {
    await updateDoc(cloudant, grant._id, (g) => { g.state = 'denied'; g.continueTokenHash = null; return true; });
    return { status: 400, body: { error: { code: 'request_denied', description: 'The request was denied' } } };
  };

  // ── The patient's side: notices (no PHI, no artifact — I-31) ────────────
  // Every automatic share at once; asks at most every 6 hours (§8.2).
  const tell = notices || createNotices({ cloudant, sendEmail, now, appUrl: base });

  /** The patient's own record of the request (their requests list). */
  const recordRequest = async (grant, status, extra = {}) => {
    const id = `asreq_gnap_${grant._id.slice(3)}`;
    const doc = (await cloudant.getDocument(AS_REQUESTS_DB, id).catch(() => null)) || { _id: id };
    const viaGroup = grant.route === 'group';
    const fromMember = !!grant.fromMember;
    Object.assign(doc, {
      type: 'as_request', userId: grant.userId, route: viaGroup ? 'gnap-group' : 'gnap-direct', gnapGrant: grant._id.slice(3),
      groupId: viaGroup ? grant.groupId : null, groupName: viaGroup ? grant.groupName : 'Direct request', fromOutsider: !fromMember,
      ...(fromMember ? { fromPairwiseId: grant.fromMember.pairwiseId, fromAlias: grant.fromMember.alias || null } : {}),
      requester: {
        name: grant.displayName || null, nameVerified: false,
        email: grant.requester?.email || null, emailVerified: !!grant.requester?.emailVerified,
        // Someone the patient invited, signed in with a passkey (invitations.js).
        ...(grant.invited ? { invited: true } : {}),
        // Says they're with the patient (Phone_First_Setup.md §6.10).
        ...(grant.withPatient ? { withPatient: true } : {})
      },
      // Their identifier at this MAIA: their own phone lists the requests that carry it.
      ...(grant.invited ? { invitee: grant.invited.subject } : {}),
      action: isAddAccess(grant.access) ? 'add' : isAskAccess(grant.access) ? 'ask' : 'request',
      // A request that names record categories lists them; `formIfShared`
      // is what the patient's own "Share" would release (grants.js answerForm).
      resource: isCategoryAccess(grant.access) ? 'categories' : grant.access.datatypes[0], purpose: grant.access.purpose,
      ...(isCategoryAccess(grant.access) ? {
        datatypes: grant.access.datatypes, period: grant.access.period || null, question: grant.access.question || null,
        formIfShared: answerForm(null, { ...grant, decision: { by: 'patient' } })
      } : {}),
      payload: grant.message || '', receivedAt: doc.receivedAt || grant.createdAt,
      // The form a twin's answer the patient shares here leaves in (sharedTwinForm).
      twinForm: sharedTwinForm(grant),
      // The conversation it belongs to (spec §3.2.3), when the requester's client named one.
      thread: grant.thread || null,
      // Drafted from what the clinician said (spec §4.4): the statement it came from.
      ...(grant.spoken ? { spoken: grant.spoken } : {}),
      recognized: !!grant.recognized,
      // Sent by another MAIA for its user (self-reported, §10.13).
      origin: grant.origin || null,
      payment: grant.payment ? { type: grant.payment.type, amount: grant.payment.amount } : null,
      status, ...extra
    });
    // A document: what was described, and where its hold stands.
    if (isAddAccess(grant.access)) doc.document = { ...grant.access.document, ...(doc.document || {}), ...(extra.document || {}) };
    try { await cloudant.saveDocument(AS_REQUESTS_DB, doc); } catch (e) { console.warn('[gnap] request record failed:', e?.message || e); }
    return id;
  };

  const requestsOf = async (userId) => ((await cloudant.getAllDocuments(AS_REQUESTS_DB).catch(() => [])) || [])
    .filter((r) => r?.type === 'as_request' && r.userId === userId);

  /**
   * A document the cards accept (allow) or leave to the patient (ask): a
   * single-use upload token. It goes nowhere without the patient's folder
   * key, and never over the limits (§10.12).
   */
  const uploadTokenResponse = async (grant, userDoc, d, extra) => {
    const at = new Date(now()).toISOString();
    if (!hasFolderKey(userDoc)) {
      // Nothing to seal to: the sender waits as for silence (I-29), and the
      // patient sees why in their list.
      if (!grant.silent) {
        await updateDoc(cloudant, grant._id, (g) => { g.silent = true; g.decision = { outcome: 'deny-silent', by: 'system', policyId: null, at }; return true; });
        await recordRequest(grant, 'declined', { autonomous: true, decidedAt: at, document: { state: 'no-key' } });
      }
      return { status: 200, body: await waitResponse(await getDoc(cloudant, grant._id), extra) };
    }
    const cap = capExceeded(await requestsOf(grant.userId), { size: grant.access.document.size, senderEmail: grant.requester?.email, now: now() });
    if (cap) throw new GnapError('too_many_attempts', cap, 429);
    const kind = d.outcome === 'allow' ? 'add' : 'offer';
    await updateDoc(cloudant, grant._id, (g) => {
      g.uploadKind = kind;
      if (kind === 'add') g.decision = { outcome: 'allow', by: 'policy', policyId: d.policyId, at };
      return true;
    });
    log('gnap_decided', { grant: grant._id.slice(3), userId: grant.userId, outcome: kind, policyId: d.policyId });
    return { status: 200, body: await tokenResponse(await getDoc(cloudant, grant._id), { kind }) };
  };

  /** Decide (or re-decide) a pending grant with the current cards and act. */
  /** The rule that decided, in the patient's words: for the patient's own list, never for the requester (I-4). */
  const ruleSentence = (userDoc, policyId) => {
    const c = (userDoc?.sharingPolicies || []).find((x) => x && x.id === policyId);
    return c ? (c.authoredSentence || policySentence(c)) : null;
  };

  const decideAndRespond = async (grant, userDoc, { first = false, extra = {} } = {}) => {
    const adding = isAddAccess(grant.access);
    // Adding needs a verified email first (D15): until the interaction
    // step proves one, nothing is decided and nothing is recorded.
    if (adding && grant.policyRequest.signature === 'unverified') return { status: 200, body: await waitResponse(grant, extra) };
    // A record category is shared only when the patient has that list (I-3).
    const available = isCategoryAccess(grant.access)
      ? await availableDatatypes({ store: recordStore, userDoc, datatypes: grant.access.datatypes }) : null;
    // A rule that lets this requester ask anything answers from the whole record, whatever lists there are.
    const anything = asksAnything(userDoc, grant);
    const d = decideGrant(userDoc, grant.policyRequest, available ? { has: (scope) => anything || available.has(scope) } : {});
    if (adding && (d.outcome === 'allow' || d.outcome === 'ask')) return uploadTokenResponse(grant, userDoc, d, extra);
    const at = new Date(now()).toISOString();
    if (d.outcome === 'allow') {
      await updateDoc(cloudant, grant._id, (g) => { g.decision = { outcome: 'allow', by: 'policy', policyId: d.policyId, at }; return true; });
      const asRequestId = await recordRequest(grant, 'accepted', { autonomous: true, decidedAt: at, decidedBySentence: ruleSentence(userDoc, d.policyId) });
      await settleGrantPayment(cloudant, grant._id.slice(3), 'accepted');
      void tell.shared(userDoc, asRequestId);
      log('gnap_decided', { grant: grant._id.slice(3), userId: grant.userId, outcome: 'allow', policyId: d.policyId });
      return { status: 200, body: await tokenResponse(await getDoc(cloudant, grant._id)) };
    }
    if (d.outcome === 'deny-respond') {
      await recordRequest(grant, 'declined', { autonomous: true, decidedAt: at, decidedBySentence: ruleSentence(userDoc, d.policyId) });
      await settleGrantPayment(cloudant, grant._id.slice(3), 'declined');
      log('gnap_decided', { grant: grant._id.slice(3), userId: grant.userId, outcome: 'deny', policyId: d.policyId });
      return deniedResponse(grant);
    }
    if (d.outcome === 'deny-silent') {
      if (first) {
        await updateDoc(cloudant, grant._id, (g) => { g.silent = true; g.decision = { outcome: 'deny-silent', by: 'policy', policyId: d.policyId, at }; return true; });
        await recordRequest(grant, 'declined', { autonomous: true, decidedAt: at, decidedBySentence: ruleSentence(userDoc, d.policyId) });
        log('gnap_decided', { grant: grant._id.slice(3), userId: grant.userId, outcome: 'deny-silent', policyId: d.policyId });
      }
      return { status: 200, body: await waitResponse(await getDoc(cloudant, grant._id), extra) };
    }
    // ask: the patient decides in their requests list.
    if (first || !grant.asRequestId) {
      const asRequestId = await recordRequest(grant, 'pending');
      // What the patient has nothing on file for: told to the patient with the reasons (explainRequest).
      const missing = available ? grant.access.datatypes.filter((s) => !available.has(s)) : [];
      await updateDoc(cloudant, grant._id, (g) => { g.asRequestId = asRequestId; g.unavailable = missing; return true; });
      void tell.ask(userDoc);
    }
    return { status: 200, body: await waitResponse(await getDoc(cloudant, grant._id), extra) };
  };

  /**
   * "Let them in" (Phone_First_Setup.md §6.6): a waiting request from
   * someone who verified an email becomes one from someone the patient
   * invited, and the patient's tap answers it, with real names. The rule
   * that lets them ask anything is added first (routes/invitations.js), so
   * a question is answered from the whole record. Their client instance is
   * marked invited there too, so their next requests are theirs as well.
   */
  const letInGrant = async (handle, invited) => {
    let marked = false;
    await updateDoc(cloudant, `gr_${handle}`, (g) => {
      marked = false;
      if (g.state !== 'pending' || g.invited || g.route !== 'direct' || isAddAccess(g.access)) return false;
      g.invited = { subject: invited.subject, invitationId: invited.invitationId };
      g.requester = { ...(g.requester || {}), invited: true };
      g.policyRequest = { ...(g.policyRequest || {}), ...toPolicyRequest(g.access, { thumbprint: g.keyThumbprint, invitee: invited.subject }) };
      marked = true;
      return true;
    });
    if (!marked) return { ok: false };
    const { grant, changed } = await recordPatientDecision(cloudant, handle, 'accept');
    if (!changed || grant?.state !== 'approved') return { ok: false };
    await recordRequest(grant, 'accepted', { decidedAt: grant.decision?.at || new Date(now()).toISOString() });
    await settleGrantPayment(cloudant, handle, 'accepted');
    log('gnap_decided', { grant: handle, userId: grant.userId, outcome: 'allow', by: 'patient', letIn: true });
    return { ok: true };
  };

  // ── Group requests: the member's side (§10.9) ──────────────────────────

  /**
   * Post this member's answer to a group request, sealed to the requester:
   * "ready" (a continuation only the requester's key can use) or "denied".
   * The group learns an outcome count and nothing else. A failed post is
   * kept and retried by the daily sweep.
   */
  const answerGroupGrant = async (handle, kind) => {
    const grant = await getDoc(cloudant, `gr_${handle}`);
    if (!grant || grant.route !== 'group' || !grant.answerUri || !grant.sealJwk) return false;
    let payload;
    if (kind === 'shared') {
      const value = newTokenValue();
      await updateDoc(cloudant, grant._id, (g) => { g.continueTokenHash = hashToken(value); g.nextPollAt = 0; return true; });
      payload = { kind: 'ready', access: grant.access, continue: { uri: `${base()}/gnap/continue/${handle}`, access_token: { value } } };
    } else {
      payload = { kind: 'denied' };
    }
    const box = sealTo(grant.sealJwk, JSON.stringify(payload));
    let ok = false;
    try {
      const r = await fetch(grant.answerUri, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ outcome: kind, box })
      });
      // A refusal (the request was withdrawn, closed or expired) is final.
      ok = r.ok || (r.status >= 400 && r.status < 500);
    } catch { ok = false; }
    await updateDoc(cloudant, grant._id, (g) => {
      if (ok) { g.answerPostedAt = new Date(now()).toISOString(); g.answerPending = null; } else g.answerPending = kind;
      return true;
    });
    if (!ok) console.warn(`[gnap] group answer for ${handle} not delivered; will retry`);
    return ok;
  };

  /**
   * A copy of a group request, pulled from the relay by this member's MAIA.
   * Both signatures must hold: the group's attestation, and the requester's
   * own signature on the exact request (fresh as of the group's receipt, since
   * a cross-host pull can lag). Then this member's cards decide, as for any
   * request (I-30). → { ok, outcome?, error? }
   */
  const receiveGroupCopy = async (userDoc, membership, copy, { fromPairwiseId = null } = {}) => {
    try {
      if (!on()) return { ok: false, error: 'gnap off' };
      if (fromPairwiseId !== null && !String(fromPairwiseId).startsWith(COPY_SENDER_PREFIX)) return { ok: false, error: 'not from the group' };
      const claim = verifyAttestation(copy?.attestation, membership.groupPublicKeyJwk);
      const r = copy?.request || {};
      if (!claim || claim.groupId !== membership.groupId || claim.bcast !== copy.bcast
        || claim.targetUri !== r.targetUri || claim.bodySha256 !== bodySha256(r.body || '')) {
        return { ok: false, error: 'attestation does not match' };
      }
      if (!(Date.parse(claim.expiresAt) > now())) return { ok: false, error: 'expired' };
      let body;
      try { body = JSON.parse(String(r.body)); } catch { return { ok: false, error: 'bad body' }; }
      const parsed = parseGrantRequest(body);
      if (isAddAccess(parsed.access)) return { ok: false, error: 'a document is added on a personal link' };
      if (isCategoryAccess(parsed.access)) return { ok: false, error: 'record categories are requested on a personal link' };
      if (!parsed.clientKey || !isX25519PublicJwk(body.maia_seal_jwk)) return { ok: false, error: 'no key' };
      const headers = Object.fromEntries(Object.entries(r.headers || {}).map(([k, v]) => [k.toLowerCase(), String(v)]));
      const sig = verifyGnapRequest(
        { method: 'POST', targetUri: r.targetUri, headers, rawBody: Buffer.from(String(r.body)) },
        parsed.clientKey, { now: Date.parse(claim.receivedAt) }
      );
      if (!sig.ok) return { ok: false, error: `signature: ${sig.error}` };

      // A member asking: the group vouches for who it is (§10.9). The
      // patient's cards see the group party at group-member strength, and a
      // sender the patient blocked is dropped.
      const memberRoute = claim.route === 'member';
      if (memberRoute) {
        if (!claim.from?.pairwiseId || claim.from.pairwiseId === membership.pairwiseId) return { ok: false, error: 'bad sender' };
        if ((membership.blockedSenders || []).includes(claim.from.pairwiseId)) return { ok: true, blocked: true };
      }

      // One grant per request and member, however often the copy arrives.
      const seenId = `gc_${hashToken(`${copy.bcast}|${userDoc.userId}`)}`;
      if (await getDoc(cloudant, seenId)) return { ok: true, duplicate: true };
      const handle = newHandle();
      await saveNew({ _id: seenId, type: 'gnap_group_copy', grant: handle });
      const createdAt = new Date(now()).toISOString();
      const verifiedEmail = !!claim.requester?.emailVerified;
      const grant = {
        _id: `gr_${handle}`, type: 'gnap_grant', route: 'group', userId: userDoc.userId, asId: null,
        groupId: membership.groupId, groupName: membership.groupName || membership.groupId,
        bcast: copy.bcast, answerUri: claim.answerUri, sealJwk: body.maia_seal_jwk,
        clientKey: parsed.clientKey, keyThumbprint: sig.thumbprint,
        displayName: memberRoute ? (claim.from.alias || 'A member') : parsed.displayName,
        message: parsed.message, access: parsed.access,
        policyRequest: memberRoute
          ? {
            party: { type: 'group', groupId: membership.groupId, pairwiseId: claim.from.pairwiseId },
            purpose: parsed.access.purpose, scope: parsed.access.datatypes[0],
            ...(parsed.access.ahCategory ? { ahCategory: parsed.access.ahCategory } : {}),
            signature: 'group-member', payment: 'none'
          }
          : { ...toPolicyRequest(parsed.access, { verifiedEmail }), payment: GNAP_PAYMENTS.includes(claim.payment) ? claim.payment : 'none' },
        requester: { email: verifiedEmail && !memberRoute ? claim.requester.email : null, emailVerified: verifiedEmail && !memberRoute },
        ...(memberRoute ? { fromMember: { pairwiseId: claim.from.pairwiseId, alias: claim.from.alias || null } } : {}),
        state: 'pending', decision: null, silent: false, asRequestId: null,
        continueTokenHash: null, polls: 0, nextPollAt: 0, interact: null,
        rsHandle: newHandle(), tokenIds: [], createdAt, expiresAt: claim.expiresAt
      };
      await saveNew(grant);
      await saveNew({ _id: `rs_${grant.rsHandle}`, type: 'gnap_rs', grant: handle });
      log('gnap_grant_received', { grant: handle, userId: userDoc.userId, route: 'group', groupId: membership.groupId, datatype: parsed.access.datatypes[0] });

      const d = decideGrant(userDoc, grant.policyRequest);
      const at = createdAt;
      if (d.outcome === 'allow') {
        const g = await updateDoc(cloudant, grant._id, (x) => { x.state = 'approved'; x.decision = { outcome: 'allow', by: 'policy', policyId: d.policyId, at }; return true; });
        const asRequestId = await recordRequest(g, 'accepted', { autonomous: true, decidedAt: at });
        void tell.shared(userDoc, asRequestId);
        await answerGroupGrant(handle, 'shared');
      } else if (d.outcome === 'deny-respond') {
        const g = await updateDoc(cloudant, grant._id, (x) => { x.state = 'denied'; x.decision = { outcome: 'deny-respond', by: 'policy', policyId: d.policyId, at }; return true; });
        await recordRequest(g, 'declined', { autonomous: true, decidedAt: at });
        await answerGroupGrant(handle, 'declined');
      } else if (d.outcome === 'deny-silent') {
        const g = await updateDoc(cloudant, grant._id, (x) => { x.silent = true; x.decision = { outcome: 'deny-silent', by: 'policy', policyId: d.policyId, at }; return true; });
        await recordRequest(g, 'declined', { autonomous: true, decidedAt: at });
      } else {
        const asRequestId = await recordRequest(grant, 'pending');
        await updateDoc(cloudant, grant._id, (x) => { x.asRequestId = asRequestId; return true; });
        void tell.ask(userDoc);
      }
      log('gnap_decided', { grant: handle, userId: userDoc.userId, outcome: d.outcome, policyId: d.policyId, route: 'group' });
      return { ok: true, outcome: d.outcome };
    } catch (e) {
      return { ok: false, error: e?.message || String(e) };
    }
  };

  /** Daily: answers that couldn't be posted to the group are tried again. */
  const retryPendingGroupAnswers = async () => {
    let all = [];
    try { all = (await cloudant.getAllDocuments(GNAP_DB)) || []; } catch { return 0; }
    let sent = 0;
    for (const g of all) {
      if (g?.type !== 'gnap_grant' || g.route !== 'group' || !g.answerPending) continue;
      if (Date.parse(g.expiresAt) < now()) continue;
      if (await answerGroupGrant(g._id.slice(3), g.answerPending)) sent++;
    }
    return sent;
  };

  // ── Discovery and the grant request ────────────────────────────────────

  /** The patient's current address, or null: discovery answers only for that one. */
  const liveAs = async (asId) => {
    if (!/^[A-Za-z0-9_-]{1,64}$/.test(String(asId || ''))) return null;
    const as = await getDoc(cloudant, `as_${asId}`);
    return as && !as.retired ? as : null;
  };
  /** RFC 9635 §9 discovery for one address, with MAIA's own fields. */
  const discovery = (asId) => ({
    grant_request_endpoint: `${base()}/gnap/as/${asId}`,
    interaction_start_modes_supported: ['redirect'],
    interaction_finish_methods_supported: ['redirect', 'push'],
    key_proofs_supported: ['httpsig'],
    key_rotation_supported: false,
    // MAIA's own: the access types this address takes, and whether it
    // answers questions (`actions: ["ask"]`).
    maia_access_types_supported: [ACCESS_TYPE, ACCESS_TYPE_V2],
    maia_answers_questions: canAnswer(),
    // Where a requester's own words are turned into a request to send here.
    maia_draft_endpoint: `${base()}/gnap/as/${asId}/draft`,
    // Where a client verifies an email before its first request (Phone_First_Setup.md §6.10).
    maia_identify_endpoint: `${base()}/gnap/as/${asId}/identify`
  });
  /**
   * The grant endpoint, as a Link header on the request page. No link
   * relation is registered for a GNAP grant endpoint, so the relation is an
   * extension relation type (RFC 8288 §2.1.2) naming GNAP's specification.
   */
  const grantLink = (asId) => `<${base()}/gnap/as/${asId}>; rel="${GNAP_LINK_REL}"`;

  app.options('/gnap/as/:asId', async (req, res, next) => {
    if (!on()) return next();
    if (!(await liveAs(req.params.asId))) return next();
    cors(res);
    res.json(discovery(req.params.asId));
  });

  // The request page, /r/<asId>, is the address in the patient's QR code
  // (Phone_First_Setup.md §6.6). A person's browser gets the page; software
  // given the same address finds the grant endpoint from it: by discovery
  // (OPTIONS, RFC 9635 §9), or from the page's Link header. The endpoint is
  // named apart from any resource server, which may live on another domain.
  app.options('/r/:asId', async (req, res, next) => {
    if (!on()) return next();
    if (!(await liveAs(req.params.asId))) return next();
    cors(res);
    res.set('Link', grantLink(req.params.asId));
    res.json(discovery(req.params.asId));
  });
  app.get('/r/:asId', async (req, res, next) => {
    if (!on() || !/^[0-9a-f]{32}$/.test(String(req.params.asId || ''))) return next();
    res.set('Link', grantLink(req.params.asId));
    res.vary('Accept');
    // Software that asks for JSON gets the discovery document; a browser, the page (§6.10).
    if (req.accepts(['html', 'json']) !== 'json') return next();
    cors(res);
    if (!(await liveAs(req.params.asId))) return res.status(404).json({ error: { code: 'invalid_request', description: 'Unknown address' } });
    res.json(discovery(req.params.asId));
  });

  // Who opened the request address (Phone_First_Setup.md §6.10). The page
  // asks before it shows anything: is the patient signed in on this browser;
  // is the MAIA ID this browser remembers this patient's (it sends the one it
  // remembers and learns only yes or no); is one of the patient's guests
  // signed in here; and does the patient want an email from someone with
  // them. Nothing else about the patient is in the answer.
  app.post('/gnap/as/:asId/visitor', async (req, res, next) => {
    if (!on()) return next();
    try {
      const as = await liveAs(req.params.asId);
      if (!as) return next();
      const remembered = String(req.body?.remembered || '').slice(0, 64);
      const clin = await clinicianOfSession(cloudant, req).catch(() => null);
      const guest = clin ? !!(await clinicianStanding(cloudant, clin, req.params.asId).catch(() => null)) : false;
      const userDoc = await cloudant.getDocument(USERS_DB, as.userId).catch(() => null);
      res.set('Cache-Control', 'no-store');
      return res.json({
        success: true,
        patient: !!req.session?.userId && req.session.userId === as.userId,
        owner: !!remembered && remembered === as.userId,
        guest,
        emailInPerson: userDoc?.visitorEmailInPerson === true
      });
    } catch (e) {
      return res.status(500).json({ success: false, error: 'FAILED' });
    }
  });

  // The visitor's email, before anything is sent (Phone_First_Setup.md
  // §6.10, V3). The browser's request key, proved by a signature on the call
  // that names it, is given a client instance with the verified email, as
  // the email step after a request gives one (instances.js): its first
  // request is then from a verified email with no interaction, and the
  // patient's answer can't overtake the check (issue 109 of the test log).
  const IDENTIFY_TTL_MS = 15 * 60 * 1000;
  const identifying = new Map(); // `${asId} ${thumbprint}` → { token, name, expiresAt }
  const provenKeyOf = (req) => {
    const jwk = req.body?.key;
    if (!isAcceptableClientKey(jwk)) throw new GnapError('invalid_client', 'The request key is needed', 400);
    const key = publicJwk(jwk);
    return { key, thumbprint: checkSignature(req, key).thumbprint };
  };
  app.post('/gnap/as/:asId/identify', async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const as = await liveAs(req.params.asId);
      if (!as) return next();
      if (rateLimited(req.ip || 'unknown')) throw new GnapError('too_many_attempts', 'Too many requests', 429);
      const { thumbprint } = provenKeyOf(req);
      const name = String(req.body?.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
      const email = String(req.body?.email || '').trim();
      for (const [k, v] of identifying) if (v.expiresAt < now()) identifying.delete(k);
      const slot = `${req.params.asId} ${thumbprint}`;
      if (emailVerification.bypassesVerification(email)) {
        const v = emailVerification.issueVerified(email);
        identifying.set(slot, { token: v.token, name, expiresAt: now() + IDENTIFY_TTL_MS });
        return res.json({ success: true, autoVerified: true });
      }
      const r = emailVerification.issueCode(email, identifying.get(slot)?.token);
      if (r.error) return res.status(r.error === 'RATE_LIMITED' ? 429 : 400).json({ success: false, error: r.error });
      identifying.set(slot, { token: r.token, name, expiresAt: now() + IDENTIFY_TTL_MS });
      // As at the email step: false only when delivery is off (local development).
      const sent = await sendEmail(r.email, 'Your MAIA verification code',
        `Your MAIA email verification code is ${r.code}. It expires in 10 minutes.\n\nIf you didn't request this, you can ignore this message.`);
      return res.json({ success: true, sent: !!sent, ...(sent ? {} : { devCode: r.code }) });
    } catch (e) {
      if (e instanceof GnapError) return fail(res, e);
      return res.status(500).json({ success: false, error: 'SEND_FAILED' });
    }
  });
  app.post('/gnap/as/:asId/identify/verify', async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const as = await liveAs(req.params.asId);
      if (!as) return next();
      const { key, thumbprint } = provenKeyOf(req);
      const slot = `${req.params.asId} ${thumbprint}`;
      const entry = identifying.get(slot);
      if (!entry || entry.expiresAt < now()) return res.status(400).json({ success: false, error: 'NO_PENDING' });
      let email = null;
      const status = emailVerification.statusOf(entry.token);
      if (status.verified) email = status.email;
      else {
        const r = emailVerification.checkCode(entry.token, req.body?.code);
        if (r.error) return res.status(r.error === 'TOO_MANY_ATTEMPTS' ? 429 : 400).json({ success: false, error: r.error });
        email = r.email;
      }
      identifying.delete(slot);
      const id = await registerInstance(cloudant, {
        userId: as.userId, asId: req.params.asId, clientKey: key, keyThumbprint: thumbprint, email, displayName: entry.name
      }, now());
      log('gnap_visitor_identified', { userId: as.userId, instance: id });
      return res.json({ success: true, instance_id: id, displayName: entry.name });
    } catch (e) {
      if (e instanceof GnapError) return fail(res, e);
      return res.status(500).json({ success: false, error: 'VERIFY_FAILED' });
    }
  });

  // A requester's own words → the request they could send (spec §3.2.2).
  // The drafter is given the words and the vocabulary, never this patient's
  // records, rules or categories, so the reply says nothing about them: it
  // is the same at every patient's address. Nothing is sent or recorded;
  // the requester sends the request themselves. The words are not logged.
  app.post('/gnap/as/:asId/draft', async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const as = await getDoc(cloudant, `as_${req.params.asId}`);
      if (!as || as.retired) return next(); // the same 404 as any other path
      if (draftLimited(req.ip || 'unknown')) throw new GnapError('too_many_attempts', 'Too many requests', 429);
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      if (!text || text.length > MAX_WORDS) throw new GnapError('invalid_request', `text must be 1 to ${MAX_WORDS} characters`);
      // toMaia: the requester chose Ask MAIA, so a question that names no category is asked of the whole picture (draft.js).
      const d = await drafter({ text, toMaia: req.body?.toMaia === true });
      log('gnap_draft', { drafted: !!d.ok, by: d.by || null, model: d.model || null });
      res.set('Cache-Control', 'no-store');
      return res.json(d.ok ? { draft: d.draft, words: d.words, by: d.by } : { draft: null, reason: d.reason });
    } catch (e) {
      return fail(res, e);
    }
  });

  app.post('/gnap/as/:asId', async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const as = await getDoc(cloudant, `as_${req.params.asId}`);
      if (!as || as.retired) return next(); // the same 404 as any other path
      if ((req.rawBody || Buffer.alloc(0)).length > MAX_BODY) throw new GnapError('invalid_request', 'Request too large', 413);
      if (rateLimited(req.ip || 'unknown')) throw new GnapError('too_many_attempts', 'Too many requests', 429);
      const parsed = parseGrantRequest(req.body);
      // A returning client: its key and verified email come from the
      // instance it was given (§10.6), and it is judged at verified-email.
      const inst = parsed.clientInstance ? await resolveInstance(cloudant, req.params.asId, parsed.clientInstance, now()) : null;
      if (inst && inst.userId !== as.userId) throw new GnapError('invalid_client', 'Unknown client instance', 401);
      // Someone the patient invited (invitations.js): only while the invitation stands.
      const invited = inst?.invited && await invitationStands(cloudant, inst.invited.invitationId) ? inst.invited : null;
      if (inst?.invited && !invited) throw new GnapError('invalid_client', 'Unknown client instance', 401);
      const clientKey = inst ? inst.clientKey : parsed.clientKey;
      const sig = checkSignature(req, clientKey);
      if (isAddAccess(parsed.access)) {
        if (!isFeatureEnabled('documents-in')) throw new GnapError('invalid_request', 'Adding documents is not available here');
        // Adding always needs a verified email (D15): a new sender verifies one.
        if (!inst && !parsed.interact) throw new GnapError('invalid_request', 'Adding a document needs a verified email: include interact');
      }
      if (isAskAccess(parsed.access) && !canAnswer()) throw new GnapError('invalid_request', 'Questions are not answered here');
      const userDoc = await cloudant.getDocument(USERS_DB, as.userId).catch(() => null);
      if (!userDoc) return next();
      // At most MAX_PENDING_PER_AS new requests to one address a day.
      const dayAgo = now() - 24 * 60 * 60 * 1000;
      if ((as.grants || []).filter((e) => Date.parse(e.at) > dayAgo).length >= MAX_PENDING_PER_AS) {
        throw new GnapError('too_many_attempts', 'Too many requests to this address today', 429);
      }

      const handle = newHandle();
      const createdAt = new Date(now()).toISOString();
      const grant = {
        _id: `gr_${handle}`, type: 'gnap_grant', route: 'direct', userId: as.userId, asId: req.params.asId,
        clientKey, keyThumbprint: sig.thumbprint, displayName: inst ? inst.displayName : parsed.displayName,
        message: parsed.message, access: parsed.access, origin: parsed.origin,
        ...(parsed.thread ? { thread: parsed.thread } : {}),
        ...(parsed.spoken ? { spoken: parsed.spoken } : {}),
        // "I'm with the patient" (§6.10, V2): their own word, which only the patient's Let them in checks.
        ...(parsed.withPatient && !invited ? { withPatient: true } : {}),
        policyRequest: toPolicyRequest(parsed.access, { verifiedEmail: !!inst && !invited, thumbprint: sig.thumbprint, invitee: invited?.subject || null }),
        requester: invited ? { email: null, emailVerified: false, invited: true }
          : inst ? { email: inst.email, emailVerified: true } : { email: null, emailVerified: false },
        ...(invited ? { invited: { subject: invited.subject, invitationId: invited.invitationId } } : {}),
        ...(inst ? { instanceId: inst._id.slice(3), recognized: true } : {}),
        state: 'pending', decision: null, silent: false, asRequestId: null,
        continueTokenHash: null, polls: 0, nextPollAt: 0,
        interact: null, rsHandle: newHandle(), tokenIds: [],
        createdAt, expiresAt: new Date(now() + GRANT_TTL_MS).toISOString()
      };
      let extra = {};
      if (parsed.interact) {
        const ix = newHandle();
        // A recognized requester comes here only to attach credits: their
        // email is already verified.
        grant.interact = { ix, finish: parsed.interact.finish, serverNonce: randomBytes(12).toString('base64url'), ref: null, verifiedAt: inst ? createdAt : null };
        await saveNew({ _id: `ix_${ix}`, type: 'gnap_ix', grant: handle });
        extra = { interact: { redirect: `${base()}/gnap/interact/${ix}`, ...(parsed.interact.finish ? { finish: grant.interact.serverNonce } : {}) } };
      }
      await saveNew(grant);
      await saveNew({ _id: `rs_${grant.rsHandle}`, type: 'gnap_rs', grant: handle });
      // Kept for rotation (every direct grant stops) and the daily cap;
      // grants older than their 30-day life are dropped from the list.
      await updateDoc(cloudant, as._id, (a) => {
        const cutoff = now() - GRANT_TTL_MS;
        a.grants = [...(a.grants || []).filter((e) => Date.parse(e.at) > cutoff), { h: handle, at: createdAt }];
        return true;
      });
      log('gnap_grant_received', {
        grant: handle, userId: as.userId, purpose: parsed.access.purpose,
        ...(isCategoryAccess(parsed.access) ? { datatypes: parsed.access.datatypes, action: parsed.access.actions[0] } : { datatype: parsed.access.datatypes[0] })
      });

      // A verified email may change the outcome: with an interaction pending,
      // an allow for an unverified requester still answers at once.
      const out = await decideAndRespond(grant, userDoc, { first: true, extra });
      // Sent from what the clinician said: the suggestion under that statement is spent (both phones see it go).
      if (grant.spoken) {
        await markSpokenRequest(cloudant, { userId: as.userId, thread: grant.thread, statement: grant.spoken, rowId: `asreq_gnap_${handle}`, subject: grant.invited?.subject || null })
          .catch((e) => console.warn('[gnap] spoken statement not marked:', e?.message || e));
      }
      return res.status(out.status).json(out.body);
    } catch (e) {
      return fail(res, e);
    }
  });

  // ── Continue and cancel ────────────────────────────────────────────────

  const loadGrantForClient = async (req) => {
    const grant = await getDoc(cloudant, `gr_${req.params.grant}`);
    if (!grant) throw new GnapError('invalid_continuation', 'Unknown grant', 404);
    const token = presentedToken(req);
    if (!token || !grant.continueTokenHash || hashToken(token) !== grant.continueTokenHash) {
      throw new GnapError('invalid_continuation', 'Invalid continuation token', 401);
    }
    checkSignature(req, grant.clientKey);
    if (Date.parse(grant.expiresAt) < now()) throw new GnapError('invalid_continuation', 'The grant expired', 400);
    return grant;
  };

  app.post('/gnap/continue/:grant', async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const grant = await loadGrantForClient(req);
      const interactRef = typeof req.body?.interact_ref === 'string' ? req.body.interact_ref : null;
      if (interactRef && (!grant.interact?.ref || interactRef !== grant.interact.ref)) {
        throw new GnapError('invalid_interaction', 'Unknown interaction reference');
      }
      // After an interaction the client may continue at once; otherwise it
      // must respect the wait it was given while the grant is pending. Once
      // the patient has decided, it may continue at once (its phone is told).
      if (!interactRef && grant.state === 'pending' && now() < (grant.nextPollAt || 0)) {
        throw new GnapError('too_fast', 'Continue after the wait you were given');
      }
      const userDoc = await cloudant.getDocument(USERS_DB, grant.userId).catch(() => null);
      if (!userDoc || grant.state === 'canceled') throw new GnapError('invalid_continuation', 'The grant is no longer available');
      // The instance_id this client may present next time (§10.6).
      const inst = grant.instanceId ? { instance_id: grant.instanceId } : {};
      if (grant.state === 'approved') return res.json({ ...(await tokenResponse(grant)), ...inst });
      if (grant.state === 'denied') {
        const out = await deniedResponse(grant);
        return res.status(out.status).json(out.body);
      }
      if (grant.state !== 'pending') throw new GnapError('invalid_continuation', 'The grant is finished');
      if (grant.silent) return res.json({ ...(await waitResponse(grant)), ...inst });
      const out = await decideAndRespond(grant, userDoc);
      return res.status(out.status).json(out.status === 200 ? { ...out.body, ...inst } : out.body);
    } catch (e) {
      return fail(res, e);
    }
  });

  app.delete('/gnap/continue/:grant', async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const grant = await loadGrantForClient(req);
      await updateDoc(cloudant, grant._id, (g) => { g.state = 'canceled'; g.continueTokenHash = null; return true; });
      await settleGrantPayment(cloudant, grant._id.slice(3), 'withdrawn');
      if (grant.asRequestId) {
        try {
          const r = await cloudant.getDocument(AS_REQUESTS_DB, grant.asRequestId);
          if (r && r.status === 'pending') { r.status = 'withdrawn'; r.withdrawnAt = new Date(now()).toISOString(); await cloudant.saveDocument(AS_REQUESTS_DB, r); }
        } catch { /* the record stays as it was */ }
      }
      return res.status(204).end();
    } catch (e) {
      return fail(res, e);
    }
  });

  // ── Interaction: the requester verifies an email ───────────────────────

  /**
   * The interaction and its grant while it can still be used: pending; or,
   * for the email step itself (`answered`), also once the patient has
   * answered. Verifying then still records who asked and recognizes them
   * next time; the answer stays as the patient gave it (issue 109 of the
   * test log, Phone_First_Setup.md §6.10). `closed` is a grant that exists
   * but was declined, withdrawn or expired.
   */
  const loadInteraction = async (ix, { answered = false } = {}) => {
    const link = await getDoc(cloudant, `ix_${ix}`);
    const grant = link ? await getDoc(cloudant, `gr_${link.grant}`) : null;
    if (!grant || grant.interact?.ix !== ix) return null;
    const usable = Date.parse(grant.expiresAt) >= now() && (grant.state === 'pending' || (answered && grant.state === 'approved'));
    return usable ? { link, grant } : { closed: true, grant };
  };
  const CLOSED_TEXT = CLOSED_PAGE_TEXT;

  app.get('/gnap/interact/:ix', async (req, res, next) => {
    if (!on()) return next();
    const found = await loadInteraction(req.params.ix, { answered: true });
    if (!found) return next();
    if (found.closed) return res.set('Cache-Control', 'no-store').type('html').send(closedInteractionPage(CLOSED_TEXT));
    const { grant } = found;
    const adding = isAddAccess(grant.access);
    const what = adding ? (KIND_WORDS[grant.access.document?.kind] || 'a document')
      : isCategoryAccess(grant.access) ? requestWords({ ...grant.access, ask: isAskAccess(grant.access) })
        : (SCOPE_WORDS[grant.access.datatypes[0]] || grant.access.datatypes[0]);
    res.set('Cache-Control', 'no-store');
    res.type('html').send(interactionPage({ what, purpose: grant.access.purpose, verified: !!grant.interact.verifiedAt, adding }));
  });

  app.post('/gnap/interact/:ix/code', async (req, res, next) => {
    if (!on()) return next();
    try {
      const found = await loadInteraction(req.params.ix, { answered: true });
      if (!found) return next();
      if (found.closed) return res.status(409).json({ success: false, error: 'CLOSED' });
      const email = String(req.body?.email || '').trim();
      if (emailVerification.bypassesVerification(email)) {
        const v = emailVerification.issueVerified(email);
        await updateDoc(cloudant, found.link._id, (l) => { l.emailToken = v.token; return true; });
        return res.json({ success: true, autoVerified: true });
      }
      const r = emailVerification.issueCode(email, found.link.emailToken);
      if (r.error) return res.status(r.error === 'RATE_LIMITED' ? 429 : 400).json({ success: false, error: r.error });
      await updateDoc(cloudant, found.link._id, (l) => { l.emailToken = r.token; return true; });
      // sendEmail answers false only when delivery is switched off (local
      // development); then the page shows the code. A failed send throws
      // (below): the code must never reach the page on a real host.
      const sent = await sendEmail(r.email, 'Your MAIA verification code',
        `Your MAIA email verification code is ${r.code}. It expires in 10 minutes.\n\nIf you didn't request this, you can ignore this message.`);
      return res.json({ success: true, sent: !!sent, ...(sent ? {} : { devCode: r.code }) });
    } catch (e) {
      return res.status(500).json({ success: false, error: 'SEND_FAILED' });
    }
  });

  /** Back to the client: the interaction reference and the §4.2.3 hash,
   *  by redirect (the page follows it) or by push. */
  const finishInteraction = async (grantId) => {
    const ref = newHandle();
    const grant = await updateDoc(cloudant, grantId, (g) => { g.interact = { ...g.interact, ref }; return true; });
    log('gnap_interaction_finished', { grant: grant._id.slice(3), userId: grant.userId });
    const finish = grant.interact.finish;
    if (!finish) return { success: true, done: true };
    const hash = interactionHash(finish.nonce, grant.interact.serverNonce, ref, `${base()}/gnap/as/${grant.asId}`);
    if (finish.method === 'redirect') {
      const u = new URL(finish.uri);
      u.searchParams.set('hash', hash);
      u.searchParams.set('interact_ref', ref);
      return { success: true, done: true, redirect: u.toString() };
    }
    try {
      await fetch(finish.uri, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ hash, interact_ref: ref })
      });
    } catch { /* the client can still continue by polling */ }
    return { success: true, done: true };
  };

  app.post('/gnap/interact/:ix/verify', async (req, res, next) => {
    if (!on()) return next();
    try {
      const found = await loadInteraction(req.params.ix, { answered: true });
      if (!found) return next();
      if (found.closed) return res.status(409).json({ success: false, error: 'CLOSED' });
      const answered = found.grant.state !== 'pending';
      const token = found.link.emailToken;
      let email = null;
      const status = emailVerification.statusOf(token);
      if (status.verified) email = status.email;
      else {
        const r = emailVerification.checkCode(token, req.body?.code);
        if (r.error) return res.status(r.error === 'TOO_MANY_ATTEMPTS' ? 429 : 400).json({ success: false, error: r.error });
        email = r.email;
      }
      const grant = await updateDoc(cloudant, found.grant._id, (g) => {
        g.requester = { email, emailVerified: true };
        g.policyRequest = { ...g.policyRequest, signature: 'verified-email' };
        g.interact = { ...g.interact, verifiedAt: new Date(now()).toISOString() };
        return true;
      });
      // Recognized next time, without a code (§10.6).
      await issueInstance(cloudant, grant, now());
      if (answered) {
        // Already answered: the patient's list shows who asked, and the answer stands.
        const row = grant.asRequestId ? await cloudant.getDocument(AS_REQUESTS_DB, grant.asRequestId).catch(() => null) : null;
        if (row?.status) await recordRequest(grant, row.status);
        return res.json(await finishInteraction(grant._id));
      }
      if (grant.asRequestId) await recordRequest(grant, 'pending');
      // Credits held here for this email may go with the request.
      const credits = await creditsFor(cloudant, email);
      if (credits.balance > 0) return res.json({ success: true, verified: true, credits });
      return res.json(await finishInteraction(grant._id));
    } catch (e) {
      return res.status(500).json({ success: false, error: 'VERIFY_FAILED' });
    }
  });

  app.get('/gnap/interact/:ix/credits', async (req, res, next) => {
    if (!on()) return next();
    const found = await loadInteraction(req.params.ix);
    if (!found || found.closed) return next();
    const r = found.grant.requester;
    if (!r?.emailVerified) return res.status(403).json({ success: false, error: 'EMAIL_NOT_VERIFIED' });
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, credits: await creditsFor(cloudant, r.email) });
  });

  app.post('/gnap/interact/:ix/finish', async (req, res, next) => {
    if (!on()) return next();
    try {
      const found = await loadInteraction(req.params.ix);
      if (!found || found.closed) return next();
      if (!found.grant.requester?.emailVerified) return res.status(403).json({ success: false, error: 'EMAIL_NOT_VERIFIED' });
      const payment = typeof req.body?.payment === 'string' && req.body.payment ? req.body.payment : null;
      if (payment) {
        const r = await attachPayment(cloudant, found.grant._id.slice(3), payment);
        if (!r.ok) return res.status(r.error === 'NOT_ENOUGH_CREDITS' ? 402 : 400).json({ success: false, error: r.error });
        const grant = await getDoc(cloudant, found.grant._id);
        if (grant.asRequestId) await recordRequest(grant, 'pending');
        log('gnap_payment_attached', { grant: grant._id.slice(3), userId: grant.userId, payment });
      }
      return res.json(await finishInteraction(found.grant._id));
    } catch (e) {
      return res.status(500).json({ success: false, error: 'FINISH_FAILED' });
    }
  });

  // ── Token management and the resource server ───────────────────────────

  app.delete('/gnap/token/:tok', async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const tm = await getDoc(cloudant, `tm_${req.params.tok}`);
      const tok = tm ? await getDoc(cloudant, tm.tokenId) : null;
      const presented = presentedToken(req);
      if (!tok || !presented || hashToken(presented) !== tok.manageTokenHash) {
        throw new GnapError('invalid_request', 'Invalid management token', 401);
      }
      checkSignature(req, tok.clientKey);
      await updateDoc(cloudant, tok._id, (t) => { t.revoked = true; t.revokedAt = new Date(now()).toISOString(); return true; });
      log('gnap_token_revoked', { grant: tok.grant, userId: tok.userId, by: 'client' });
      return res.status(204).end();
    } catch (e) {
      return fail(res, e);
    }
  });

  app.options('/gnap/*', (req, res, next) => {
    if (!on()) return next();
    cors(res);
    res.status(204).end();
  });

  /**
   * A request that names record categories, at the resource server (the
   * token, the signature and the patient's current rules are already
   * checked). The form, the period and the question are the grant's: the
   * requester chooses none of them here. A question gets its answer and
   * never the records (a rule about questions does not cover reading).
   */
  const sendCategories = async (req, res, tok, grant, userDoc) => {
    const access = grant.access;
    const asking = isAskAccess(access);
    const one = typeof req.query.datatype === 'string' ? req.query.datatype : null;
    if (one && (asking || !tok.datatypes.includes(one))) throw new GnapError('insufficient_access', 'Outside the granted access', 403);
    const form = answerForm(userDoc, grant);
    // A rule that lets this requester ask anything: the answer is drawn from the whole record.
    const anything = asking && asksAnything(userDoc, grant);
    const { parts, unavailable } = anything ? { parts: [], unavailable: [] } : await readDatatypes({
      store: recordStore, userDoc, datatypes: one ? [one] : tok.datatypes, period: access.period || null, form
    });
    if (!parts.length && !anything) throw new GnapError('not_available', 'Nothing to share yet', 404);
    const common = {
      form, ...(access.period ? { period: access.period } : {}), unavailable, retrievedAt: new Date(now()).toISOString()
    };
    res.set('Cache-Control', 'no-store');
    if (!asking) {
      log('gnap_rs_read', { grant: tok.grant, userId: tok.userId, datatypes: parts.map((p) => p.datatype), form });
      return res.json({
        type: 'records',
        records: parts.map(({ form: _form, ...p }) => p),
        ...common, attribution: ATTRIBUTION[form], ...entriesOf(grant)
      });
    }

    // One answer per grant and form, kept in memory for the token's hour
    // and never written down. A slow answer is collected on a later read.
    for (const [h, j] of answerJobs) if (now() - j.at > TOKEN_TTL_S * 1000) answerJobs.delete(h);
    let job = answerJobs.get(tok.grant);
    if (job && (job.form !== form || job.whole !== anything || job.state === 'failed')) job = null;
    if (!job) {
      if (!(anything ? canAskPrivately() : canAnswer())) throw new GnapError('not_available', 'Questions are not answered here', 503);
      if ((grant.answerCalls || 0) >= MAX_ANSWER_CALLS) throw new GnapError('too_many_attempts', 'This question was already answered', 429);
      await updateDoc(cloudant, grant._id, (g) => { g.answerCalls = (g.answerCalls || 0) + 1; return true; });
      // What the answer rests on is what the model was given, not a later read.
      const started = {
        form, whole: anything, state: 'running', result: null, at: now(), unavailable,
        basedOn: anything ? WHOLE_RECORD : parts.map((p) => ({ datatype: p.datatype, label: p.label, count: p.count }))
      };
      started.promise = Promise.resolve()
        .then(() => (anything ? wholeRecordAnswer(userDoc, grant, form) : answerer({ userDoc, question: access.question, purpose: access.purpose, parts, form })))
        .then((r) => {
          started.result = r; started.state = 'done';
          publishChange(tok.userId, { id: `asreq_gnap_${tok.grant}`, subject: grant.invited?.subject || null });
          log('gnap_answer', { grant: tok.grant, userId: tok.userId, datatypes: anything ? ['everything'] : parts.map((p) => p.datatype), form, model: r.model, truncated: !!r.truncated });
        }, (e) => {
          started.state = 'failed';
          publishChange(tok.userId, { id: `asreq_gnap_${tok.grant}`, subject: grant.invited?.subject || null });
          console.warn('[gnap] answer failed:', e?.message || e);
        });
      answerJobs.set(tok.grant, started);
      job = started;
    }
    let timer;
    await Promise.race([job.promise, new Promise((resolve) => { timer = setTimeout(resolve, answerWaitMs); })]);
    clearTimeout(timer);
    if (job.state === 'running') {
      res.set('Retry-After', String(ANSWER_RETRY_S));
      return res.status(202).json({ status: 'preparing', wait: ANSWER_RETRY_S });
    }
    if (job.state === 'failed') throw new GnapError('not_available', 'The answer could not be prepared; try again', 503);
    return res.json({
      type: 'answer', question: access.question, answer: job.result.text, basedOn: job.basedOn,
      ...common, unavailable: job.unavailable, truncated: !!job.result.truncated, model: job.result.model,
      attribution: ATTRIBUTION[form] + (job.whole ? WHOLE_RECORD_NOTE : ANSWER_NOTE), ...entriesOf(grant)
    });
  };

  /**
   * A question from a requester a rule lets ask anything (v5): the
   * patient's own private AI answers from the whole record, told who is
   * asking (private-ask.js, audience 'requester'), and names are replaced
   * unless this requester may have real ones.
   */
  const wholeRecordAnswer = async (userDoc, grant, form) => {
    const r = await privateAsk({ userDoc, question: grant.access.question, audience: 'requester', requester: grant.displayName || '' });
    const text = form === 'identified' ? r.text : applyPseudonymMapping(releaseMapping(userDoc, r.text), r.text);
    return { text, model: r.model, truncated: false };
  };

  app.get('/gnap/rs/:res', async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const presented = presentedToken(req);
      const tok = presented ? await getDoc(cloudant, `tok_${hashToken(presented)}`) : null;
      if (!tok || tok.revoked || tok.rsHandle !== req.params.res || Date.parse(tok.expiresAt) < now()) {
        throw new GnapError('invalid_token', 'Invalid token', 401);
      }
      checkSignature(req, tok.clientKey);
      const requested = typeof req.query.datatype === 'string' ? req.query.datatype : tok.datatype;
      if (!tok.datatypes && !scopeCovers(tok.datatype, requested)) throw new GnapError('insufficient_access', 'Outside the granted access', 403);
      const grant = await getDoc(cloudant, `gr_${tok.grant}`);
      const userDoc = await cloudant.getDocument(USERS_DB, tok.userId).catch(() => null);
      if (!grant || !userDoc || !mayStillRead(userDoc, grant)) throw new GnapError('insufficient_access', 'No longer shared', 403);
      // A withdrawn invitation stops the next read (spec §1.2, Profile A).
      if (grant.invited && !(await invitationStands(cloudant, grant.invited.invitationId))) throw new GnapError('insufficient_access', 'No longer shared', 403);
      // The patient answered in their own words: that is all this grant reads.
      if (grant.replyOnly) {
        log('gnap_rs_read', { grant: tok.grant, userId: tok.userId, ownWords: true });
        res.set('Cache-Control', 'no-store');
        return res.json({ type: 'reply', ...entriesOf(grant), retrievedAt: new Date(now()).toISOString(), attribution: entriesNote(grant) });
      }
      if (tok.datatypes) return await sendCategories(req, res, tok, grant, userDoc);
      const artifact = artifactFor(userDoc, requested);
      if (!artifact) throw new GnapError('not_available', 'Nothing to share yet', 404);
      log('gnap_rs_read', { grant: tok.grant, userId: tok.userId, datatype: requested });
      res.set('Cache-Control', 'no-store');
      return res.json({
        datatype: artifact.datatype,
        text: artifact.text,
        retrievedAt: new Date(now()).toISOString(),
        attribution: "Released by the patient's MAIA under the patient's sharing rules. Names are replaced with made-up ones.",
        ...entriesOf(grant)
      });
    } catch (e) {
      return fail(res, e);
    }
  });

  // ── Adding a document (§10.12) ─────────────────────────────────────────

  // The upload's exact bytes: signed over (Content-Digest), checked against
  // the descriptor, sealed, and dropped. Never parsed, rendered or logged.
  const rawDocument = express.raw({ type: () => true, limit: MAX_DOCUMENT_BYTES + 1024 });
  const readDocumentBody = (req, res, next) => {
    if (!on()) return next();
    rawDocument(req, res, (err) => {
      if (!err) return next();
      cors(res);
      return res.status(413).json({ error: { code: 'invalid_request', description: 'The document is too large' } });
    });
  };

  app.put('/gnap/rs/:res', readDocumentBody, async (req, res, next) => {
    if (!on()) return next();
    cors(res);
    try {
      const presented = presentedToken(req);
      const tok = presented ? await getDoc(cloudant, `tok_${hashToken(presented)}`) : null;
      if (!tok || tok.revoked || tok.rsHandle !== req.params.res || Date.parse(tok.expiresAt) < now() || !['add', 'offer'].includes(tok.kind)) {
        throw new GnapError('invalid_token', 'Invalid token', 401);
      }
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      req.rawBody = body;
      checkSignature(req, tok.clientKey);
      if (tok.usedAt) throw new GnapError('invalid_token', 'This token was already used', 401);
      const desc = tok.document;
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (type !== desc.mediaType || body.length !== desc.size || sha256Hex(body) !== desc.sha256 || !matchesDeclaredType(body, desc.mediaType)) {
        throw new GnapError('invalid_request', 'The document is not the one described in the request');
      }
      // Single use: the first upload claims the token.
      let claimed = false;
      await updateDoc(cloudant, tok._id, (t) => {
        if (t.usedAt) return false;
        t.usedAt = new Date(now()).toISOString();
        claimed = true;
        return true;
      });
      if (!claimed) throw new GnapError('invalid_token', 'This token was already used', 401);
      const grant = await getDoc(cloudant, `gr_${tok.grant}`);
      const userDoc = await cloudant.getDocument(USERS_DB, tok.userId).catch(() => null);
      if (!grant || !userDoc || grant.state === 'canceled') throw new GnapError('insufficient_access', 'Not accepted', 403);
      if (!hasFolderKey(userDoc)) throw new GnapError('not_available', 'This person can’t receive documents right now', 409);
      const verdict = uploadVerdict(userDoc, grant, tok.kind);
      if (verdict === 'refuse') throw new GnapError('insufficient_access', 'Not accepted', 403);
      const cap = capExceeded(await requestsOf(userDoc.userId), { size: desc.size, senderEmail: grant.requester?.email, now: now() });
      if (cap) throw new GnapError('too_many_attempts', cap, 429);

      const holdId = newHandle();
      const holdKey = holdKeyFor(userDoc.userId, holdId);
      await holds.put(holdKey, JSON.stringify(sealDocument(userDoc.folderKeyJwk, body)));
      const at = new Date(now()).toISOString();
      const accepted = verdict === 'accept';
      const asRequestId = await recordRequest(grant, accepted ? 'accepted' : 'pending', {
        ...(accepted ? { autonomous: true, decidedAt: at } : {}),
        document: { state: accepted ? 'accepted' : 'held', holdId, holdKey, heldAt: at, ...(accepted ? { acceptedAt: at } : {}) }
      });
      await updateDoc(cloudant, grant._id, (g) => { g.uploadedAt = at; g.asRequestId = asRequestId; return true; });
      if (accepted) {
        await settleGrantPayment(cloudant, tok.grant, 'accepted');
        void tell.shared(userDoc, asRequestId);
      } else {
        void tell.ask(userDoc);
      }
      log('gnap_document_received', { grant: tok.grant, userId: tok.userId, kind: desc.kind, size: desc.size, outcome: accepted ? 'accepted' : 'held' });
      return res.status(201).json({ status: accepted ? 'accepted' : 'held' });
    } catch (e) {
      return fail(res, e);
    }
  });

  /**
   * The patient decides a held document in their requests list. Accept →
   * it waits to be written to Received/ in the folder; Decline or Ignore →
   * the hold is deleted. A verified sender hears Accept or Decline (no
   * PHI, not even the title — I-31); Ignore says nothing (I-29).
   */
  /**
   * Why a waiting request was not answered by a rule, and what the patient
   * can do about it (policy-explain.js), from the patient's rules as they
   * are now. For the patient only: the requester is never told any of it
   * (I-4). Null when the request is not waiting for the patient.
   */
  const explainRequest = async (reqDoc, userDoc) => {
    if (!reqDoc?.gnapGrant || reqDoc.status !== 'pending' || reqDoc.document) return null;
    const grant = await getDoc(cloudant, `gr_${reqDoc.gnapGrant}`);
    if (!grant?.policyRequest || grant.state !== 'pending') return null;
    const x = explainDecision(userDoc?.sharingPolicies || [], grant.policyRequest, evaluationOptionsFor(userDoc), {
      requester: reqDoc.fromAlias || reqDoc.requester?.name || '', group: reqDoc.groupName || ''
    });
    const reasons = [...x.reasons];
    const missing = Array.isArray(grant.unavailable) ? grant.unavailable : [];
    if (missing.length) {
      reasons.push({
        code: 'nothing-on-file',
        sentence: `You have no ${listWords(missing.map(datatypeLabel))} on file, so there is nothing to share for ${missing.length > 1 ? 'them' : 'it'}.`
      });
    } else if (x.outcome === 'allow') {
      // A rule added after the request arrived: the request still waits.
      reasons.push({ code: 'arrived-first', sentence: 'Your rules would share this now, but it arrived before they did, so it waits for you.' });
    }
    // A rule for categories with nothing on file would change nothing now,
    // and sharing once already shares just what there is.
    let options = x.options.filter((o) => o.kind !== 'rule' || o.anything || (o.card?.elements?.categories || [o.card?.elements?.scope]).some((s) => !missing.includes(s)));
    // Letting them ask anything is offered only beside a rule that would share something now.
    if (!options.some((o) => o.kind === 'rule' && !o.anything)) options = options.filter((o) => !o.anything);
    if (missing.length && !options.some((o) => o.kind === 'rule')) options = options.filter((o) => o.kind !== 'less');
    // The patient can always decide this one by hand.
    if (!options.some((o) => o.kind === 'once')) options.unshift({ kind: 'once', label: isAskAccess(grant.access) ? 'Answer once' : 'Share once' });
    return { reasons, options };
  };

  /**
   * What the requester's own screen shows for a request, told to the
   * patient (the Workbook's Mobile Preview): the state as the requester is
   * told it, and what a read returns now. A request the patient ignored, or
   * one a rule declined silently, still looks like waiting to them (I-29),
   * and `silent` says so. Nothing here is logged as a requester's read, and
   * an answer is shown only while this server still holds it in memory
   * (answers are never written down).
   */
  const requesterView = async (reqDoc, userDoc) => {
    if (!reqDoc?.gnapGrant) return null;
    const grant = await getDoc(cloudant, `gr_${reqDoc.gnapGrant}`);
    const view = await viewOf(reqDoc, userDoc, grant);
    // What the patient wrote travels with whatever else is read.
    if (view.state === 'ready' && view.response && view.response.type !== 'reply') view.response = { ...view.response, ...entriesOf(grant) };
    return view;
  };
  const viewOf = async (reqDoc, userDoc, grant) => {
    const status = reqDoc.status;
    const silent = status === 'blocked' || (status === 'declined' && !!grant?.silent);
    const state = status === 'pending' || silent ? 'waiting'
      : status === 'accepted' ? 'ready'
        : status === 'declined' ? 'declined'
          : status === 'stopped' ? 'stopped'
            : status === 'withdrawn' ? 'withdrawn' : 'expired';
    const view = { state, silent, response: null };
    if (state !== 'ready' || !grant || !userDoc) return view;
    if (reqDoc.document) return { ...view, response: { type: 'document-added', title: reqDoc.document.title || '' } };
    // Each read checks the patient's rules as they are now.
    if (!mayStillRead(userDoc, grant)) return { ...view, state: 'stopped' };
    if (grant.invited && !(await invitationStands(cloudant, grant.invited.invitationId))) return { ...view, state: 'stopped' };
    if (grant.replyOnly) return { ...view, response: { type: 'reply', ...entriesOf(grant), attribution: entriesNote(grant) } };

    const access = grant.access;
    if (!isCategoryAccess(access)) {
      const datatype = access.datatypes[0];
      const artifact = artifactFor(userDoc, datatype);
      return {
        ...view,
        response: datatype === 'notification-only' ? { type: 'notice' }
          : artifact ? { type: 'document', datatype, text: artifact.text, attribution: ATTRIBUTION.pseudonymized }
            : { type: 'nothing' }
      };
    }
    const form = answerForm(userDoc, grant);
    const anything = isAskAccess(access) && asksAnything(userDoc, grant);
    const { parts, unavailable } = anything ? { parts: [], unavailable: [] }
      : await readDatatypes({ store: recordStore, userDoc, datatypes: access.datatypes, period: access.period || null, form });
    if (!parts.length && !anything) return { ...view, response: { type: 'nothing' } };
    const common = { form, ...(access.period ? { period: access.period } : {}), unavailable };
    if (!isAskAccess(access)) {
      return { ...view, response: { type: 'records', records: parts.map(({ form: _form, ...p }) => p), ...common, attribution: ATTRIBUTION[form] } };
    }
    const job = answerJobs.get(reqDoc.gnapGrant);
    const held = job && job.form === form && !!job.whole === anything ? job : null;
    return {
      ...view,
      response: {
        type: 'answer', question: access.question, ...common,
        basedOn: held?.basedOn || (anything ? WHOLE_RECORD : parts.map((p) => ({ datatype: p.datatype, label: p.label, count: p.count }))),
        // collected: their device has asked for the answer. kept: this server still holds it.
        // failed: the last attempt to write it failed (their device's next read tries again).
        collected: (grant.answerCalls || 0) > 0,
        preparing: held?.state === 'running',
        failed: held?.state === 'failed',
        ...(held?.state === 'done'
          ? { kept: true, answer: held.result.text, model: held.result.model, attribution: ATTRIBUTION[form] + (held.whole ? WHOLE_RECORD_NOTE : ANSWER_NOTE) }
          : { kept: false })
      }
    };
  };

  /** The patient writes back in their own words (store.js addPatientEntry), on this router's clock. */
  const patientReply = (grantHandle, text, { thread = null } = {}) =>
    addPatientEntry(cloudant, grantHandle, { text, ...(thread ? { thread } : {}) }, { now: now() });

  /**
   * The patient asks their MAIA twin (spec §3.2.3, §3.2.4). The patient is
   * under the policy too: their own, which lets them read and ask about
   * everything. Their words become a request first, with the requester's
   * drafter. A read is answered with the records themselves, copied as a
   * requester with real names would receive them, and no model writes
   * anything. Only a question (or words that name nothing) goes to their own
   * private AI, as a private chat turn with their whole record
   * (private-ask.js), and its answer is marked as written by a model.
   * Nothing reaches the requester; the patient reads it, then shares it
   * (patientShare) or keeps it. `history` is this conversation's earlier
   * questions to the twin and their answers, `context` what the physician
   * said in it. Logged as a request is, decided by the patient's policy.
   * → { ok: true, records, unavailable, access } (copied from the records),
   *   { ok: true, text, model } (written by the model), or { ok: false,
   *   error }: NO_ANSWERS (no private AI on this server), NO_AGENT (the
   *   patient has none yet), ANSWER_FAILED
   */
  const patientAsk = async ({ userDoc, text, history = [], context = '' }) => {
    const drafted = typeof drafter === 'function' ? await drafter({ text, speaker: 'patient' }).catch(() => null) : null;
    const draft = drafted?.ok ? drafted.draft : null;
    const decided = { userId: userDoc.userId, decidedBy: 'owner', outcome: 'allow', draftedBy: drafted?.by || null };
    if (draft?.action === 'read') {
      const access = { action: 'read', datatypes: draft.datatypes, ...(draft.period ? { period: draft.period } : {}) };
      const { parts, unavailable } = await readDatatypes({ store: recordStore, userDoc, datatypes: draft.datatypes, period: draft.period || null, form: 'identified' });
      log('gnap_patient_asked', { ...decided, action: 'read', datatypes: draft.datatypes, answeredFrom: 'records' });
      return { ok: true, records: parts, unavailable, access };
    }
    if (!canAskPrivately()) return { ok: false, error: 'NO_ANSWERS' };
    try {
      const r = await privateAsk({ userDoc, question: text, history, context, audience: 'patient' });
      log('gnap_patient_asked', { ...decided, action: 'ask', datatypes: draft?.datatypes || [], answeredFrom: 'model', model: r.model });
      return { ok: true, text: r.text, model: r.model };
    } catch (e) {
      if (e?.code === 'NO_AGENT') return { ok: false, error: 'NO_AGENT' };
      console.warn('[gnap] twin answer failed:', e?.message || e);
      return { ok: false, error: 'ANSWER_FAILED' };
    }
  };

  /**
   * The three questions to ask (gnap/questions.js, Phone_First_Setup.md
   * §6.11): the patient's own private AI, asked one fixed question about a
   * conversation, as a private turn with their whole record. Not drafted
   * (it is always a question), nothing saved, nobody else told.
   * → { ok: true, text, model } or { ok: false, error } as patientAsk.
   */
  const patientQuestions = async ({ userDoc, context = '' }) => {
    if (!canAskPrivately()) return { ok: false, error: 'NO_ANSWERS' };
    try {
      const r = await privateAsk({ userDoc, question: THREE_QUESTIONS, context, audience: 'patient' });
      log('gnap_patient_asked', { userId: userDoc.userId, decidedBy: 'owner', outcome: 'allow', action: 'ask', answeredFrom: 'model', model: r.model, purpose: 'three-questions' });
      return { ok: true, text: r.text, model: r.model };
    } catch (e) {
      if (e?.code === 'NO_AGENT') return { ok: false, error: 'NO_AGENT' };
      console.warn('[gnap] three questions failed:', e?.message || e);
      return { ok: false, error: 'ANSWER_FAILED' };
    }
  };

  /**
   * Three questions to ask, from a guest's phone (Phone_First_Setup.md
   * §6.11): asked of the patient's private AI as a whole-record question of
   * a requester a rule lets ask anything (wholeRecordAnswer), told who asks
   * and about which conversation, with names replaced unless `form` says
   * real ones. The route checked the rule (grants.js askAnythingForm).
   */
  const guestQuestions = async ({ userDoc, context = '', requester = '', form = 'pseudonymized', subject = null }) => {
    if (!canAskPrivately()) return { ok: false, error: 'NO_ANSWERS' };
    try {
      const r = await privateAsk({ userDoc, question: THREE_QUESTIONS, context, audience: 'requester', requester });
      const text = form === 'identified' ? r.text : applyPseudonymMapping(releaseMapping(userDoc, r.text), r.text);
      log('gnap_guest_asked', { userId: userDoc.userId, subject, outcome: 'allow', action: 'ask', answeredFrom: 'model', form, model: r.model, purpose: 'three-questions' });
      return { ok: true, text, model: r.model };
    } catch (e) {
      if (e?.code === 'NO_AGENT') return { ok: false, error: 'NO_AGENT' };
      console.warn('[gnap] a guest\'s three questions failed:', e?.message || e);
      return { ok: false, error: 'ANSWER_FAILED' };
    }
  };

  /**
   * The patient shares what their twin answered them (patientAsk): the
   * question and the answer go on the request as the patient's own words do
   * (store.js addPatientEntry) and are kept with it, the answer with names
   * replaced unless the patient invited this requester. On a waiting request
   * that is the answer, as a reply is. Records the patient read (`access`)
   * are read again in the form this requester gets, from the same files; a
   * model's answer is marked as one (`generated` in what a read returns).
   * → addPatientEntry's result; its entry has the `answer` or `records`, and the `form`, sent.
   */
  const patientShare = async (grantHandle, { question, answer = '', access = null, thread = null }) => {
    const grant = await getDoc(cloudant, `gr_${grantHandle}`);
    const closed = await entryClosed(cloudant, grant, now());
    if (closed) return { ok: false, error: closed };
    const userDoc = await cloudant.getDocument(USERS_DB, grant.userId).catch(() => null);
    if (!userDoc) return { ok: false, error: 'NOT_OPEN' };
    const form = sharedTwinForm(grant);
    let shared;
    if (access?.action === 'read' && Array.isArray(access.datatypes)) {
      const { parts } = await readDatatypes({ store: recordStore, userDoc, datatypes: access.datatypes, period: access.period || null, form });
      shared = { records: parts };
    } else {
      shared = { answer: form === 'identified' ? answer : applyPseudonymMapping(releaseMapping(userDoc, answer), answer) };
    }
    const out = await addPatientEntry(cloudant, grantHandle, { kind: 'twin', question, ...shared, form, ...(thread ? { thread } : {}) }, { now: now() });
    if (out.ok) log('gnap_patient_shared', { grant: grantHandle, userId: grant.userId, form, decided: out.decided });
    return out;
  };

  const decideDocument = async (reqDoc, decision) => {
    if (reqDoc.status !== 'pending' || reqDoc.document?.state !== 'held') return { ok: false, error: 'NOT_WAITING' };
    const at = new Date(now()).toISOString();
    if (decision === 'accept') {
      reqDoc.status = 'accepted';
      reqDoc.document = { ...reqDoc.document, state: 'accepted', acceptedAt: at };
    } else {
      try { await holds.del(reqDoc.document.holdKey); } catch (e) { console.warn('[gnap] hold delete failed:', e?.message || e); }
      reqDoc.status = decision === 'block' ? 'blocked' : 'declined';
      reqDoc.document = { ...reqDoc.document, state: 'declined', holdKey: null, declinedAt: at };
    }
    reqDoc.decidedAt = at;
    await cloudant.saveDocument(AS_REQUESTS_DB, reqDoc);
    if (decision !== 'block') await settleGrantPayment(cloudant, reqDoc.gnapGrant, decision === 'accept' ? 'accepted' : 'declined');
    log('gnap_decided', { grant: reqDoc.gnapGrant, userId: reqDoc.userId, outcome: decision, by: 'patient', document: true });
    const to = reqDoc.requester?.emailVerified ? reqDoc.requester.email : null;
    if (to && decision !== 'block') {
      const text = decision === 'accept'
        ? 'The person you sent a document to accepted it. It is saved in their own MAIA folder.'
        : 'The person you sent a document to declined it, and it was deleted.';
      sendEmail(to, decision === 'accept' ? 'Your document was accepted' : 'Your document was declined', text)
        .catch((e) => console.warn('[gnap] document decision email failed:', e?.message || e));
    }
    return { ok: true, status: reqDoc.status };
  };

  // ── The patient's personal request address ─────────────────────────────

  const sessionUser = (req, res) => {
    const userId = requestedUserId(req) || req.session?.userId;
    if (!userId || req.session?.userId !== userId) {
      res.status(401).json({ success: false, error: 'NOT_AUTHENTICATED' });
      return null;
    }
    return userId;
  };
  // The patient's phones (the Workbook's Mobile Preview, their phone screen):
  // told at once when one of their requests changes (gnap/events.js).
  app.get('/api/user-groups/requests/events', (req, res, next) => {
    if (!on()) return next();
    const userId = sessionUser(req, res);
    if (!userId) return;
    streamChanges(req, res, userId);
  });

  const linkFor = (asId) => ({ asId, grantEndpoint: `${base()}/gnap/as/${asId}`, pageUrl: `${base()}/r/${asId}` });
  /** Index an address. The phone asks for its address from two places at
   *  once (the QR card, the request link): the other request indexing the
   *  same address for the same patient first is no error. */
  const indexAsId = async (userId, asId) => {
    try {
      await saveNew({ _id: `as_${asId}`, type: 'gnap_as', userId, asId, grants: [], createdAt: new Date(now()).toISOString() });
    } catch (e) {
      const there = e?.statusCode === 409 ? await getDoc(cloudant, `as_${asId}`) : null;
      if (!there || there.userId !== userId) throw e;
    }
  };

  /** Save a change to the account on a fresh copy (setup writes race it). */
  const updateUser = async (userId, mutate) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      const d = await cloudant.getDocument(USERS_DB, userId);
      if (!d) return null;
      if (mutate(d) === false) return d;
      d.updatedAt = new Date(now()).toISOString();
      try {
        await cloudant.saveDocument(USERS_DB, d);
        return d;
      } catch (e) {
        if (e?.statusCode !== 409 || attempt === 3) throw e;
      }
    }
    return null;
  };

  /** Give the account a new address: the account first, then its index, so
   *  a failure never leaves a working address the patient doesn't know. An
   *  address another request just made is kept (unless replacing `old`). */
  const assignAsId = async (userId, { replacing = undefined } = {}) => {
    const candidate = randomBytes(16).toString('hex');
    let chosen = candidate;
    await updateUser(userId, (d) => {
      if (d.asId && d.asId !== replacing) { chosen = d.asId; return false; }
      d.asId = candidate;
      return true;
    });
    if (chosen === candidate) await indexAsId(userId, candidate);
    else if (!(await getDoc(cloudant, `as_${chosen}`))) await indexAsId(userId, chosen);
    return chosen;
  };

  app.get('/api/gnap/request-link', async (req, res) => {
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      const userDoc = await cloudant.getDocument(USERS_DB, userId);
      if (!userDoc) return res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });
      let asId = userDoc.asId;
      const index = asId ? await getDoc(cloudant, `as_${asId}`) : null;
      if (asId && !index) {
        // An address made before GNAP (groups.js): index it as it is.
        await indexAsId(userId, asId);
      } else if (!asId || index.userId !== userId || index.retired) {
        asId = await assignAsId(userId, { replacing: asId });
      }
      // The QR card names the patient as their Patient Summary does (Phone_First_Setup.md S9).
      res.json({ success: true, ...linkFor(asId), userId, patientName: summaryPatientName(userDoc.patientSummary) || null });
    } catch (e) {
      res.status(500).json({ success: false, error: 'LINK_FAILED' });
    }
  });

  // "Change my request link" — the spam escape hatch (§10.2): the old
  // address stops answering and every direct grant made through it stops,
  // tokens included.
  app.post('/api/gnap/request-link/rotate', async (req, res) => {
    const userId = sessionUser(req, res);
    if (!userId) return;
    try {
      const userDoc = await cloudant.getDocument(USERS_DB, userId);
      if (!userDoc) return res.status(404).json({ success: false, error: 'USER_NOT_FOUND' });
      const old = userDoc.asId ? await getDoc(cloudant, `as_${userDoc.asId}`) : null;
      if (old && old.userId === userId) {
        for (const { h: handle } of old.grants || []) {
          const g = await updateDoc(cloudant, `gr_${handle}`, (x) => { x.state = 'canceled'; x.continueTokenHash = null; return true; });
          if (g) await settleGrantPayment(cloudant, handle, 'canceled');
          for (const tokenId of g?.tokenIds || []) {
            await updateDoc(cloudant, tokenId, (t) => { t.revoked = true; t.revokedAt = new Date(now()).toISOString(); return true; });
          }
        }
        await updateDoc(cloudant, old._id, (a) => { a.retired = true; return true; });
      }
      const asId = await assignAsId(userId, { replacing: userDoc.asId });
      log('gnap_link_rotated', { userId, grantsStopped: (old?.grants || []).length });
      res.json({ success: true, ...linkFor(asId) });
    } catch (e) {
      res.status(500).json({ success: false, error: 'ROTATE_FAILED' });
    }
  });

  // For groups.js: copies of group requests pulled from the relay, and the
  // patient's later decisions on them.
  return { receiveGroupCopy, answerGroupGrant, retryPendingGroupAnswers, decideDocument, explainRequest, requesterView, patientReply, patientAsk, patientQuestions, guestQuestions, patientShare, letInGrant, notices: tell };
}


// The requester's interaction page: verify an email, then go back to the
// requesting app. Everything shown is data from the request (no PHI).
const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const CLOSED_PAGE_TEXT = 'This request is closed: the person declined it, or it was withdrawn or expired. Go back to the page you asked from to ask again.';

/** The email step's address once its request is closed: says so, instead of a form that can't work. */
export function closedInteractionPage(text = CLOSED_PAGE_TEXT) {
  const safe = String(text).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MAIA — request closed</title>
<style>body { font-family: -apple-system, system-ui, sans-serif; max-width: 460px; margin: 48px auto; padding: 0 16px; color: #222; } h1 { font-size: 20px; } p { line-height: 1.45; }</style>
</head><body><h1>This request is closed</h1><p>${safe}</p></body></html>`;
}

export function interactionPage({ what, purpose, verified, audience = 'a MAIA', adding = false }) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>MAIA — verify your email</title>
<style>
  body { font-family: -apple-system, system-ui, sans-serif; max-width: 460px; margin: 48px auto; padding: 0 16px; color: #222; }
  h1 { font-size: 20px; } p { line-height: 1.45; } .muted { color: #666; font-size: 14px; }
  input[type=email], input[inputmode] { font-size: 16px; padding: 8px; width: 100%; box-sizing: border-box; margin: 6px 0 10px; }
  button { font-size: 15px; padding: 8px 16px; background: #1976d2; color: #fff; border: 0; border-radius: 4px; cursor: pointer; }
  button.plain { background: none; color: #1976d2; padding: 8px 4px; }
  label.opt { display: block; border: 1px solid #ddd; border-radius: 6px; padding: 8px 10px; margin: 6px 0; cursor: pointer; }
  label.opt input { margin-right: 8px; }
  .err { color: #b00020; } [hidden] { display: none !important; }
</style></head>
<body>
  <h1 id="title">${verified ? 'Add credits to your request?' : 'Verify your email'}</h1>
  <p>${adding
    ? `You're sending ${escapeHtml(audience)} <strong>${escapeHtml(what)}</strong> for <strong>${escapeHtml(purpose)}</strong> use.
     <span id="why-email"${verified ? ' hidden' : ''}>A document is accepted only from a verified email. Once you verify, your document is sent.</span>`
    : `You asked ${escapeHtml(audience)} for <strong>${escapeHtml(what)}</strong> for <strong>${escapeHtml(purpose)}</strong> use.
     <span id="why-email"${verified ? ' hidden' : ''}>Their rules may answer a request from a verified email that an unverified one can't get.</span>`}</p>
  <div id="step-email"${verified ? ' hidden' : ''}>
    <label>Your email<input id="email" type="email" autocomplete="email"></label>
    <button id="send">Send code</button>
  </div>
  <div id="step-code" hidden>
    <label>The 6-digit code we emailed you<input id="code" inputmode="numeric" autocomplete="one-time-code"></label>
    <button id="verify">Verify</button>
    <p class="muted" id="dev"></p>
  </div>
  <div id="step-credits" hidden>
    <p>Some people's rules answer only requests that come with credits. You have <strong id="balance"></strong> credits here.</p>
    <div id="options"></div>
    <p class="muted">A deposit comes back when the person answers, and is kept if your request is ignored until it expires.
      A sharing payment is taken only if they share, and comes back otherwise. The evaluation fee is taken now.</p>
    <button id="attach">Continue</button>
  </div>
  <p id="done" hidden>You can go back to the app that sent your request.</p>
  <p class="err" id="err"></p>
<script>
  const base = location.pathname.replace(/\\/$/, '');
  const $ = (id) => document.getElementById(id);
  const post = async (path, body) => {
    const r = await fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return { ok: r.ok, data: await r.json().catch(() => ({})) };
  };
  const CLOSED = ${JSON.stringify(CLOSED_PAGE_TEXT)};
  const LABELS = {
    'spam-deposit': 'A spam deposit',
    'notification-deposit': 'An evaluation fee',
    'sharing-payment': 'A sharing payment'
  };
  const done = (data) => {
    if (data.redirect) { location.href = data.redirect; return; }
    for (const id of ['step-email', 'step-code', 'step-credits']) $(id).hidden = true;
    $('done').hidden = false;
  };
  const showCredits = (credits) => {
    for (const id of ['step-email', 'step-code', 'why-email']) $(id).hidden = true;
    $('title').textContent = 'Add credits to your request?';
    $('balance').textContent = String(credits.balance);
    const rows = [['', 'No credits', 0]].concat(Object.entries(credits.prices).map(([k, v]) => [k, LABELS[k] || k, v]));
    $('options').innerHTML = '';
    for (const [value, label, price] of rows) {
      const l = document.createElement('label');
      l.className = 'opt';
      const i = document.createElement('input');
      i.type = 'radio'; i.name = 'payment'; i.value = value; i.checked = value === ''; i.disabled = price > credits.balance;
      l.appendChild(i);
      l.appendChild(document.createTextNode(price ? label + ' (' + price + ' credits)' : label));
      $('options').appendChild(l);
    }
    $('step-credits').hidden = false;
  };
  const verify = async () => {
    const { ok, data } = await post('/verify', { code: $('code').value.trim() });
    if (!ok) { $('err').textContent = data.error === 'BAD_CODE' ? 'That code is not right.' : data.error === 'CLOSED' ? CLOSED : data.error === 'CODE_EXPIRED' || data.error === 'NO_PENDING' ? 'That code expired. Send a new one.' : 'Could not verify. Try again.'; return; }
    if (data.credits) return showCredits(data.credits);
    done(data);
  };
  $('send').onclick = async () => {
    $('err').textContent = '';
    const { ok, data } = await post('/code', { email: $('email').value.trim() });
    if (!ok) { $('err').textContent = data.error === 'INVALID_EMAIL' ? 'Enter a valid email.' : data.error === 'CLOSED' ? CLOSED : 'Could not send a code. Try again.'; return; }
    if (data.autoVerified) return verify();
    $('step-email').hidden = true; $('step-code').hidden = false;
    if (data.devCode) $('dev').textContent = '(Email delivery is off here. Code: ' + data.devCode + ')';
  };
  $('verify').onclick = verify;
  $('attach').onclick = async () => {
    $('err').textContent = '';
    const picked = document.querySelector('input[name=payment]:checked');
    const { ok, data } = await post('/finish', { payment: picked ? picked.value : '' });
    if (!ok) { $('err').textContent = data.error === 'NOT_ENOUGH_CREDITS' ? 'Not enough credits for that.' : 'Could not continue. Try again.'; return; }
    done(data);
  };
  // Already verified (a recognized requester adding credits): show them.
  if (${verified ? 'true' : 'false'}) {
    fetch(base + '/credits').then((r) => r.json()).then((d) => d.credits ? showCredits(d.credits) : done({})).catch(() => done({}));
  }
</script>
</body></html>`;
}
