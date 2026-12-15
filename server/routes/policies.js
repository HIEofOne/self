/**
 * Sharing Policies (PR-12; Groups_Design.md Refinement 7).
 *
 * A policy CARD is the canonical, structured object — the plain-language
 * sentence and (later) the Cedar code are projections of it, never
 * independently edited artifacts. Cards live on the userDoc
 * (`sharingPolicies` array); the authorization server consults them when
 * routing incoming requests: an 'allow' match → autonomous, a 'deny'
 * match → silent drop, no match → ASK ME (the Phase-1 escalate-everything
 * behavior, which remains the default mental model: "MAIA asks you about
 * everything unless you've told it otherwise").
 *
 * Enforcement stays deterministic (forbid wins, then allow, else ask) —
 * the Private AI proposes and explains cards but is never in the
 * enforcement path ("AI assists, never grants", Refinement 7a).
 */

import { getEdition } from '../edition.js';
import { CATEGORY_KEYS, canonicalDatatypes, categoryKeyOf, datatypeLabel, listWords } from '../request-vocabulary.js';

const USERS_DB = 'maia_users';
const MAX_POLICIES = 200;

// Personal AS edition (group_requests.md §6.1–6.2): a card acts only once
// the patient has confirmed it (I-24), and nothing is decided
// automatically until the patient turns sharing on.
export const AS_STATES = Object.freeze(['setup', 'active', 'paused']);
export const asStateOf = (userDoc) =>
  (getEdition() === 'personal-as' ? (AS_STATES.includes(userDoc?.asState) ? userDoc.asState : 'setup') : 'active');

/** Options for evaluatePolicies() for this account (all are no-ops in `full`). */
export const evaluationOptionsFor = (userDoc) => ({
  requireConfirmed: getEdition() === 'personal-as',
  // Among the rules that allow, one with real names decides (an invited guest's rule over an older privacy-filtered one).
  preferUnfiltered: getEdition() === 'personal-as',
  asState: asStateOf(userDoc)
});

/**
 * ── Policy vocabulary editions ──────────────────────────────────────
 * A stored card's meaning depends on vocabulary tables (signature ladder,
 * scope lattice) that EVOLVE. Every card therefore stamps the edition its
 * elements are expressed in; an ABSENT stamp means edition 1. The rule
 * (design doc §15.6): a vocabulary change either provably preserves each
 * affected card's semantics, or the card comes back to the patient — and
 * until reviewed it fails closed to ask. Bumping this number REQUIRES a
 * matching entry in Documentation/Policy_Vocab_Changelog.md classifying
 * the change (compatible / narrowing / consent-affecting).
 *
 *   v1 (through 1.5.172): original vocabulary, including signature 'npi'.
 *   v2 (1.5.173): 'npi' removed from the authorable vocabulary. Legacy
 *      cards keep rank + validity (removal must never weaken a card).
 *   v3 (1.6.35): the `action` element — 'read' (the default) or 'add' —
 *      and the scope 'document' that pairs with 'add' (group_requests.md
 *      §10.12). A card without an action means read, so no stored card
 *      changes meaning and none of them accepts an add (I-32).
 *   v4 (2.0.12): the scope 'categories' with a `categories` list (the
 *      request vocabulary, request-vocabulary.js), and the action 'ask'
 *      (answer a question from the record). A rule that lets someone read
 *      also lets them ask; a rule to refuse or to ask first that covers
 *      'everything' or 'not-sensitive' also covers every category, and no
 *      stored rule that shares gains a category it does not name.
 *   v5 (2.0.17): the party 'requester' — one requester, known by the key
 *      their client signs with (`thumbprint`, RFC 7638), named by what they
 *      call themselves (`alias`) — and the rule that lets them ask MAIA
 *      anything: action 'ask' with scope 'everything', answered from the
 *      whole record (Blinded_Notary_Spec.md §3.2.1). Only a 'requester'
 *      card may say it, so no stored card changes meaning.
 *   v6 (2.0.18): a 'requester' card may name the person the patient
 *      invited (`invitee`, their identifier at this MAIA, set when they
 *      redeem the invitation with a passkey) instead of a device key. It
 *      matches every device they sign in from (Blinded_Notary_Spec.md
 *      Steps 1–3). A card names one or the other, never both.
 *   v7 (2.0.25): a rule that lets one requester ask MAIA anything, saved
 *      from v7 on, also lets them read any of the records: the records
 *      themselves, not a model's rewriting (Blinded_Notary_Spec.md
 *      §3.2.4). A card saved before keeps its edition and covers only
 *      questions, so no stored card changes meaning.
 */
export const POLICY_VOCAB_VERSION = 7;

const PURPOSES = ['any', 'peer-support', 'clinical', 'research', 'public-health', 'marketing'];
const SCOPES = ['notification-only', 'meds-allergies', 'patient-summary', 'not-sensitive', 'everything', 'ah-category', 'document'];
// v4: what a CARD can say. 'categories' names record categories in a list;
// a single-scope request (SCOPES) never names it.
const CARD_SCOPES = [...SCOPES, 'categories'];
// v3: 'add' pairs only with the scope 'document', and 'document' only with
// 'add'. Adding always needs at least a verified email (D15), so an add card
// that asks for no identity check is refused rather than stored.
// v4: 'ask' — answer a question from the record — goes with any scope that
// holds record data.
const ACTIONS = ['read', 'add', 'ask'];
// 'npi' was removed from the AUTHORABLE vocabulary (v1.5.173) — no UI
// offers it — but stays accepted here so legacy stored cards remain
// editable/toggleable, and stays ranked so they keep their strict meaning.
const SIGNATURES = ['unverified', 'verified-email', 'group-member', 'npi', 'doximity', 'verified-by-me'];
const PAYMENTS = ['none', 'spam-deposit', 'notification-deposit', 'ai-prepay', 'sharing-payment'];
// v5: 'requester' is one requester: the key their client signs with.
// v6: or the person the patient invited (`invitee`).
const PARTY_TYPES = ['anyone', 'group', 'peer', 'requester'];
/** A JWK thumbprint (RFC 7638, SHA-256, base64url): how a requester's key is named. */
const THUMBPRINT = /^[A-Za-z0-9_-]{43}$/;
/** v6: an invited person's identifier at this MAIA (invitations.js newSubject). */
const INVITEE = /^[A-Za-z0-9_-]{22}$/;
/** v5: "ask MAIA anything" — a question answered from the whole record, said only of one requester. */
export const isAskAnything = (card) => !!card && card.elements?.action === 'ask' && card.elements?.scope === 'everything'
  && card.elements?.party?.type === 'requester';
/** v7: such a rule saved from edition 7 on also covers reading the records themselves. */
export const anythingReads = (card) => isAskAnything(card) && (card.vocabVersion || 0) >= 7;
// 'ask' is an EXPLICIT approval requirement: it carves an ask-me-first
// exception out of any broader allow (evaluation: deny → ask → allow →
// default ask). The default when nothing matches is still ask.
const OUTCOMES = ['allow', 'deny', 'ask'];

/** Validate + normalize a card sent by the client. Returns the clean
 *  card or null. Unknown enum values are rejected rather than coerced —
 *  a policy that silently means something else is worse than an error. */
export const normalizeCard = (raw) => {
  if (!raw || typeof raw !== 'object') return null;
  const e = raw.elements || {};
  const party = e.party || {};
  if (!OUTCOMES.includes(raw.outcome)) return null;
  if (!PARTY_TYPES.includes(party.type)) return null;
  if (!PURPOSES.includes(e.purpose)) return null;
  if (!CARD_SCOPES.includes(e.scope)) return null;
  if (!SIGNATURES.includes(e.signature)) return null;
  if (!PAYMENTS.includes(e.payment)) return null;
  const action = e.action === undefined ? 'read' : e.action;
  if (!ACTIONS.includes(action)) return null;
  if ((action === 'add') !== (e.scope === 'document')) return null;
  if (action === 'add' && e.signature === 'unverified') return null;
  // v4: a question needs record data to answer from.
  if (action === 'ask' && e.scope === 'notification-only') return null;
  // v5: a question about everything is answered from the whole record, so
  // only one named requester may be given it.
  if (action === 'ask' && e.scope === 'everything' && party.type !== 'requester') return null;
  // One requester is named by a device key (v5) or as the person invited (v6): one of them.
  if (party.type === 'requester'
    && THUMBPRINT.test(String(party.thumbprint || '')) === INVITEE.test(String(party.invitee || ''))) return null;
  // v4: a categories card names at least one, each a known one, none twice.
  const categories = e.scope === 'categories' ? canonicalDatatypes(e.categories) : null;
  if (e.scope === 'categories' && (!categories || categories.length !== e.categories.length)) return null;
  const card = {
    outcome: raw.outcome,
    // For deny cards: 'respond' sends a reason for the decline; anything
    // else (incl. absent, for legacy cards) is a silent drop.
    ...(raw.outcome === 'deny' ? { denyMode: raw.denyMode === 'respond' ? 'respond' : 'silent' } : {}),
    enabled: raw.enabled !== false,
    provenance: typeof raw.provenance === 'string' && raw.provenance.startsWith('group:')
      ? raw.provenance.slice(0, 80)
      : 'user',
    elements: {
      party: {
        type: party.type,
        ...(party.type === 'group' ? {
          groupId: String(party.groupId || '').slice(0, 80),
          groupName: String(party.groupName || '').slice(0, 120)
        } : {}),
        ...(party.type === 'peer' ? {
          pairwiseId: String(party.pairwiseId || '').slice(0, 80),
          alias: String(party.alias || '').slice(0, 60)
        } : {}),
        ...(party.type === 'requester' ? {
          ...(INVITEE.test(String(party.invitee || '')) ? { invitee: String(party.invitee) } : { thumbprint: String(party.thumbprint) }),
          alias: String(party.alias || '').slice(0, 60)
        } : {})
      },
      ...(action !== 'read' ? { action } : {}),
      purpose: e.purpose,
      scope: e.scope,
      ...(e.scope === 'ah-category' && e.ahCategory ? { ahCategory: String(e.ahCategory).slice(0, 60) } : {}),
      ...(categories ? { categories } : {}),
      filtered: e.filtered !== false, // privacy-filtered response is the safe default
      signature: e.signature,
      payment: e.payment
    },
    ...(raw.createdFrom === 'request' ? { createdFrom: 'request' } : { createdFrom: 'manual' })
  };
  if (card.elements.party.type === 'group' && !card.elements.party.groupId) return null;
  if (card.elements.party.type === 'peer' && !card.elements.party.pairwiseId) return null;
  // Vocabulary-edition stamp (P0 of §15.6). Preserve a valid incoming
  // stamp (a round-tripped card keeps its authored edition); stamp new or
  // unstamped cards with the CURRENT edition — except a card using 'npi',
  // which only edition 1 expresses.
  const incomingVocab = Number.isInteger(raw.vocabVersion)
    && raw.vocabVersion >= 1 && raw.vocabVersion <= POLICY_VOCAB_VERSION
    ? raw.vocabVersion : null;
  // An add card exists only from edition 3; a categories or ask card from 4;
  // a card about one requester from 5; one about a person the patient invited from 6.
  // (v7 changes what an ask-anything card covers, not who it may name: a round-tripped card keeps its edition.)
  const since = party.type === 'requester' ? (card.elements.party.invitee ? 6 : 5)
    : (categories || action === 'ask') ? 4 : action === 'add' ? 3 : 1;
  card.vocabVersion = card.elements.signature === 'npi' ? 1
    : Math.max(since, incomingVocab ?? POLICY_VOCAB_VERSION);
  // Consent-language snapshot: the sentence for these elements as rendered
  // at last write. Request docs already snapshot the DECIDING sentence at
  // decision time; this preserves what the card said when the patient
  // saved it, even if sentence templates evolve later.
  card.authoredSentence = policySentence(card);
  return card;
};

// ── Server-side projections (PR-13) ────────────────────────────────
// JS ports of src/utils/policyCards.ts `sentenceFor` and `evaluate`.
// The server snapshots the deciding card's sentence onto the request doc
// at decision time (cards can change later; the audit trail must show
// the sentence as it read when it decided).

export const POLICY_SCOPES = SCOPES;
/** The scopes a request can READ — every scope but 'document', which only
 *  an add request uses (v3). The older request paths accept only these. */
export const READ_SCOPES = SCOPES.filter((s) => s !== 'document');
export const POLICY_PURPOSES = PURPOSES;

const SIGNATURE_RANK = { unverified: 0, 'verified-email': 1, 'group-member': 2, npi: 3, doximity: 3, 'verified-by-me': 4 };
const SCOPE_LABELS = {
  'notification-only': 'a notification (no record data)',
  everything: 'everything in my record',
  'not-sensitive': 'my record except sensitive categories',
  'meds-allergies': 'Current Medications and Allergies',
  'patient-summary': 'my Patient Summary',
  document: 'documents'
};
const PAYMENT_LABELS = {
  'spam-deposit': 'a returnable spam deposit',
  'notification-deposit': 'a notification deposit',
  'ai-prepay': 'prepayment of AI costs',
  'sharing-payment': 'a sharing payment'
};

export const policySentence = (card) => {
  const e = card.elements;
  const who = e.party.type === 'group' ? `Anyone in ${e.party.groupName || 'the group'}`
    : e.party.type === 'peer' ? (e.party.alias || 'This member')
      : e.party.type === 'requester' ? (e.party.alias || 'This requester') : 'Anyone';
  // v5: one requester is known by their key, not by a check of who they are; v6: or as the person invited.
  const sig = e.party.type === 'requester' && e.party.invitee ? '(whom I invited)'
    : e.party.type === 'requester'
    ? (e.signature === 'unverified' ? '(from the device they asked from)' : `(from the device they asked from, with ${e.signature} identity or stronger)`)
    : e.signature === 'unverified' ? '(no identity check)'
      // The top of the ladder: someone the patient invited (v6), or vouched for through a group.
      : e.signature === 'verified-by-me' ? (e.party.type === 'anyone' ? 'I invited' : 'whom I vouched for')
        : `with ${e.signature} identity or stronger`;
  if (e.action === 'add') return `${who} ${sig} ${addVerb(card)} ${purposeWords(e.purpose)}${paymentWords(e.payment)}.`;
  if (e.action === 'ask' && e.scope === 'everything') {
    const filtered = card.outcome === 'allow' ? (e.filtered !== false ? ', with names replaced' : ', with real names') : '';
    return `${who} ${sig} ${anythingVerb(card)} ${purposeWords(e.purpose)}${filtered}${paymentWords(e.payment)}.`;
  }
  const verb = e.action === 'ask' ? askVerb(card) : card.outcome === 'allow'
    ? 'may receive'
    : card.outcome === 'ask'
      ? 'needs my approval to receive'
      : (card.denyMode === 'respond' ? 'is declined, with a reason, for' : 'is silently denied');
  const what = e.scope === 'ah-category' ? `my ${e.ahCategory || 'Apple Health'} data`
    : e.scope === 'categories' ? categoriesWords(e.categories)
      : (SCOPE_LABELS[e.scope] || e.scope);
  const filt = card.outcome === 'allow' ? (e.filtered !== false ? ', privacy-filtered' : ', unfiltered') : '';
  return `${who} ${sig} ${verb} ${what} ${purposeWords(e.purpose)}${filt}${paymentWords(e.payment)}.`;
};
const purposeWords = (p) => (p === 'any' ? 'for any purpose' : `for ${p} use`);
const paymentWords = (p) => (p === 'none' ? '' : `, if they provide ${PAYMENT_LABELS[p] || p}`);
/** v3: what an add card does, in the sentence (mirrors utils/policyCards.ts). */
const addVerb = (card) => (card.outcome === 'allow'
  ? 'may add documents to my MAIA'
  : card.outcome === 'ask'
    ? 'needs my approval to add documents to my MAIA'
    : (card.denyMode === 'respond' ? 'is declined, with a reason, for adding documents to my MAIA' : 'is silently denied adding documents to my MAIA'));

/** v4: what an ask card does, in the sentence (mirrors utils/policyCards.ts). */
const askVerb = (card) => (card.outcome === 'allow'
  ? 'may get answers from'
  : card.outcome === 'ask'
    ? 'needs my approval to get answers from'
    : (card.denyMode === 'respond' ? 'is declined, with a reason, for answers from' : 'is silently denied answers from'));
/** v5: what a card about asking anything does (mirrors utils/policyCards.ts). */
const anythingVerb = (card) => (anythingReads(card)
  // v7: reading the records too.
  ? (card.outcome === 'allow'
    ? 'may read my records and ask MAIA anything about them'
    : card.outcome === 'ask'
      ? 'needs my approval to read my records or ask MAIA about them'
      : (card.denyMode === 'respond' ? 'is declined, with a reason, for my records and questions about them' : 'is silently denied my records and questions about them'))
  : card.outcome === 'allow'
    ? 'may ask MAIA anything about my record'
    : card.outcome === 'ask'
      ? 'needs my approval to ask MAIA about my record'
      : (card.denyMode === 'respond' ? 'is declined, with a reason, for questions about my record' : 'is silently denied questions about my record'));
/** v4: "my Lab Results and Conditions" (mirrors utils/policyCards.ts). */
const categoriesWords = (list) => `my ${listWords((list || []).map(datatypeLabel))}`;

// Scope containment for card matching (kept in sync with utils/policyCards.ts).
const SCOPE_COVERS = {
  'everything': ['everything', 'not-sensitive', 'patient-summary', 'meds-allergies'],
  'not-sensitive': ['not-sensitive', 'meds-allergies'],
  'patient-summary': ['patient-summary', 'meds-allergies'],
  'meds-allergies': ['meds-allergies'],
  'notification-only': ['notification-only'],
  'ah-category': ['ah-category'],
  document: ['document']
};

/** Does a grant for scope `granted` cover a read of scope `requested`?
 *  (The same lattice the cards use; GNAP's resource server, §10.7.) */
export const scopeCovers = (granted, requested) => (SCOPE_COVERS[granted] || [granted]).includes(requested);

/**
 * v4 — the request vocabulary's datatypes (request-vocabulary.js) join the
 * lattice, in the direction that is safe for each kind of card. A card
 * that SHARES covers a category only when it names it: a 'categories'
 * card, or an 'ah-category' card for that category. Before v4 'everything'
 * released the Patient Summary, so no stored card may quietly start
 * releasing category records. A card that REFUSES or ASKS FIRST errs the
 * other way: 'everything' and 'not-sensitive' also cover every category.
 * Mirrors coveredScopes() in utils/policyCards.ts.
 */
const coveredScopes = (card) => {
  const e = card.elements;
  if (e.scope === 'categories') {
    const list = e.categories || [];
    return list.includes('patient-summary') ? [...list, 'meds-allergies'] : list;
  }
  const base = SCOPE_COVERS[e.scope] || [e.scope];
  if (e.scope === 'ah-category') {
    const key = categoryKeyOf(e.ahCategory);
    return [...base, ...(e.ahCategory ? (key ? [key] : []) : CATEGORY_KEYS)];
  }
  if (card.outcome !== 'allow' && (e.scope === 'everything' || e.scope === 'not-sensitive')) return [...base, ...CATEGORY_KEYS];
  // v5: asking one requester anything covers every category: it says so.
  if (isAskAnything(card)) return [...base, ...CATEGORY_KEYS];
  return base;
};

/** The one requester a card names: the person invited (v6) on any device, or one device key (v5). */
const sameRequester = (cardParty, reqParty) => (cardParty.invitee
  ? !!reqParty.invitee && reqParty.invitee === cardParty.invitee
  : !!reqParty.thumbprint && reqParty.thumbprint === cardParty.thumbprint);

/** v3: reading and adding never match each other, and no action means read
 *  (I-32). v4: a card about reading also covers asking a question — an
 *  answer discloses no more than the records it is drawn from — but a card
 *  about asking never covers a read. v7 (spec §3.2.4): except one that lets
 *  a requester ask MAIA anything, saved from v7 on. A model answering from
 *  the whole record could quote any of it, so a read discloses nothing more,
 *  and it is the records themselves rather than a model's rewriting. */
const actionCovers = (card, reqAction = 'read') => {
  const cardAction = card.elements.action || 'read';
  return cardAction === reqAction || (cardAction === 'read' && reqAction === 'ask') || (anythingReads(card) && reqAction === 'read');
};

/**
 * The elements of a card that a request fails, in the order they are
 * checked: 'action', 'party', 'purpose', 'scope', 'signature', 'payment'.
 * None means the card matches. (policy-explain.js tells the patient which.)
 */
export const cardBlockers = (card, req) => {
  const e = card.elements;
  const out = [];
  if (!actionCovers(card, req.action)) out.push('action');
  // A card imported from a group (provenance 'group:<id>') belongs to THAT
  // group, whatever groupId its elements embed — heals cards imported with a
  // stale id from a recreated group's policy file (trustee-0zujj2 bug).
  const cardGroupId = (typeof card.provenance === 'string' && card.provenance.startsWith('group:'))
    ? card.provenance.slice(6)
    : e.party.groupId;
  if (e.party.type === 'group' && (req.party.type !== 'group' || req.party.groupId !== cardGroupId)) out.push('party');
  else if (e.party.type === 'peer' && req.party.pairwiseId !== e.party.pairwiseId) out.push('party');
  else if (e.party.type === 'requester' && !sameRequester(e.party, req.party)) out.push('party');
  if (e.purpose !== 'any' && e.purpose !== req.purpose) out.push('purpose');
  // Scope subsumption (Cedar-style, downward; mirrors utils/policyCards.ts):
  // a card covers a request asking for the SAME scope or a CONTAINED one.
  // "everything" ⊇ {not-sensitive, patient-summary, meds-allergies};
  // not-sensitive and patient-summary each cover meds-allergies but NOT each
  // other (the PS may contain sensitive-category content). notification-only
  // and ah-category stay exact-match. Applies to allow AND deny alike.
  if (!coveredScopes(card).includes(req.scope)
    || (e.scope === 'ah-category' && e.ahCategory && req.ahCategory && e.ahCategory !== req.ahCategory)) out.push('scope');
  if ((SIGNATURE_RANK[req.signature] ?? 0) < (SIGNATURE_RANK[e.signature] ?? 0)) out.push('signature');
  if (e.payment !== 'none' && req.payment !== e.payment) out.push('payment');
  return out;
};
const cardMatches = (card, req) => cardBlockers(card, req).length === 0;

/** Deterministic, Cedar-style: enabled DENY wins, then an explicit ASK
 *  ("ask me first" — beats allow so it can carve an approval requirement
 *  out of a broader Respond card), then ALLOW, else default ASK.
 *
 *  opts.requireConfirmed: only cards with a confirmedAt stamp take part
 *  (I-24). opts.asState: anything but 'active' decides nothing — every
 *  request comes to the patient as a question (§6.2). opts.preferUnfiltered
 *  (Personal AS): when several cards allow, one that gives real names
 *  decides, so the requester gets the most the patient allowed them, not
 *  whatever card was saved first. Defaults keep the full edition's
 *  behavior. Mirrors evaluate() in src/utils/policyCards.ts. */
export const evaluatePolicies = (cards, req, { requireConfirmed = false, asState = 'active', preferUnfiltered = false } = {}) => {
  if (asState !== 'active') return { outcome: 'ask', decidedBy: null, reason: 'sharing-off' };
  const active = (cards || []).filter((c) => c && c.enabled !== false && (!requireConfirmed || !!c.confirmedAt));
  const deny = active.find((c) => c.outcome === 'deny' && cardMatches(c, req));
  if (deny) return { outcome: 'deny', decidedBy: deny };
  const ask = active.find((c) => c.outcome === 'ask' && cardMatches(c, req));
  if (ask) return { outcome: 'ask', decidedBy: ask };
  const allow = (preferUnfiltered && active.find((c) => c.outcome === 'allow' && c.elements?.filtered === false && cardMatches(c, req)))
    || active.find((c) => c.outcome === 'allow' && cardMatches(c, req));
  if (allow) return { outcome: 'allow', decidedBy: allow };
  return { outcome: 'ask', decidedBy: null };
};

const STRICTEST_FIRST = ['deny', 'ask', 'allow'];
/**
 * A request for several scopes at once (`req.scopes`, the v2 access
 * request of request-vocabulary.js): each scope is evaluated as its own
 * request and the strictest result decides the whole — refuse, then ask,
 * then share. `parts` says what each scope came to, so the patient can be
 * told which part the rules already allow. With one scope this is
 * evaluatePolicies().
 */
export const evaluateRequest = (cards, req, opts = {}) => {
  const scopes = Array.isArray(req.scopes) && req.scopes.length ? req.scopes : [req.scope];
  const parts = scopes.map((scope) => {
    const d = evaluatePolicies(cards, { ...req, scope }, opts);
    return { scope, outcome: d.outcome, decidedBy: d.decidedBy, ...(d.reason ? { reason: d.reason } : {}) };
  });
  const outcome = STRICTEST_FIRST.find((o) => parts.some((p) => p.outcome === o));
  const deciding = parts.find((p) => p.outcome === outcome && p.decidedBy) || parts.find((p) => p.outcome === outcome);
  return { outcome, decidedBy: deciding.decidedBy, ...(deciding.reason ? { reason: deciding.reason } : {}), parts };
};

export default function setupPolicyRoutes(app, cloudant, auditLog) {
  const requireMatchingUser = (req, res) => {
    const userId = req.body?.userId || req.query?.userId;
    if (!userId) {
      res.status(400).json({ success: false, error: 'userId is required' });
      return null;
    }
    const sessionUserId = req.session?.userId;
    if (sessionUserId && sessionUserId !== userId) {
      res.status(403).json({ success: false, error: 'Cannot act for another user' });
      return null;
    }
    return userId;
  };

  // GET /api/user-policies?userId= — all of the user's policy cards.
  app.get('/api/user-policies', async (req, res) => {
    const userId = requireMatchingUser(req, res);
    if (!userId) return;
    try {
      const userDoc = await cloudant.getDocument(USERS_DB, userId);
      if (!userDoc) return res.status(404).json({ success: false, error: 'User not found' });
      res.json({ success: true, policies: userDoc.sharingPolicies || [], asState: asStateOf(userDoc), edition: getEdition() });
    } catch (error) {
      console.error('[policies] list failed:', error);
      res.status(500).json({ success: false, error: 'Failed to list policies' });
    }
  });

  // POST /api/user-policies — create a card.
  app.post('/api/user-policies', async (req, res) => {
    const userId = requireMatchingUser(req, res);
    if (!userId) return;
    try {
      const card = normalizeCard(req.body?.policy);
      if (!card) return res.status(400).json({ success: false, error: 'Invalid policy card' });
      const userDoc = await cloudant.getDocument(USERS_DB, userId);
      if (!userDoc) return res.status(404).json({ success: false, error: 'User not found' });
      const policies = userDoc.sharingPolicies || [];
      if (policies.length >= MAX_POLICIES) {
        return res.status(400).json({ success: false, error: `Policy limit reached (${MAX_POLICIES})` });
      }
      const now = new Date().toISOString();
      // Writing a card is confirming it (§6.1).
      const stored = { id: `pol_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`, ...card, createdAt: now, updatedAt: now, confirmedAt: now };
      userDoc.sharingPolicies = [...policies, stored];
      userDoc.updatedAt = now;
      await cloudant.saveDocument(USERS_DB, userDoc);
      auditLog.logEvent({
        type: 'sharing_policy_created',
        userId,
        ip: req.ip,
        details: { policyId: stored.id, outcome: stored.outcome, createdFrom: stored.createdFrom }
      });
      res.json({ success: true, policy: stored });
    } catch (error) {
      console.error('[policies] create failed:', error);
      res.status(500).json({ success: false, error: 'Failed to create policy' });
    }
  });

  // PUT /api/user-policies/:id — update a card (edit, enable/disable).
  app.put('/api/user-policies/:id', async (req, res) => {
    const userId = requireMatchingUser(req, res);
    if (!userId) return;
    try {
      const card = normalizeCard(req.body?.policy);
      if (!card) return res.status(400).json({ success: false, error: 'Invalid policy card' });
      const userDoc = await cloudant.getDocument(USERS_DB, userId);
      const policies = userDoc?.sharingPolicies || [];
      const idx = policies.findIndex((p) => p.id === req.params.id);
      if (idx === -1) return res.status(404).json({ success: false, error: 'Policy not found' });
      const now = new Date().toISOString();
      // Saving an edit (including enable/disable) is the patient's own act,
      // so it confirms the card (§6.1).
      policies[idx] = { ...policies[idx], ...card, id: policies[idx].id, createdAt: policies[idx].createdAt, updatedAt: now, confirmedAt: now };
      userDoc.sharingPolicies = policies;
      userDoc.updatedAt = now;
      await cloudant.saveDocument(USERS_DB, userDoc);
      auditLog.logEvent({ type: 'sharing_policy_updated', userId, ip: req.ip, details: { policyId: req.params.id } });
      res.json({ success: true, policy: policies[idx] });
    } catch (error) {
      console.error('[policies] update failed:', error);
      res.status(500).json({ success: false, error: 'Failed to update policy' });
    }
  });

  // POST /api/user-policies/:id/confirm — the patient confirms a card as it
  // is (typically one their group suggested). Only a confirmed card acts
  // in the Personal AS edition (I-24).
  app.post('/api/user-policies/:id/confirm', async (req, res) => {
    const userId = requireMatchingUser(req, res);
    if (!userId) return;
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const userDoc = await cloudant.getDocument(USERS_DB, userId);
        const policies = userDoc?.sharingPolicies || [];
        const idx = policies.findIndex((p) => p.id === req.params.id);
        if (idx === -1) return res.status(404).json({ success: false, error: 'Policy not found' });
        const now = new Date().toISOString();
        policies[idx] = { ...policies[idx], confirmedAt: now, updatedAt: now };
        userDoc.sharingPolicies = policies;
        userDoc.updatedAt = now;
        try {
          await cloudant.saveDocument(USERS_DB, userDoc);
        } catch (e) {
          if (e?.statusCode === 409 && attempt < 2) continue;
          throw e;
        }
        auditLog.logEvent({ type: 'sharing_policy_confirmed', userId, ip: req.ip, details: { policyId: req.params.id } });
        return res.json({ success: true, policy: policies[idx] });
      }
      return res.status(409).json({ success: false, error: 'CONFLICT' });
    } catch (error) {
      console.error('[policies] confirm failed:', error);
      res.status(500).json({ success: false, error: 'Failed to confirm policy' });
    }
  });

  // POST /api/as-state { state: 'active' | 'paused' } — turn sharing on, or
  // pause it (Personal AS edition, §6.2). Turning it on needs every enabled
  // card confirmed; pausing is always allowed and takes effect at once.
  app.post('/api/as-state', async (req, res) => {
    const userId = requireMatchingUser(req, res);
    if (!userId) return;
    const state = req.body?.state;
    if (getEdition() !== 'personal-as') {
      return res.status(400).json({ success: false, error: 'NOT_IN_THIS_EDITION' });
    }
    if (state !== 'active' && state !== 'paused') {
      return res.status(400).json({ success: false, error: 'INVALID_STATE' });
    }
    try {
      for (let attempt = 0; attempt < 3; attempt++) {
        const userDoc = await cloudant.getDocument(USERS_DB, userId);
        if (!userDoc) return res.status(404).json({ success: false, error: 'User not found' });
        if (state === 'active') {
          const unconfirmed = (userDoc.sharingPolicies || []).filter((p) => p.enabled !== false && !p.confirmedAt);
          if (unconfirmed.length) {
            return res.status(409).json({
              success: false,
              error: 'UNCONFIRMED_POLICIES',
              message: 'Confirm or turn off every rule before turning on sharing.',
              policyIds: unconfirmed.map((p) => p.id)
            });
          }
        }
        const now = new Date().toISOString();
        const previous = asStateOf(userDoc);
        userDoc.asState = state;
        userDoc.asStateChangedAt = now;
        userDoc.updatedAt = now;
        try {
          await cloudant.saveDocument(USERS_DB, userDoc);
        } catch (e) {
          if (e?.statusCode === 409 && attempt < 2) continue;
          throw e;
        }
        auditLog.logEvent({ type: 'as_state_changed', userId, ip: req.ip, details: { from: previous, to: state } });
        return res.json({ success: true, asState: state });
      }
      return res.status(409).json({ success: false, error: 'CONFLICT' });
    } catch (error) {
      console.error('[policies] as-state failed:', error);
      res.status(500).json({ success: false, error: 'Failed to change sharing state' });
    }
  });

  // DELETE /api/user-policies/:id
  app.delete('/api/user-policies/:id', async (req, res) => {
    const userId = requireMatchingUser(req, res);
    if (!userId) return;
    try {
      const userDoc = await cloudant.getDocument(USERS_DB, userId);
      const policies = userDoc?.sharingPolicies || [];
      const idx = policies.findIndex((p) => p.id === req.params.id);
      if (idx === -1) return res.status(404).json({ success: false, error: 'Policy not found' });
      userDoc.sharingPolicies = policies.filter((p) => p.id !== req.params.id);
      userDoc.updatedAt = new Date().toISOString();
      await cloudant.saveDocument(USERS_DB, userDoc);
      auditLog.logEvent({ type: 'sharing_policy_deleted', userId, ip: req.ip, details: { policyId: req.params.id } });
      res.json({ success: true });
    } catch (error) {
      console.error('[policies] delete failed:', error);
      res.status(500).json({ success: false, error: 'Failed to delete policy' });
    }
  });
}
