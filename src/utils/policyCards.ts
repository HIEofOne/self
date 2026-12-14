/**
 * Sharing-policy cards (Groups_Design.md Refinement 7).
 *
 * The STRUCTURE is canonical. The plain-language sentence rendered here is
 * a deterministic projection of it (the "Mad-Libs" view), and the Cedar
 * code (later phase) is another. The Private AI may help fill the slots,
 * but what it produces is always a structured card the user confirms.
 *
 * Evaluation semantics mirror Cedar's: an enabled DENY match wins over
 * everything; otherwise an enabled ALLOW match permits; otherwise the
 * outcome is ASK — "MAIA asks you about everything unless you've told it
 * otherwise."
 */

/** Policy vocabulary edition — MUST equal the server's constant in
 *  server/routes/policies.js (parity-tested). Cards stamp the edition
 *  their elements are expressed in; absent = edition 1. Bumps require a
 *  Documentation/Policy_Vocab_Changelog.md entry (design doc §15.6).
 *  v1: original (incl. 'npi'); v2: 'npi' no longer authorable; v3: the
 *  `action` element (read / add) and the scope 'document' (§10.12); v4: the
 *  scope 'categories' and the action 'ask'; v5: the party 'requester' and the
 *  rule that lets one requester ask anything; v6: a 'requester' named as the
 *  person the patient invited (`invitee`) instead of a device key; v7: that
 *  rule, saved from v7 on, also lets them read the records themselves. */
export const POLICY_VOCAB_VERSION = 7;

/** v5: 'requester' is one requester, known by the key their client signs with (`thumbprint`); v6: or as the person invited (`invitee`). */
export type PartyType = 'anyone' | 'group' | 'peer' | 'requester';
export type Purpose = 'any' | 'peer-support' | 'clinical' | 'research' | 'public-health' | 'marketing';
export type Scope = 'notification-only' | 'meds-allergies' | 'patient-summary' | 'not-sensitive' | 'everything' | 'ah-category' | 'document' | 'categories';
/** v3: 'add' (someone gives the patient a document) pairs only with the
 *  scope 'document'. Absent means 'read', so no older card ever adds (I-32).
 *  v4: 'ask' answers a question from the record. A card about reading also
 *  covers asking; a card about asking never covers a read. */
export type Action = 'read' | 'add' | 'ask';

/** v4: the request vocabulary's record categories and the two documents
 *  the patient verifies (twin of server/request-vocabulary.js, parity-tested). */
export const RECORD_CATEGORIES: Array<{ key: string; label: string }> = [
  { key: 'allergies', label: 'Allergies' },
  { key: 'clinical-notes', label: 'Clinical Notes' },
  { key: 'clinical-vitals', label: 'Clinical Vitals' },
  { key: 'conditions', label: 'Conditions' },
  { key: 'immunizations', label: 'Immunizations' },
  { key: 'lab-results', label: 'Lab Results' },
  { key: 'medication-records', label: 'Medication Records' },
  { key: 'procedures', label: 'Procedures' }
];
export const VERIFIED_DOCUMENTS: Array<{ key: string; label: string }> = [
  { key: 'patient-summary', label: 'Patient Summary' },
  { key: 'meds-allergies', label: 'Current Medications and Allergies' }
];
const CATEGORY_KEYS = RECORD_CATEGORIES.map((c) => c.key);
export const datatypeLabel = (key: string): string =>
  [...RECORD_CATEGORIES, ...VERIFIED_DOCUMENTS].find((d) => d.key === key)?.label || key;
/** 'Lab Results' (as older cards store a category) → 'lab-results'; null when it is not one. */
export const categoryKeyOf = (name?: string): string | null => {
  const key = String(name || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return CATEGORY_KEYS.includes(key) ? key : null;
};
const listWords = (words: string[]): string => (words.length <= 1
  ? (words[0] || '')
  : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
export type Signature = 'unverified' | 'verified-email' | 'group-member' | 'npi' | 'doximity' | 'verified-by-me';
export type Payment = 'none' | 'spam-deposit' | 'notification-deposit' | 'ai-prepay' | 'sharing-payment';

export interface PolicyElements {
  party: { type: PartyType; groupId?: string; groupName?: string; pairwiseId?: string; alias?: string; thumbprint?: string; invitee?: string };
  action?: Action;
  purpose: Purpose;
  scope: Scope;
  ahCategory?: string; // which Apple Health category, when scope === 'ah-category'
  categories?: string[]; // v4: which categories and documents, when scope === 'categories'
  filtered: boolean;
  signature: Signature; // MINIMUM identity level the requester must present
  payment: Payment;
}

export interface PolicyCard {
  id: string;
  /** 'ask' is an EXPLICIT approval requirement: it carves an ask-me-first
   *  exception out of any broader allow (evaluation: deny → ask → allow →
   *  default ask). The default when nothing matches is still ask. */
  outcome: 'allow' | 'deny' | 'ask';
  /** For a DENY card: 'silent' drops the request (default), 'respond'
   *  sends the requester a reason for the decline. Ignored otherwise. */
  denyMode?: 'silent' | 'respond';
  enabled: boolean;
  provenance: string; // 'user' | 'group:<groupId>'
  elements: PolicyElements;
  createdFrom?: 'manual' | 'request';
  createdAt?: string;
  updatedAt?: string;
  /** Vocabulary edition the elements are expressed in (server-stamped at
   *  every save; absent = edition 1, pre-stamping). */
  vocabVersion?: number;
  /** The card's sentence as rendered at last save — the consent language
   *  preserved even if sentence templates evolve. */
  authoredSentence?: string;
  /** When the patient confirmed this card (Personal AS edition: only a
   *  confirmed card acts, I-24). Absent on cards a group suggested until
   *  the patient confirms or edits them. */
  confirmedAt?: string;
}

/** Personal AS edition: whether sharing is on (§6.2). */
export type AsState = 'setup' | 'active' | 'paused';

/** A hypothetical (simulator) or real incoming request, reduced to the
 *  attributes policies can see. */
export interface PolicyRequest {
  party: { type: PartyType; groupId?: string; pairwiseId?: string; thumbprint?: string; invitee?: string };
  action?: Action;
  purpose: Purpose;
  /** A scope, or (v4) one record category or verified document by its key. */
  scope: Scope | string;
  ahCategory?: string;  // which Apple Health category, when scope === 'ah-category'
  signature: Signature; // level the requester actually presents
  payment: Payment;     // what the requester actually offers
}

export const PURPOSE_OPTIONS: Array<{ value: Purpose; label: string }> = [
  { value: 'any', label: 'Any Purpose' },
  { value: 'peer-support', label: 'Peer Support' },
  { value: 'clinical', label: 'Clinical' },
  { value: 'research', label: 'Research' },
  { value: 'public-health', label: 'Public Health' },
  { value: 'marketing', label: 'Marketing' }
];

export const SCOPE_OPTIONS: Array<{ value: Scope; label: string }> = [
  { value: 'notification-only', label: 'Patient notification only' },
  { value: 'meds-allergies', label: 'Current Medications and Allergies' },
  { value: 'patient-summary', label: 'Patient Summary' },
  { value: 'not-sensitive', label: 'My record except sensitive categories' },
  { value: 'everything', label: 'Everything in my record' },
  { value: 'ah-category', label: 'An Apple Health category' }
];

/** Sentence-friendly scope phrases (select labels are Title-case;
 *  sentences need "my Patient Summary", "everything in my record").
 *  'ah-category' is filled with the chosen category by scopeSentence(). */
const SCOPE_SENTENCES: Record<Scope, string> = {
  'notification-only': 'a notification only (no record data)',
  'meds-allergies': 'Current Medications and Allergies',
  'patient-summary': 'my Patient Summary',
  'not-sensitive': 'my record except sensitive categories',
  everything: 'everything in my record',
  'ah-category': 'a category of my Apple Health data',
  document: 'documents',
  categories: 'categories of my record'
};

export const SIGNATURE_OPTIONS: Array<{ value: Signature; label: string }> = [
  { value: 'unverified', label: 'unverified' },
  { value: 'verified-email', label: 'verified-email' },
  { value: 'group-member', label: 'group-member' },
  { value: 'doximity', label: 'Doximity-verified' },
  { value: 'verified-by-me', label: 'verified by me' }
];

export const PAYMENT_OPTIONS: Array<{ value: Payment; label: string }> = [
  { value: 'none', label: 'no payment' },
  { value: 'spam-deposit', label: 'a returnable spam deposit' },
  { value: 'notification-deposit', label: 'a notification deposit' },
  { value: 'ai-prepay', label: 'prepayment of AI costs' },
  { value: 'sharing-payment', label: 'a sharing payment' }
];

// ── The ONE policy matrix ────────────────────────────────────────────
// Every matrix surface in MAIA (welcome-page request table, welcome policy
// demo, Sharing Policies editor + Try-it, group editor) renders THIS
// definition via PolicyMatrix.vue. The same table appears everywhere —
// contexts only DISABLE cells that don't apply (with the reason in the
// tooltip), so even a visitor browsing the welcome page sees the whole
// vocabulary and learns what each piece means.
//   author   — composing a policy card (patient or group admin)
//   request  — composing a real request (welcome-page visitor)
//   simulate — testing a hypothetical request (Try-it)

export type MatrixContext = 'author' | 'request' | 'simulate';
export type MatrixColKey = 'scope' | 'purpose' | 'signature' | 'payment' | 'action';

export interface MatrixCell {
  v: string;
  label: string;
  sub?: string;
  cls?: string;
  /** Scope cell that carries the Apple Health category picker (author). */
  ah?: boolean;
  /** Teaching tooltip — shown on EVERY cell, in every context. */
  tip: string;
  /** Context → reason this cell is disabled there (appended to the tip). */
  disabledIn?: Partial<Record<MatrixContext, string>>;
}

export interface MatrixColumn {
  key: MatrixColKey;
  head: string;
  headTip: string;
  options: MatrixCell[];
  /** Context → reason the whole column is disabled there. */
  disabledIn?: Partial<Record<MatrixContext, string>>;
}

const REQ_NO_ACTION = 'The patient’s cards choose the action — requesters only ask.';

export const POLICY_MATRIX: MatrixColumn[] = [
  { key: 'scope', head: 'Scope of Request', headTip: 'How much of the record is involved. Broader scopes cover narrower ones: a card for "Everything" also decides a Patient Summary ask.', options: [
    { v: 'notification-only', label: 'Patient notification only', sub: 'reach them, no record data',
      tip: 'The requester only wants to reach the patient. No record data is involved — accepting delivers their message, and the patient chooses whether to reply.' },
    { v: 'meds-allergies', label: 'Current medications',
      tip: 'The verified Current Medications and Allergies list — the small, high-value slice a clinician needs first. Only the privacy-filtered copy ever leaves.' },
    { v: 'patient-summary', label: 'Patient summary',
      tip: 'The verified Patient Summary. What actually leaves is the privacy-filtered copy, with every name replaced by an obviously-fake pseudonym.' },
    { v: 'not-sensitive', label: 'Everything not sensitive',
      tip: 'The record except sensitive categories (mental health, reproductive health, substance use…). Deliberately does NOT include the Patient Summary — a summary can contain sensitive content.' },
    { v: 'everything', label: 'Everything',
      tip: 'The whole record. A card at this scope also covers every narrower ask — Patient Summary, medications — so pair it with a strong identity floor.' },
    { v: 'ah-category', label: 'Apple Health category', ah: true,
      tip: 'One Apple Health category (labs, vitals, immunizations…). A card names the exact category it covers.',
      disabledIn: {
        request: 'An outside requester can’t know which Apple Health categories a record contains — ask for a broader scope instead.'
      } },
    { v: 'document', label: 'Add a document', sub: 'they give you one',
      tip: 'Someone gives you a document, such as a radiology report. It is saved in your MAIA folder, in Received. Cards about seeing your record never let anyone add, and adding always needs at least a verified email.',
      disabledIn: {
        request: 'A document is about one person: send it on that person’s own request page.'
      } }
  ]},
  { key: 'purpose', head: 'Claimed Purpose', headTip: 'Why the requester says they want it. MAIA can’t verify a purpose — but your cards decide what each claimed purpose is allowed to receive.', options: [
    { v: 'any', label: 'Any purpose',
      tip: 'Card-only: a card "for any purpose" matches every claimed purpose.',
      disabledIn: {
        request: 'A requester claims one concrete purpose — "any purpose" is something only a card says.',
        simulate: 'A simulated request claims one concrete purpose — "any purpose" is something only a card says.'
      } },
    { v: 'peer-support', label: 'Peer support',
      tip: 'Patient-to-patient help inside a group — the reason groups exist.' },
    { v: 'clinical', label: 'Clinical',
      tip: 'Care delivery by a clinician or care team.' },
    { v: 'research', label: 'Research',
      tip: 'Studies and registries. Patients often pair this with a strong identity floor or a payment requirement.' },
    { v: 'public-health', label: 'Public health',
      tip: 'Population-level reporting to health authorities.' },
    { v: 'marketing', label: 'Marketing',
      tip: 'Commercial outreach — the classic reason for a silent-deny card.' }
  ]},
  { key: 'signature', head: 'Signature Strength', headTip: 'How strongly the requester’s identity is PROVED — not claimed. A card states the minimum level it requires; stronger always qualifies.', options: [
    { v: 'unverified', label: 'Unverified', sub: 'no identity check',
      tip: 'No identity proof at all. Whatever the requester typed about themselves is just a claim.' },
    { v: 'verified-email', label: 'Verified email',
      tip: 'The requester proved control of an email address with a one-time code — exactly what this page’s request form does before sending.' },
    { v: 'group-member', label: 'Group member',
      tip: 'A signed membership credential proves they belong to the patient’s group. Members’ MAIAs present this automatically.' },
    { v: 'doximity', label: 'Doximity verified', sub: 'verified clinician',
      tip: 'Clinician identity verified through Doximity. (Not live yet — until it is, such claims evaluate as unverified.)' },
    { v: 'verified-by-me', label: 'Verified by me', sub: 'someone you vouched for',
      tip: 'The patient personally vouched for this requester — the strongest level of all. A patient mints a one-time code after matching the person by voice or video; redeeming it binds a passkey that proves the vouch from then on.',
      disabledIn: {
        request: 'Unlocks when you redeem a vouch code (or verify a vouch passkey) below.'
      } }
  ]},
  { key: 'payment', head: 'Deposit or Payment', headTip: 'Money as a spam filter and a fairness tool, paid in credits (100 for $2, bought from the host; non-refundable). Credits cover the host’s real hosting and AI costs; any surplus goes to a charity the host names. One payment covers the whole request, however many members it reaches.', options: [
    { v: 'none', label: 'None',
      tip: 'No money involved — the default. A card requiring no payment matches any request, paid or not.' },
    { v: 'spam-deposit', label: 'Spam evaluation deposit', sub: '5 credits, returnable',
      tip: 'A returnable 5-credit deposit that makes bulk spam uneconomical: returned as soon as ANY member answers (accept or decline-with-a-reason), forfeited to the host if everyone silently ignores the request until it expires (30 days).' },
    { v: 'notification-deposit', label: 'Request evaluation payment', sub: '2 credits',
      tip: 'A 2-credit payment for the work of evaluating the request, charged when the request is delivered — not returned.' },
    { v: 'sharing-payment', label: 'Payment for information', sub: '25 credits',
      tip: 'A 25-credit payment for the information itself: held when the request is sent, charged only when a member actually accepts, returned in full if nobody does. (In this phase captured payments support the host; direct patient payouts come later.)' }
  ]},
  { key: 'action', head: 'MAIA Action', headTip: 'What the patient’s MAIA does when a request matches the card. Anything NO card covers always comes to the patient as a question.',
    disabledIn: { request: REQ_NO_ACTION, simulate: 'The action comes out of the evaluation — pick the request, and the cards decide.' },
    options: [
    { v: 'deny-silent', label: 'Deny silently', sub: 'requester hears nothing', cls: 'act-deny',
      tip: 'The request is dropped. The requester never learns it was even seen — the spam answer.' },
    { v: 'deny-respond', label: 'Deny with response', sub: 'a reason for the decline', cls: 'act-deny',
      tip: 'MAIA declines and tells the requester so — but never which card decided.' },
    { v: 'ask', label: 'Ask me first', sub: 'notify me for approval', cls: 'act-ask',
      tip: 'MAIA notifies the patient and waits. This is also the DEFAULT for anything no card covers; as a card, it pins the approval step even where a broader Respond card would otherwise apply.' },
    { v: 'respond', label: 'Respond', sub: 'fulfil the request', cls: 'act-respond',
      tip: 'MAIA answers automatically with the privacy-filtered artifact — even while the patient is offline.' }
  ]}
];

/** Identity strength ladder for "minimum level" comparisons.
 *  'npi' was REMOVED from the authorable vocabulary (v1.5.173) — no UI
 *  offers it and the matrix no longer shows it — but it stays in the type
 *  and this ladder so any legacy stored card requiring it keeps its
 *  original strict meaning. Dropping it from the ladder would make
 *  `SIGNATURE_RANK[e.signature]` undefined and the comparison would let
 *  such a card match EVERY request — the exact opposite of its intent. */
const SIGNATURE_RANK: Record<Signature, number> = {
  unverified: 0,
  'verified-email': 1,
  'group-member': 2,
  npi: 3, // legacy stored cards only
  doximity: 3,
  'verified-by-me': 4 // strongest: the patient personally vouched for them
};

const partyPhrase = (e: PolicyElements): string => {
  if (e.party.type === 'group') return `Anyone in ${e.party.groupName || 'the group'}`;
  if (e.party.type === 'peer') return e.party.alias || 'This member';
  if (e.party.type === 'requester') return e.party.alias || 'This requester';
  return 'Anyone';
};

const scopePhrase = (e: PolicyElements): string =>
  e.scope === 'ah-category'
    ? `my ${e.ahCategory || 'Apple Health'} data`
    : e.scope === 'categories'
      ? `my ${listWords((e.categories || []).map(datatypeLabel))}`
      : (SCOPE_SENTENCES[e.scope] || e.scope);

const paymentPhrase = (p: Payment): string =>
  PAYMENT_OPTIONS.find((o) => o.value === p)?.label || p;

/** v3: what an add card does (mirrors addVerb in server/routes/policies.js). */
const addVerb = (card: PolicyCard): string => (card.outcome === 'allow'
  ? 'may add documents to my MAIA'
  : card.outcome === 'ask'
    ? 'needs my approval to add documents to my MAIA'
    : (card.denyMode === 'respond' ? 'is declined, with a reason, for adding documents to my MAIA' : 'is silently denied adding documents to my MAIA'));

/** v4: what an ask card does (mirrors askVerb in server/routes/policies.js). */
const askVerb = (card: PolicyCard): string => (card.outcome === 'allow'
  ? 'may get answers from'
  : card.outcome === 'ask'
    ? 'needs my approval to get answers from'
    : (card.denyMode === 'respond' ? 'is declined, with a reason, for answers from' : 'is silently denied answers from'));

/** v5: "ask MAIA anything", said only of one requester (mirrors isAskAnything in server/routes/policies.js). */
export const isAskAnything = (card: PolicyCard): boolean =>
  card.elements.action === 'ask' && card.elements.scope === 'everything' && card.elements.party.type === 'requester';

/** v7: an ask-anything card saved from edition 7 on also covers reading the records (mirrors anythingReads in server/routes/policies.js). */
export const anythingReads = (card: PolicyCard): boolean => isAskAnything(card) && (card.vocabVersion || 0) >= 7;

/** v5: what a card about asking anything does (mirrors anythingVerb in server/routes/policies.js). */
const anythingVerb = (card: PolicyCard): string => (anythingReads(card)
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

/** The deterministic plain-language projection of a card. */
export const sentenceFor = (card: PolicyCard): string => {
  const e = card.elements;
  const who = partyPhrase(e);
  const sigLabel = SIGNATURE_OPTIONS.find((o) => o.value === e.signature)?.label;
  // v5: one requester is known by their key, not by a check of who they are; v6: or as the person invited.
  const sig = e.party.type === 'requester' && e.party.invitee ? '(whom I invited)'
    : e.party.type === 'requester'
    ? (e.signature === 'unverified' ? '(from the device they asked from)' : `(from the device they asked from, with ${sigLabel} identity or stronger)`)
    : e.signature === 'unverified'
      ? '(no identity check)'
      // The top of the ladder: someone the patient invited (v6), or vouched for through a group.
      : e.signature === 'verified-by-me'
        ? (e.party.type === 'anyone' ? 'I invited' : 'whom I vouched for')
        : `with ${sigLabel} identity or stronger`;
  const why = e.purpose === 'any' ? 'for any purpose' : `for ${PURPOSE_OPTIONS.find((o) => o.value === e.purpose)?.label} use`;
  const pay = e.payment === 'none' ? '' : `, if they provide ${paymentPhrase(e.payment)}`;
  if (e.action === 'add') return `${who} ${sig} ${addVerb(card)} ${why}${pay}.`;
  if (isAskAnything(card)) {
    const names = card.outcome === 'allow' ? (e.filtered ? ', with names replaced' : ', with real names') : '';
    return `${who} ${sig} ${anythingVerb(card)} ${why}${names}${pay}.`;
  }
  const verb = e.action === 'ask' ? askVerb(card) : card.outcome === 'allow'
    ? 'may receive'
    : card.outcome === 'ask'
      ? 'needs my approval to receive'
      : (card.denyMode === 'respond' ? 'is declined, with a reason, for' : 'is silently denied');
  const what = e.scope === 'notification-only' ? 'a notification (no record data)' : scopePhrase(e);
  const filt = card.outcome === 'allow' ? (e.filtered ? ', privacy-filtered' : ', unfiltered') : '';
  return `${who} ${sig} ${verb} ${what} ${why}${filt}${pay}.`;
};

/** Does this card's constraints cover the request? (Card as pattern.) */
/** Scope containment for card matching: which REQUEST scopes a card scope
 *  covers. Everything ⊇ {not-sensitive, patient-summary, meds-allergies};
 *  not-sensitive and patient-summary each cover meds-allergies but NOT each
 *  other (the PS may contain sensitive-category content). */
const SCOPE_COVERS: Record<string, Scope[]> = {
  'everything': ['everything', 'not-sensitive', 'patient-summary', 'meds-allergies'],
  'not-sensitive': ['not-sensitive', 'meds-allergies'],
  'patient-summary': ['patient-summary', 'meds-allergies'],
  'meds-allergies': ['meds-allergies'],
  'notification-only': ['notification-only'],
  'ah-category': ['ah-category'],
  document: ['document']
};

/** v4: the record categories join the lattice in the direction that is safe
 *  for each kind of card. A card that SHARES covers a category only when it
 *  names it ('categories', or 'ah-category' for that category); a card that
 *  REFUSES or ASKS FIRST with 'everything' or 'not-sensitive' covers every
 *  category. Mirrors coveredScopes() in server/routes/policies.js. */
const coveredScopes = (card: PolicyCard): string[] => {
  const e = card.elements;
  if (e.scope === 'categories') {
    const list = e.categories || [];
    return list.includes('patient-summary') ? [...list, 'meds-allergies'] : list;
  }
  const base: string[] = SCOPE_COVERS[e.scope] || [e.scope];
  if (e.scope === 'ah-category') {
    const key = categoryKeyOf(e.ahCategory);
    return [...base, ...(e.ahCategory ? (key ? [key] : []) : CATEGORY_KEYS)];
  }
  if (card.outcome !== 'allow' && (e.scope === 'everything' || e.scope === 'not-sensitive')) return [...base, ...CATEGORY_KEYS];
  // v5: asking one requester anything covers every category: it says so.
  if (isAskAnything(card)) return [...base, ...CATEGORY_KEYS];
  return base;
};

const matches = (card: PolicyCard, req: PolicyRequest): boolean => {
  const e = card.elements;
  // v3: reading and adding never match each other; no action means read
  // (I-32). v4: a card about reading also covers asking a question. v7: an
  // ask-anything card saved from v7 on also covers reading.
  const cardAction = e.action || 'read';
  const reqAction = req.action || 'read';
  if (cardAction !== reqAction && !(cardAction === 'read' && reqAction === 'ask') && !(anythingReads(card) && reqAction === 'read')) return false;
  // A card imported from a group (provenance 'group:<id>') belongs to THAT
  // group, whatever groupId its elements embed — heals cards imported with a
  // stale id from a recreated group's policy file (trustee-0zujj2 bug).
  const cardGroupId = card.provenance && card.provenance.startsWith('group:')
    ? card.provenance.slice(6)
    : e.party.groupId;
  if (e.party.type === 'group' && (req.party.type !== 'group' || req.party.groupId !== cardGroupId)) return false;
  if (e.party.type === 'peer' && req.party.pairwiseId !== e.party.pairwiseId) return false;
  if (e.party.type === 'requester' && !(e.party.invitee
    ? !!req.party.invitee && req.party.invitee === e.party.invitee
    : !!req.party.thumbprint && req.party.thumbprint === e.party.thumbprint)) return false;
  if (e.purpose !== 'any' && e.purpose !== req.purpose) return false;
  // Scope subsumption (Cedar-style, downward): a card covers a request asking
  // for the SAME scope or a CONTAINED one — "everything" covers a Patient
  // Summary ask; a Patient Summary card covers a meds ask (the PS contains
  // the meds list). Deliberately NOT a naive chain: "not-sensitive" does NOT
  // cover the Patient Summary, because the PS can carry sensitive-category
  // content. notification-only and ah-category stay exact-match.
  // Applies to allow AND deny alike ("deny everything" blocks any data ask).
  if (!coveredScopes(card).includes(req.scope)) return false;
  // Apple Health category: a category-specific card only covers a request
  // for that same category (when both name one).
  if (e.scope === 'ah-category' && e.ahCategory && req.ahCategory && e.ahCategory !== req.ahCategory) return false;
  if (SIGNATURE_RANK[req.signature] < SIGNATURE_RANK[e.signature]) return false;
  if (e.payment !== 'none' && req.payment !== e.payment) return false;
  return true;
};

export interface PolicyDecision {
  outcome: 'allow' | 'deny' | 'ask';
  decidedBy: PolicyCard | null;
  filtered: boolean;
  /** Set when nothing was decided because sharing is off. */
  reason?: 'sharing-off';
}

export interface EvaluateOptions {
  /** Only confirmed cards take part (Personal AS edition, I-24). */
  requireConfirmed?: boolean;
  /** Anything but 'active' decides nothing: every request asks (§6.2). */
  asState?: AsState;
}

/** Deterministic evaluation, Cedar-style: forbid wins, then an explicit
 *  ASK ("ask me first" — beats permit so it can carve an approval
 *  requirement out of a broader Respond card), then permit, else ASK
 *  (the default). Disabled cards never participate. Mirrors
 *  evaluatePolicies() in server/routes/policies.js, options included. */
export const evaluate = (cards: PolicyCard[], req: PolicyRequest, opts: EvaluateOptions = {}): PolicyDecision => {
  const { requireConfirmed = false, asState = 'active' } = opts;
  if (asState !== 'active') return { outcome: 'ask', decidedBy: null, filtered: true, reason: 'sharing-off' };
  const active = cards.filter((c) => c.enabled !== false && (!requireConfirmed || !!c.confirmedAt));
  const deny = active.find((c) => c.outcome === 'deny' && matches(c, req));
  if (deny) return { outcome: 'deny', decidedBy: deny, filtered: true };
  const ask = active.find((c) => c.outcome === 'ask' && matches(c, req));
  if (ask) return { outcome: 'ask', decidedBy: ask, filtered: true };
  const allow = active.find((c) => c.outcome === 'allow' && matches(c, req));
  if (allow) return { outcome: 'allow', decidedBy: allow, filtered: allow.elements.filtered };
  return { outcome: 'ask', decidedBy: null, filtered: true };
};
