/** Why a request was not decided automatically, and the patient's options, including the smallest rule that would decide it next time (Documentation/Blinded_Notary_Spec.md §4.3). */
import { evaluateRequest, cardBlockers, normalizeCard, policySentence } from './routes/policies.js';
import { datatypeLabel, listWords } from './request-vocabulary.js';

// Every sentence here is built from the request and the rules by fixed
// templates. "AI assists, never grants": a language model may explain an
// option to the patient, but it never writes or chooses one.

// Nouns with no "my" or "your": the same words serve a sentence MAIA says
// to the patient and a button the patient presses.
const LEGACY_SCOPE_WORDS = {
  'notification-only': 'a notification',
  everything: 'everything in the record',
  'not-sensitive': 'the record except sensitive categories',
  'ah-category': 'Apple Health data',
  document: 'documents'
};
const scopeWords = (scope, req) => (scope === 'ah-category' && req.ahCategory
  ? req.ahCategory
  : LEGACY_SCOPE_WORDS[scope] || datatypeLabel(scope));
const whatWords = (scopes, req) => listWords(scopes.map((s) => scopeWords(s, req)));

const IDENTITY_WORDS = {
  unverified: 'no identity check',
  'verified-email': 'a verified email address',
  'group-member': 'membership of a group',
  npi: 'an NPI check',
  doximity: 'a Doximity check',
  'verified-by-me': 'my invitation'
};
const PAYMENT_WORDS = {
  'spam-deposit': 'a returnable spam deposit',
  'notification-deposit': 'a notification deposit',
  'ai-prepay': 'prepayment of AI costs',
  'sharing-payment': 'a sharing payment'
};
/** Who a rule for "requesters like this one" covers, by the identity the request proved. */
const CLASS_WORDS = {
  unverified: 'anyone, with no identity check',
  'verified-email': 'anyone who verifies an email address',
  'group-member': 'any member of my groups',
  npi: 'anyone with an NPI check',
  doximity: 'anyone with a Doximity check',
  'verified-by-me': 'anyone I invite'
};

const quote = (card) => `“${card.authoredSentence || policySentence(card)}”`;

/** "shares Lab Results with", by what the request does. A question is a kind of sharing. */
const doesWords = (req, what) => (req.action === 'add' ? 'accepts documents from' : `shares ${what} with`);

/** One sentence on why an allow rule that fails a single element did not apply. */
const nearMissSentence = (card, blocker, req) => {
  const e = card.elements;
  if (blocker === 'purpose') return `Your rule ${quote(card)} is for ${e.purpose} use, and this request is for ${req.purpose === 'any' ? 'any purpose' : `${req.purpose} use`}.`;
  if (blocker === 'signature') return `Your rule ${quote(card)} needs ${IDENTITY_WORDS[e.signature] || e.signature}${e.signature === 'verified-by-me' ? '' : ' or stronger'}, and this request came with ${IDENTITY_WORDS[req.signature] || req.signature}.`;
  if (blocker === 'payment') return `Your rule ${quote(card)} needs ${PAYMENT_WORDS[e.payment] || e.payment}, and none came with this request.`;
  if (blocker === 'party') return `Your rule ${quote(card)} is for ${e.party.type === 'group' ? `members of ${e.party.groupName || 'a group'}` : (e.party.alias || 'one member')}, and this request came from someone else.`;
  if (blocker === 'action') return `Your rule ${quote(card)} lets them ask questions, and this request is for the records themselves.`;
  return null;
};

const usable = (cards, requireConfirmed) =>
  (cards || []).filter((c) => c && c.enabled !== false && (!requireConfirmed || !!c.confirmedAt));

/**
 * The rule the patient could save so that a request like this one is
 * shared without asking: the same purpose and payment, the scopes no rule
 * covers yet, and `party`. It goes through normalizeCard, so an option is
 * never a card the patient could not have written.
 *
 * A question is offered a rule about sharing, which covers questions too.
 * One question can draw out most of a category, so a rule for questions
 * alone would promise a limit it does not keep, and two kinds of rule for
 * the same records confuse the patient (spec §4.3, open issue 12).
 */
const ruleFor = (req, scopes, party, { invited }) => normalizeCard({
  outcome: 'allow',
  enabled: true,
  provenance: 'user',
  createdFrom: 'request',
  elements: {
    party,
    ...(req.action === 'add' ? { action: 'add' } : {}),
    purpose: req.purpose,
    ...(req.scopes
      ? { scope: 'categories', categories: scopes }
      : { scope: scopes[0], ...(req.ahCategory ? { ahCategory: req.ahCategory } : {}) }),
    // Someone the patient invited gets identified answers by default;
    // everyone else gets the privacy-filtered form (spec §1.1).
    filtered: !invited,
    signature: req.signature,
    payment: req.payment || 'none'
  }
});

/**
 * v5: the rule that lets this one requester ask MAIA anything, answered
 * from the whole record (policies.js isAskAnything); from v7 it lets them
 * read the records too (anythingReads). Offered on a question or a read
 * whose requester signed with a key, the only way MAIA knows them again.
 */
const anythingFor = (req, alias, { invited }) => normalizeCard({
  outcome: 'allow',
  enabled: true,
  provenance: 'user',
  createdFrom: 'request',
  elements: {
    // The person the patient invited, on any device they sign in from (v6); else this device's key (v5).
    party: { type: 'requester', ...(req.party.invitee ? { invitee: req.party.invitee } : { thumbprint: req.party.thumbprint }), alias },
    action: 'ask',
    purpose: 'any',
    scope: 'everything',
    filtered: !invited,
    signature: req.signature,
    payment: 'none'
  }
});

const alwaysLabel = (req, what, who) => (req.action === 'add'
  ? `Always accept documents from ${who}`
  : `Always share ${what} with ${who}`);
const onceLabel = (req) => (req.action === 'add' ? 'Accept this one' : req.action === 'ask' ? 'Answer once' : 'Share once');

/**
 * Explain a decision to the patient.
 *
 * `req` is the evaluator's input (gnap/grants.js toPolicyRequest); `opts`
 * are evaluationOptionsFor(userDoc); `names` are what the patient calls the
 * requester and their group, when known.
 *
 * → { outcome, parts, reasons, options }
 *   parts    what each requested scope came to: { scope, label, outcome, sentence }
 *   reasons  why it was not shared automatically: { code, sentence }
 *   options  what the patient can do: { kind: 'once' | 'rule' | 'less' | 'edit-rule' | 'not-now', label, … };
 *            a rule letting this requester ask anything has `anything: true`
 * A request the rules share has no reasons and no options; one they refuse
 * has the refusing rule as its reason and no options.
 */
export function explainDecision(cards, req, opts = {}, names = {}) {
  const { requireConfirmed = false, asState = 'active' } = opts;
  const decided = evaluateRequest(cards, req, opts);
  // The rules as they would decide with sharing on: what the patient needs
  // to see even while sharing is off.
  const byRules = asState === 'active' ? decided : evaluateRequest(cards, req, { ...opts, asState: 'active' });
  const parts = byRules.parts.map((p) => ({
    scope: p.scope,
    label: scopeWords(p.scope, req),
    outcome: p.outcome,
    sentence: p.decidedBy ? (p.decidedBy.authoredSentence || policySentence(p.decidedBy)) : null
  }));
  if (decided.outcome === 'allow') return { outcome: 'allow', parts, reasons: [], options: [] };
  if (decided.outcome === 'deny') {
    return { outcome: 'deny', parts, reasons: [{ code: 'deny-rule', sentence: `Your rule ${quote(decided.decidedBy)} refuses this.` }], options: [] };
  }

  const reasons = [];
  if (asState !== 'active') {
    reasons.push({
      code: 'sharing-off',
      sentence: asState === 'paused'
        ? 'Sharing is paused, so MAIA asks you about every request.'
        : 'Sharing is not turned on yet, so MAIA asks you about every request.'
    });
  }
  if (byRules.outcome === 'deny') {
    // Sharing is off, and a rule would refuse this once it is on.
    reasons.push({ code: 'deny-rule', sentence: `Your rule ${quote(byRules.decidedBy)} refuses this.` });
    return { outcome: 'ask', parts, reasons, options: [{ kind: 'once', label: onceLabel(req) }, { kind: 'not-now', label: 'Not now' }] };
  }

  // Rules that say to ask first.
  const askRules = [...new Set(byRules.parts.filter((p) => p.outcome === 'ask' && p.decidedBy).map((p) => p.decidedBy))];
  for (const c of askRules) reasons.push({ code: 'ask-rule', policyId: c.id || null, sentence: `Your rule ${quote(c)} says to ask you first.` });

  // Scopes no rule covers.
  const allowed = byRules.parts.filter((p) => p.outcome === 'allow').map((p) => p.scope);
  const uncovered = byRules.parts.filter((p) => p.outcome === 'ask' && !p.decidedBy).map((p) => p.scope);
  if (uncovered.length) {
    reasons.push(allowed.length
      ? { code: 'partly-covered', sentence: `Your rules already cover ${whatWords(allowed, req)}, but not ${whatWords(uncovered, req)}.` }
      : { code: 'no-rule', sentence: `None of your rules ${doesWords(req, whatWords(uncovered, req))} this requester.` });

    // Rules that came close: one element away, for a scope they do cover.
    const seen = new Set();
    for (const c of usable(cards, requireConfirmed).filter((x) => x.outcome === 'allow')) {
      for (const scope of uncovered) {
        const blockers = cardBlockers(c, { ...req, scope });
        if (blockers.length !== 1 || blockers[0] === 'scope' || seen.has(c)) continue;
        const sentence = nearMissSentence(c, blockers[0], req);
        if (sentence) { seen.add(c); reasons.push({ code: `rule-${blockers[0]}`, policyId: c.id || null, sentence }); }
      }
      if (seen.size >= 2) break;
    }
    // A rule that would share this, waiting to be confirmed (I-24).
    if (requireConfirmed) {
      const waiting = (cards || []).find((c) => c && c.enabled !== false && !c.confirmedAt && c.outcome === 'allow'
        && uncovered.some((scope) => cardBlockers(c, { ...req, scope }).length === 0));
      if (waiting) reasons.push({ code: 'unconfirmed-rule', policyId: waiting.id || null, sentence: `Your rule ${quote(waiting)} would share this once you confirm it.` });
    }
  }

  const options = [{ kind: 'once', label: onceLabel(req) }];
  if (uncovered.length) {
    const invited = req.signature === 'verified-by-me';
    const what = whatWords(uncovered, req);
    const add = (who, whoWords, party, extra = {}) => {
      const card = ruleFor(req, uncovered, party, { invited });
      if (card) options.push({ kind: 'rule', who, label: alwaysLabel(req, what, whoWords), card, sentence: card.authoredSentence, ...extra });
    };
    if (req.party?.pairwiseId) {
      add('requester', names.requester || 'this member', { type: 'peer', pairwiseId: req.party.pairwiseId, alias: names.requester || '' });
    }
    if (req.party?.type === 'group' && req.party.groupId) {
      add('group', `anyone in ${names.group || 'this group'}`, { type: 'group', groupId: req.party.groupId, groupName: names.group || '' });
    } else {
      // A rule with no identity check covers everyone who finds the request link.
      add('class', CLASS_WORDS[req.signature] || 'requesters like this one', { type: 'anyone' }, req.signature === 'unverified' ? { broad: true } : {});
    }
    if (req.action !== 'add' && req.party?.thumbprint) {
      const card = anythingFor(req, names.requester || '', { invited });
      if (card) options.push({ kind: 'rule', who: 'requester', anything: true, label: `Let ${names.requester || 'this requester'} see my records and ask MAIA anything`, card, sentence: card.authoredSentence });
    }
  }
  if (allowed.length && allowed.length < byRules.parts.length) {
    options.push({ kind: 'less', scopes: allowed, label: `${req.action === 'ask' ? 'Answer from' : 'Share'} only ${whatWords(allowed, req)}` });
  }
  for (const c of askRules) options.push({ kind: 'edit-rule', policyId: c.id || null, label: 'Change the rule that says to ask first', sentence: c.authoredSentence || policySentence(c) });
  options.push({ kind: 'not-now', label: 'Not now' });
  return { outcome: 'ask', parts, reasons, options };
}
