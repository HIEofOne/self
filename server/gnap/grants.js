/**
 * GNAP grants for a patient's personal AS — the decision logic, kept pure
 * so every route (direct now; group and member in P6) builds the same
 * evaluator input and decides the same way (I-30, group_requests.md §10).
 */
import { createHash, randomBytes } from 'crypto';
import {
  POLICY_SCOPES, POLICY_PURPOSES, evaluateRequest, evaluationOptionsFor, isAskAnything
} from '../routes/policies.js';
import { ACCESS_TYPE_V2, CATEGORY_KEYS, parseAccessV2 } from '../request-vocabulary.js';
import { applyPseudonymMapping } from '../privacyFilter.js';
import { medsAllergiesArtifact } from '../utils/summary-sections.js';
import { isAcceptableClientKey, publicJwk } from './httpsig.js';
import { parseDocumentDescriptor } from './documents.js';

/** MAIA's access type (§10.3, D8). `…:v2` (request-vocabulary.js) names record categories and may ask a question. */
export const ACCESS_TYPE = 'urn:maia:access:record:v1';
export { ACCESS_TYPE_V2 };

export const GRANT_TTL_MS = 30 * 24 * 60 * 60 * 1000; // same as relay / tally
/** A client instance that verified an email is recognized this long (§10.6). */
export const INSTANCE_TTL_MS = 365 * 24 * 60 * 60 * 1000;
export const TOKEN_TTL_S = 3600;
export const FIRST_WAIT_S = 60;
export const MAX_WAIT_S = 3600;
export const MAX_MESSAGE = 1000;
export const MAX_DISPLAY_NAME = 80;

export const newHandle = () => randomBytes(18).toString('base64url');
export const newTokenValue = () => randomBytes(32).toString('base64url');
export const hashToken = (value) => createHash('sha256').update(String(value)).digest('hex');

export class GnapError extends Error {
  constructor(code, description, status = 400) {
    super(description || code);
    this.code = code;
    this.status = status;
  }
}

const isHttpsUri = (u) => {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch { return false; }
};

/**
 * Validate a grant request (RFC 9635 §2). Unknown values are refused, never
 * coerced — the normalizeCard philosophy (§10.3).
 */
export function parseGrantRequest(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new GnapError('invalid_request', 'A JSON object is required');
  const at = body.access_token;
  if (!at || typeof at !== 'object' || Array.isArray(at)) {
    throw new GnapError('invalid_request', 'access_token must be a single access request object');
  }
  const flags = Array.isArray(at.flags) ? at.flags : [];
  if (flags.includes('bearer')) throw new GnapError('invalid_flag', 'Bearer tokens are not issued; tokens are bound to the client key');
  if (flags.some((f) => f !== 'bearer')) throw new GnapError('invalid_flag', 'Unknown flag');
  if (!Array.isArray(at.access) || at.access.length !== 1) throw new GnapError('invalid_request', 'Exactly one access object is supported');
  const a = at.access[0];
  if (a && typeof a === 'object' && a.type === ACCESS_TYPE_V2) {
    const v2 = parseAccessV2(a);
    if (!v2.ok) throw new GnapError('invalid_request', v2.error);
    return { ...parseClient(body), access: v2.access };
  }
  if (!a || typeof a !== 'object' || a.type !== ACCESS_TYPE) {
    throw new GnapError('invalid_request', `access type must be ${ACCESS_TYPE} or ${ACCESS_TYPE_V2}`);
  }
  if (!Array.isArray(a.datatypes) || a.datatypes.length !== 1 || !POLICY_SCOPES.includes(a.datatypes[0])) {
    throw new GnapError('invalid_request', `datatypes must be exactly one of: ${POLICY_SCOPES.join(', ')}`);
  }
  const scope = a.datatypes[0];
  if (!Array.isArray(a.actions) || a.actions.length !== 1) throw new GnapError('invalid_request', 'Exactly one action is supported');
  const action = a.actions[0];
  // Adding a document (§10.12): "add" pairs with the datatype "document"
  // and carries a descriptor of exactly what will be uploaded.
  let document = null;
  if (action === 'add' || scope === 'document') {
    if (action !== 'add' || scope !== 'document') throw new GnapError('invalid_request', 'Use actions ["add"] with datatypes ["document"]');
    document = parseDocumentDescriptor(a.document);
  } else if (action === 'notify' ? scope !== 'notification-only' : (action !== 'read' || scope === 'notification-only')) {
    throw new GnapError('invalid_request', 'Use actions ["notify"] for notification-only and ["read"] otherwise');
  }
  if (!POLICY_PURPOSES.includes(a.purpose)) throw new GnapError('invalid_request', `purpose must be one of: ${POLICY_PURPOSES.join(', ')}`);
  let ahCategory;
  if (scope === 'ah-category') {
    if (typeof a.ahCategory !== 'string' || !a.ahCategory.trim() || a.ahCategory.length > 60) {
      throw new GnapError('invalid_request', 'ah-category needs an ahCategory');
    }
    ahCategory = a.ahCategory.trim();
  }
  return {
    ...parseClient(body),
    access: {
      type: ACCESS_TYPE, actions: [action], datatypes: [scope], purpose: a.purpose,
      ...(ahCategory ? { ahCategory } : {}), ...(document ? { document } : {})
    }
  };
}

/** Who is asking, how they may be sent to verify an email, and their note: the same for every access type. */
function parseClient(body) {
  // A returning client presents the instance_id it was given (RFC 9635
  // §2.3); the route looks up its key and checks the signature with it.
  const client = body.client;
  let clientInstance = null;
  if (typeof client === 'string') {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(client)) throw new GnapError('invalid_client', 'Unknown client instance', 401);
    clientInstance = client;
  } else {
    if (!client || typeof client !== 'object' || !client.key || client.key.proof !== 'httpsig') {
      throw new GnapError('invalid_client', 'client.key with proof "httpsig" is required');
    }
    if (!isAcceptableClientKey(client.key.jwk)) {
      throw new GnapError('invalid_client', 'client.key.jwk must be a public Ed25519 JWK with a kid');
    }
  }
  const displayName = typeof client?.display?.name === 'string'
    ? client.display.name.trim().slice(0, MAX_DISPLAY_NAME) : '';

  let interact = null;
  if (body.interact !== undefined) {
    const i = body.interact;
    if (!i || !Array.isArray(i.start) || i.start.length !== 1 || i.start[0] !== 'redirect') {
      throw new GnapError('invalid_request', 'interact.start must be ["redirect"]');
    }
    let finish = null;
    if (i.finish !== undefined) {
      const f = i.finish;
      if (!f || !['redirect', 'push'].includes(f.method) || !isHttpsUri(f.uri)
        || typeof f.nonce !== 'string' || f.nonce.length < 8 || f.nonce.length > 128) {
        throw new GnapError('invalid_request', 'interact.finish needs method redirect|push, an https uri and a nonce');
      }
      finish = { method: f.method, uri: f.uri, nonce: f.nonce };
    }
    interact = { start: ['redirect'], finish };
  }

  const message = typeof body.maia_message === 'string' ? body.maia_message.trim().slice(0, MAX_MESSAGE) : '';
  // The conversation the request belongs to (spec §3.2.3): chosen by the
  // client, used only to show the requests of one conversation together.
  if (body.maia_thread !== undefined && !isThreadId(body.maia_thread)) {
    throw new GnapError('invalid_request', 'maia_thread must be 8 to 64 letters, digits, "-" or "_"');
  }
  // Drafted from what the clinician said in the encounter (spec §4.4): the
  // statement it came from, in that conversation.
  if (body.maia_spoken !== undefined && (typeof body.maia_spoken !== 'string' || !/^s\d{1,4}$/.test(body.maia_spoken) || body.maia_thread === undefined)) {
    throw new GnapError('invalid_request', 'maia_spoken must name a statement ("s12") of the conversation in maia_thread');
  }
  return {
    thread: body.maia_thread === undefined ? null : body.maia_thread,
    spoken: body.maia_spoken === undefined ? null : body.maia_spoken,
    // The requester says they're with the patient (Phone_First_Setup.md §6.10): only the patient's tap checks it.
    withPatient: body.maia_with_patient === true,
    origin: parseMaiaOrigin(body.maia_origin),
    clientKey: clientInstance ? null : publicJwk(client.key.jwk),
    clientInstance,
    displayName,
    interact,
    message
  };
}

/** A conversation's id (`maia_thread`): the client's own choice, so nothing more than its shape is checked. */
export const isThreadId = (v) => typeof v === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(v);

export const isAddAccess = (access) => access?.actions?.[0] === 'add';
/** A request that names record categories (`…:v2`). */
export const isCategoryAccess = (access) => access?.type === ACCESS_TYPE_V2;
/** A request for an answer to a question, not for the records. */
export const isAskAccess = (access) => isCategoryAccess(access) && access.actions[0] === 'ask';

/**
 * A request another MAIA sent for its user says so (§10.13): self-reported,
 * shown to the patient labeled that way, never used by a card. Anything
 * else there is dropped.
 */
export function parseMaiaOrigin(o) {
  if (!o || typeof o !== 'object' || o.software !== 'maia') return null;
  return {
    software: 'maia',
    version: typeof o.version === 'string' ? o.version.replace(/[^0-9A-Za-z.+-]/g, '').slice(0, 20) : '',
    drafted_by: o.drafted_by === 'private-ai' ? 'private-ai' : 'user',
    sent_by: 'user'
  };
}

/**
 * The evaluator input (I-30: every route builds the same shape). A v2
 * access (request-vocabulary.js) names its datatypes as `scopes`, each
 * evaluated on its own (evaluateRequest), and may ask a question.
 */
export const toPolicyRequest = (access, { verifiedEmail = false, thumbprint = null, invitee = null } = {}) => ({
  // The key the client signs with names this requester to a rule about them (v5);
  // someone the patient invited is also named as that person (v6).
  party: { type: 'anyone', ...(thumbprint ? { thumbprint } : {}), ...(invitee ? { invitee } : {}) },
  ...(isAddAccess(access) ? { action: 'add' } : {}),
  ...(access.type === ACCESS_TYPE_V2 && access.actions[0] === 'ask' ? { action: 'ask' } : {}),
  purpose: access.purpose,
  ...(access.type === ACCESS_TYPE_V2 ? { scopes: [...access.datatypes] } : { scope: access.datatypes[0] }),
  ...(access.ahCategory ? { ahCategory: access.ahCategory } : {}),
  // Someone the patient invited (redeemed with a passkey, invitations.js) is the strongest identity.
  signature: invitee ? 'verified-by-me' : verifiedEmail ? 'verified-email' : 'unverified',
  payment: 'none'
});

/**
 * The privacy-filtered artifact a scope releases, or null when there is
 * nothing the patient verified to release (then the request asks, never
 * answers empty). Only filtered artifacts ever leave (I-3, I-22).
 */
export function artifactFor(userDoc, scope) {
  if (scope === 'notification-only') return { datatype: scope, text: '' };
  // A record category has no verified artifact yet: it is never answered
  // with the Patient Summary in its place.
  if (CATEGORY_KEYS.includes(scope)) return null;
  if (scope === 'meds-allergies') {
    const text = medsAllergiesArtifact(userDoc, applyPseudonymMapping);
    return text ? { datatype: scope, text } : null;
  }
  const pf = String(userDoc?.privacyFilteredSummary?.text || '').trim();
  return pf && userDoc?.patientSummaryVerifiedAt ? { datatype: scope, text: pf } : null;
}

/**
 * Decide with the patient's current cards — the same evaluator and options
 * as every route (I-24: confirmed cards only, and nothing decides while
 * sharing is off). → allow | ask | deny-respond | deny-silent
 *
 * `has(scope)` says whether the patient has something to share there. A
 * record category is read from storage, so its caller passes
 * gnap/records.js availableDatatypes; without it a category has nothing.
 */
export function decideGrant(userDoc, policyRequest, { has = (scope) => !!artifactFor(userDoc, scope) } = {}) {
  const d = evaluateRequest(userDoc?.sharingPolicies || [], policyRequest, evaluationOptionsFor(userDoc));
  if (d.outcome === 'deny') {
    return { outcome: d.decidedBy?.denyMode === 'respond' ? 'deny-respond' : 'deny-silent', policyId: d.decidedBy?.id || null };
  }
  // Adding has no artifact to check: allow means "accept it" (§10.12).
  if (d.outcome === 'allow' && policyRequest.action === 'add') return { outcome: 'allow', policyId: d.decidedBy?.id || null };
  if (d.outcome === 'allow') {
    if (d.parts.some((p) => !has(p.scope))) return { outcome: 'ask', policyId: null, reason: 'no-artifact' };
    return { outcome: 'allow', policyId: d.decidedBy?.id || null };
  }
  return { outcome: 'ask', policyId: d.decidedBy?.id || null, reason: d.reason || null };
}

/**
 * At the resource server: may this grant still read (§10.7 check 4)?
 * Pausing sharing stops every read; a deny card stops it; a grant the
 * cards allowed must still be allowed now; a grant the patient approved by
 * hand stays readable while no card denies it.
 */
export function mayStillRead(userDoc, grant) {
  const opts = evaluationOptionsFor(userDoc);
  if (opts.asState === 'paused') return false;
  const d = evaluateRequest(userDoc?.sharingPolicies || [], grant.policyRequest, { ...opts, asState: 'active' });
  if (d.outcome === 'deny') return false;
  if (grant.decision?.by === 'patient') return true;
  return opts.asState === 'active' && d.outcome === 'allow';
}

/**
 * The form an answer leaves in: 'identified' (real names) or
 * 'pseudonymized' (made-up names). Identified needs all of these (spec
 * §1.1, replacing I-22 for this one case):
 *   - a request that names record categories (`…:v2`) and did not ask for
 *     the pseudonymized form,
 *   - a requester the patient invited (`verified-by-me`), and
 *   - the patient's approval by hand, or rules that share every part of
 *     the request unfiltered.
 * Everything else, including every `…:v1` request, is pseudonymized.
 */
/**
 * Does a rule let this requester ask MAIA anything (vocabulary v5,
 * policies.js isAskAnything)? Then their question is answered from the
 * whole record, not only the categories the request names. Checked with
 * the rules as they are now, whoever decided the request: a rule added
 * when the patient answered it by hand counts too. Sharing paused stops it.
 */
export function asksAnything(userDoc, grant) {
  if (!isCategoryAccess(grant?.access) || grant.access.actions?.[0] !== 'ask' || !grant.policyRequest?.party?.thumbprint) return false;
  const opts = evaluationOptionsFor(userDoc);
  if (opts.asState === 'paused') return false;
  const d = evaluateRequest(userDoc?.sharingPolicies || [], grant.policyRequest, { ...opts, asState: 'active' });
  return d.outcome === 'allow' && d.parts.every((p) => isAskAnything(p.decidedBy));
}

/**
 * May this person ask MAIA anything now (three questions to ask on their
 * phone, Phone_First_Setup.md §6.11)? The whole-picture question their phone
 * would send, evaluated with the rules as they are: allowed, and only by
 * rules that let them ask anything, as asksAnything. Sharing paused stops it.
 * → null, or the form the answer leaves in: real names only when every rule
 * deciding it says so and the patient invited them (answerForm).
 */
export function askAnythingForm(userDoc, { invitee = null, thumbprint = null, purpose = 'clinical' } = {}) {
  if (!invitee && !thumbprint) return null;
  const req = toPolicyRequest({ type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['patient-summary'], purpose }, { invitee, thumbprint });
  const opts = evaluationOptionsFor(userDoc);
  if (opts.asState === 'paused') return null;
  const d = evaluateRequest(userDoc?.sharingPolicies || [], req, { ...opts, asState: 'active' });
  if (d.outcome !== 'allow' || !d.parts.length || !d.parts.every((p) => isAskAnything(p.decidedBy))) return null;
  return req.signature === 'verified-by-me' && d.parts.every((p) => p.decidedBy?.elements?.filtered === false) ? 'identified' : 'pseudonymized';
}

export function answerForm(userDoc, grant) {
  const req = grant?.policyRequest || {};
  if (!isCategoryAccess(grant?.access) || grant.access.form === 'pseudonymized') return 'pseudonymized';
  if (req.signature !== 'verified-by-me') return 'pseudonymized';
  if (grant.decision?.by === 'patient') return 'identified';
  const d = evaluateRequest(userDoc?.sharingPolicies || [], req, { ...evaluationOptionsFor(userDoc), asState: 'active' });
  return d.outcome === 'allow' && d.parts.every((p) => p.decidedBy?.elements?.filtered === false)
    ? 'identified' : 'pseudonymized';
}

/**
 * At the resource server, as a document arrives on an add or offer token:
 * 'accept' (the cards still allow it, sharing on), 'hold' (the patient
 * decides), or 'refuse' (a card denies it now, or it arrived on an offer
 * token the patient has since been denied by a card). §15.4: invocation
 * re-checks policy.
 */
export function uploadVerdict(userDoc, grant, tokenKind) {
  const opts = evaluationOptionsFor(userDoc);
  const d = evaluateRequest(userDoc?.sharingPolicies || [], grant.policyRequest, { ...opts, asState: 'active' });
  if (d.outcome === 'deny') return 'refuse';
  if (tokenKind === 'add' && opts.asState === 'active' && d.outcome === 'allow') return 'accept';
  return 'hold';
}

/** Wait before the next poll: 60 s, doubling to an hour. */
/**
 * Seconds a waiting client is told to wait before it continues again.
 * Someone may be standing by for the answer, so it is asked for every 5
 * seconds for the first two minutes and every 15 for the next three; after
 * that, a minute, doubling to an hour.
 */
export const QUICK_WAIT_S = 5;
export const QUICK_POLLS = 24;
export const STEADY_WAIT_S = 15;
export const STEADY_POLLS = 12;
export const nextWait = (polls) => {
  const n = Math.max(0, polls);
  if (n < QUICK_POLLS) return QUICK_WAIT_S;
  if (n < QUICK_POLLS + STEADY_POLLS) return STEADY_WAIT_S;
  return Math.min(MAX_WAIT_S, FIRST_WAIT_S * 2 ** (n - QUICK_POLLS - STEADY_POLLS));
};

/** RFC 9635 §4.2.3 interaction hash. */
export const interactionHash = (clientNonce, serverNonce, interactRef, grantEndpoint) =>
  createHash('sha256').update([clientNonce, serverNonce, interactRef, grantEndpoint].join('\n')).digest('base64url');
