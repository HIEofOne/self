/**
 * The shared request vocabulary (vocabulary v4 to v6, Blinded_Notary_Spec.md
 * §3.2.1 and §4.3): record categories and the "ask" action in rules, a
 * request for several categories at once, and what the patient is told
 * when a request is not shared automatically. The specification, the
 * server and the browser twin must name the same things.
 */
import { describe, it, expect, afterAll } from 'vitest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import {
  ACCESS_TYPE_V2, RECORD_CATEGORIES, VERIFIED_DOCUMENTS, REQUEST_DATATYPES, REQUEST_PURPOSES,
  parseAccessV2, categoryKeyOf, listWords
} from '../../server/request-vocabulary.js';
import {
  normalizeCard, policySentence, evaluatePolicies, evaluateRequest, evaluationOptionsFor,
  cardBlockers, isAskAnything, POLICY_VOCAB_VERSION, POLICY_SCOPES, READ_SCOPES, POLICY_PURPOSES
} from '../../server/routes/policies.js';
import { explainDecision } from '../../server/policy-explain.js';
import { toPolicyRequest, decideGrant, artifactFor, parseGrantRequest } from '../../server/gnap/grants.js';
import {
  evaluate, sentenceFor, RECORD_CATEGORIES as CLIENT_CATEGORIES, VERIFIED_DOCUMENTS as CLIENT_DOCUMENTS,
  categoryKeyOf as clientCategoryKeyOf, isAskAnything as clientIsAskAnything, POLICY_VOCAB_VERSION as CLIENT_VOCAB_VERSION
} from '../../src/utils/policyCards';
import { EDITIONS, getEdition, setEditionForTests } from '../../server/edition.js';

const originalEdition = getEdition();
afterAll(() => setEditionForTests(originalEdition));

const SPEC = readFileSync(fileURLToPath(new URL('../../Documentation/Blinded_Notary_Spec.md', import.meta.url)), 'utf8');

const CONFIRMED = '2026-12-11T12:00:00Z';
let n = 0;
/** A stored, confirmed card. */
const card = (outcome, elements = {}, over = {}) => {
  const c = normalizeCard({
    outcome, enabled: true, provenance: 'user',
    elements: { party: { type: 'anyone' }, purpose: 'clinical', scope: 'patient-summary', filtered: true, signature: 'verified-email', payment: 'none', ...elements },
    ...over
  });
  return c && { id: `pol_${++n}`, ...c, confirmedAt: CONFIRMED, ...(over.unconfirmed ? { confirmedAt: undefined } : {}) };
};
const req = (over = {}) => ({ party: { type: 'anyone' }, purpose: 'clinical', scope: 'lab-results', signature: 'verified-email', payment: 'none', ...over });
/** Both matchers must agree on every single-scope request. */
const both = (cards, r, opts) => {
  const server = evaluatePolicies(cards, r, opts);
  const client = evaluate(cards, r, opts);
  expect(client.outcome).toBe(server.outcome);
  expect(client.decidedBy?.id ?? null).toBe(server.decidedBy?.id ?? null);
  return server;
};

describe('the vocabulary is the same in the specification, the server and the browser', () => {
  it('server and browser list the same categories and documents', () => {
    expect(CLIENT_CATEGORIES).toEqual(RECORD_CATEGORIES.map(({ key, label }) => ({ key, label })));
    expect(CLIENT_DOCUMENTS).toEqual(VERIFIED_DOCUMENTS.map(({ key, label }) => ({ key, label })));
    for (const name of ['Lab Results', 'Clinical Vitals', 'Medication Records', 'lab results', 'Other']) {
      expect(clientCategoryKeyOf(name)).toBe(categoryKeyOf(name));
    }
    expect(categoryKeyOf('Lab Results')).toBe('lab-results');
    expect(categoryKeyOf('Patient Summary')).toBeNull(); // a document, not a category
  });

  it('the specification\'s category table names each datatype with its FHIR equivalent', () => {
    for (const d of [...RECORD_CATEGORIES, ...VERIFIED_DOCUMENTS]) {
      const row = SPEC.split('\n').find((l) => l.startsWith(`| ${d.key} |`));
      expect(row, `no row for ${d.key}`).toBeTruthy();
      for (const f of d.fhir) expect(row).toContain(f);
    }
  });

  it('the specification\'s example request (Listing 5) is a valid v2 access', () => {
    const listing = SPEC.slice(SPEC.indexOf('*Listing 5:'));
    const json = listing.slice(listing.indexOf('```json') + 7, listing.indexOf('```', listing.indexOf('```json') + 7));
    const parsed = parseAccessV2(JSON.parse(json));
    expect(parsed.ok).toBe(true);
    expect(parsed.access).toMatchObject({ actions: ['ask'], datatypes: ['lab-results', 'medication-records'], purpose: 'clinical', form: 'identified' });
  });

  it('a request names a purpose a rule can also name, and the older scope lists are unchanged', () => {
    for (const p of REQUEST_PURPOSES) expect(POLICY_PURPOSES).toContain(p);
    expect(POLICY_SCOPES).toEqual(['notification-only', 'meds-allergies', 'patient-summary', 'not-sensitive', 'everything', 'ah-category', 'document']);
    expect(READ_SCOPES).not.toContain('categories');
  });
});

describe('a v2 access request', () => {
  const ok = (over = {}) => ({ type: ACCESS_TYPE_V2, actions: ['read'], datatypes: ['lab-results'], purpose: 'clinical', ...over });

  it('puts datatypes in vocabulary order and keeps the period, question and form', () => {
    const p = parseAccessV2(ok({ actions: ['ask'], datatypes: ['patient-summary', 'allergies'], period: { start: '2026-01-01', end: '2026-06-30' }, question: '  Any drug allergies?  ', form: 'pseudonymized' }));
    expect(p).toEqual({
      ok: true,
      access: { type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['allergies', 'patient-summary'], purpose: 'clinical', period: { start: '2026-01-01', end: '2026-06-30' }, question: 'Any drug allergies?', form: 'pseudonymized' }
    });
  });

  it.each([
    ['an unknown datatype', { datatypes: ['lab-results', 'genomics'] }],
    ['an older scope name', { datatypes: ['everything'] }],
    ['a repeated datatype', { datatypes: ['lab-results', 'lab-results'] }],
    ['no datatypes', { datatypes: [] }],
    ['an unknown action', { actions: ['add'] }],
    ['two actions', { actions: ['read', 'ask'] }],
    ['no purpose', { purpose: undefined }],
    ['the purpose "any"', { purpose: 'any' }],
    ['a question on a read', { question: 'Why?' }],
    ['ask without a question', { actions: ['ask'] }],
    ['a question that is too long', { actions: ['ask'], question: 'x'.repeat(501) }],
    ['an impossible date', { period: { start: '2026-02-30' } }],
    ['a period that runs backwards', { period: { start: '2026-06-01', end: '2026-01-01' } }],
    ['an empty period', { period: {} }],
    ['an unknown form', { form: 'raw' }],
    ['an unknown member', { locations: ['https://rs.example.org/fhir'] }],
    ['the v1 type', { type: 'urn:maia:access:record:v1' }]
  ])('refuses %s', (_name, over) => {
    expect(parseAccessV2(ok(over)).ok).toBe(false);
  });

  it('the request endpoint reads it with the same rules (gnap-categories.test.js follows it to the resource server)', () => {
    const body = (access) => ({ access_token: { access: [access] }, client: { key: { proof: 'httpsig', jwk: {} } } });
    // A request the vocabulary refuses is refused for the vocabulary's reason, before the client is looked at.
    expect(() => parseGrantRequest(body(ok({ datatypes: ['everything'] })))).toThrow(/datatypes must be one or more of/);
    expect(() => parseGrantRequest(body(ok()))).toThrow(/client\.key\.jwk must be a public Ed25519 JWK/);
    expect(() => parseGrantRequest(body(ok({ type: 'urn:maia:access:record:v9' })))).toThrow(/access type must be urn:maia:access:record:v1 or urn:maia:access:record:v2/);
  });

  it('becomes an evaluator request with one scope per datatype', () => {
    const { access } = parseAccessV2(ok({ actions: ['ask'], datatypes: ['lab-results', 'meds-allergies'], question: 'A1c?' }));
    expect(toPolicyRequest(access, { verifiedEmail: true })).toEqual({
      party: { type: 'anyone' }, action: 'ask', purpose: 'clinical', scopes: ['lab-results', 'meds-allergies'], signature: 'verified-email', payment: 'none'
    });
    expect(toPolicyRequest(parseAccessV2(ok()).access).action).toBeUndefined();
  });
});

describe('rules, vocabulary v4', () => {
  it('a categories card lists its categories in order, is stamped v4 or later, and reads as a sentence', () => {
    const c = card('allow', { scope: 'categories', categories: ['lab-results', 'conditions'] });
    expect(c.elements.categories).toEqual(['conditions', 'lab-results']);
    expect(c.vocabVersion).toBe(POLICY_VOCAB_VERSION);
    expect(normalizeCard({ ...c, vocabVersion: 4 }).vocabVersion).toBe(4);
    expect(normalizeCard({ ...c, vocabVersion: 2 }).vocabVersion).toBe(4);
    expect(c.authoredSentence).toBe('Anyone with verified-email identity or stronger may receive my Conditions and Lab Results for clinical use, privacy-filtered.');
    expect(sentenceFor(c)).toContain('may receive my Conditions and Lab Results for Clinical use, privacy-filtered');
  });

  it('an ask card reads as answering questions, in both twins', () => {
    const c = card('allow', { action: 'ask', scope: 'categories', categories: ['lab-results'], filtered: false, signature: 'verified-by-me' });
    expect(c.elements.action).toBe('ask');
    expect(normalizeCard({ ...c, vocabVersion: 1 }).vocabVersion).toBe(4);
    expect(policySentence(c)).toBe('Anyone I invited may get answers from my Lab Results for clinical use, unfiltered.');
    expect(sentenceFor(c)).toContain('may get answers from my Lab Results');
    expect(policySentence(card('ask', { action: 'ask' }))).toContain('needs my approval to get answers from my Patient Summary');
    expect(policySentence(card('deny', { action: 'ask' }))).toContain('is silently denied answers from my Patient Summary');
  });

  it('refuses a categories card with no, unknown or repeated categories, and an ask about a notification', () => {
    expect(card('allow', { scope: 'categories' })).toBeNull();
    expect(card('allow', { scope: 'categories', categories: [] })).toBeNull();
    expect(card('allow', { scope: 'categories', categories: ['genomics'] })).toBeNull();
    expect(card('allow', { scope: 'categories', categories: ['allergies', 'allergies'] })).toBeNull();
    expect(card('allow', { action: 'ask', scope: 'notification-only' })).toBeNull();
    expect(card('allow', { action: 'ask', scope: 'document' })).toBeNull();
  });

  it('a card written before v4 keeps its stamp and its sentence', () => {
    const c = normalizeCard({ outcome: 'allow', vocabVersion: 3, elements: { party: { type: 'anyone' }, purpose: 'clinical', scope: 'everything', filtered: true, signature: 'verified-email', payment: 'none' } });
    expect(c.vocabVersion).toBe(3);
    expect(c.elements.action).toBeUndefined();
    expect(c.authoredSentence).toBe('Anyone with verified-email identity or stronger may receive everything in my record for clinical use, privacy-filtered.');
  });

  it('a rule that shares covers a category only when it names it', () => {
    expect(both([card('allow', { scope: 'everything' })], req()).outcome).toBe('ask');
    expect(both([card('allow', { scope: 'not-sensitive' })], req()).outcome).toBe('ask');
    expect(both([card('allow', { scope: 'patient-summary' })], req()).outcome).toBe('ask');
    expect(both([card('allow', { scope: 'categories', categories: ['conditions'] })], req()).outcome).toBe('ask');
    expect(both([card('allow', { scope: 'categories', categories: ['conditions', 'lab-results'] })], req()).outcome).toBe('allow');
  });

  it('a rule that refuses or asks first for "everything" also covers every category', () => {
    const allowLabs = card('allow', { scope: 'categories', categories: ['lab-results'] });
    expect(both([card('deny', { scope: 'everything' }), allowLabs], req()).outcome).toBe('deny');
    expect(both([card('deny', { scope: 'not-sensitive' }), allowLabs], req()).outcome).toBe('deny');
    expect(both([card('ask', { scope: 'everything' }), allowLabs], req()).outcome).toBe('ask');
    // A refusal that names the Patient Summary stays about the Patient Summary.
    expect(both([card('deny', { scope: 'patient-summary' }), allowLabs], req()).outcome).toBe('allow');
  });

  it('an older Apple Health rule covers the category it names, and only that one', () => {
    const labs = card('allow', { scope: 'ah-category', ahCategory: 'Lab Results' });
    expect(both([labs], req()).outcome).toBe('allow');
    expect(both([labs], req({ scope: 'conditions' })).outcome).toBe('ask');
    // …and still decides the older request form exactly as before.
    expect(both([labs], req({ scope: 'ah-category', ahCategory: 'Lab Results' })).outcome).toBe('allow');
    expect(both([labs], req({ scope: 'ah-category', ahCategory: 'Conditions' })).outcome).toBe('ask');
    // With no category named it covers them all.
    expect(both([card('allow', { scope: 'ah-category' })], req({ scope: 'procedures' })).outcome).toBe('allow');
    expect(both([card('allow', { scope: 'ah-category' })], req({ scope: 'patient-summary' })).outcome).toBe('ask');
  });

  it('a categories rule that names the Patient Summary covers the medications in it', () => {
    const c = card('allow', { scope: 'categories', categories: ['patient-summary'] });
    expect(both([c], req({ scope: 'meds-allergies' })).outcome).toBe('allow');
    expect(both([c], req({ scope: 'patient-summary' })).outcome).toBe('allow');
    expect(both([c], req({ scope: 'everything' })).outcome).toBe('ask');
  });

  it('a rule about reading also covers a question; a rule about questions never covers a read', () => {
    const read = card('allow', { scope: 'categories', categories: ['lab-results'] });
    const ask = card('allow', { action: 'ask', scope: 'categories', categories: ['lab-results'] });
    expect(both([read], req({ action: 'ask' })).outcome).toBe('allow');
    expect(both([ask], req({ action: 'ask' })).outcome).toBe('allow');
    expect(both([ask], req()).outcome).toBe('ask');
    // A rule that refuses a read refuses the question too; a document rule covers neither.
    expect(both([card('deny', { scope: 'everything' }), ask], req({ action: 'ask' })).outcome).toBe('deny');
    expect(both([read], req({ action: 'add', scope: 'document' })).outcome).toBe('ask');
    expect(cardBlockers(ask, req())).toEqual(['action']);
  });

  it('cardBlockers names every element a request fails', () => {
    const c = card('allow', { party: { type: 'group', groupId: 'g1', groupName: 'Clinic' }, purpose: 'research', scope: 'meds-allergies', signature: 'verified-by-me', payment: 'spam-deposit' });
    expect(cardBlockers(c, req())).toEqual(['party', 'purpose', 'scope', 'signature', 'payment']);
    expect(cardBlockers(c, { party: { type: 'group', groupId: 'g1' }, purpose: 'research', scope: 'meds-allergies', signature: 'verified-by-me', payment: 'spam-deposit' })).toEqual([]);
  });
});

describe('rules, vocabulary v5: one requester, who may ask anything', () => {
  const KEY = 'A'.repeat(43);
  const OTHER = 'B'.repeat(43);
  const anything = (over = {}) => card('allow', {
    party: { type: 'requester', thumbprint: KEY, alias: 'Dr. Lee' }, action: 'ask', purpose: 'any', scope: 'everything', signature: 'unverified', ...over
  });

  it('is edition 7 in the server and the browser (v5 and v6 cards are still understood)', () => {
    expect(POLICY_VOCAB_VERSION).toBe(7);
    expect(CLIENT_VOCAB_VERSION).toBe(POLICY_VOCAB_VERSION);
  });

  it('a requester card names a key and a name, is stamped v5 or later, and reads as a sentence in both twins', () => {
    const c = anything();
    expect(c.elements.party).toEqual({ type: 'requester', thumbprint: KEY, alias: 'Dr. Lee' });
    expect(c.vocabVersion).toBe(7);
    expect(normalizeCard({ ...c, vocabVersion: 4 }).vocabVersion).toBe(5);
    expect(isAskAnything(c)).toBe(true);
    expect(clientIsAskAnything(c)).toBe(true);
    // v7: it reads the records too, and says so; a v5 card keeps its edition and its words.
    expect(c.authoredSentence).toBe('Dr. Lee (from the device they asked from) may read my records and ask MAIA anything about them for any purpose, with names replaced.');
    expect(sentenceFor(c)).toBe(c.authoredSentence);
    const v5 = normalizeCard({ ...c, vocabVersion: 5 });
    expect(v5.authoredSentence).toBe('Dr. Lee (from the device they asked from) may ask MAIA anything about my record for any purpose, with names replaced.');
    expect(sentenceFor(v5)).toBe(v5.authoredSentence);
    expect(policySentence({ ...c, elements: { ...c.elements, filtered: false } })).toContain('with real names');
    // About reading, it reads like any other card, named for the one requester.
    const read = card('allow', { party: { type: 'requester', thumbprint: KEY, alias: 'Dr. Lee' }, scope: 'patient-summary', signature: 'unverified' });
    expect(read.authoredSentence).toBe('Dr. Lee (from the device they asked from) may receive my Patient Summary for clinical use, privacy-filtered.');
    expect(sentenceFor(read)).toContain('Dr. Lee (from the device they asked from) may receive my Patient Summary');
  });

  it('refuses a requester card without a key, and "ask anything" said of anyone but one requester', () => {
    expect(card('allow', { party: { type: 'requester', alias: 'Dr. Lee' } })).toBeNull();
    expect(card('allow', { party: { type: 'requester', thumbprint: 'short' } })).toBeNull();
    expect(card('allow', { action: 'ask', scope: 'everything' })).toBeNull();
    expect(card('allow', { action: 'ask', scope: 'everything', party: { type: 'group', groupId: 'g1', groupName: 'G' } })).toBeNull();
    expect(card('allow', { action: 'ask', scope: 'everything', party: { type: 'peer', pairwiseId: 'p1' } })).toBeNull();
    // Reading everything stays what it was.
    expect(isAskAnything(card('allow', { scope: 'everything' }))).toBe(false);
  });

  it('matches only a request signed with that key, for a question about anything, and (v7) a read; a card saved before v7 never a read', () => {
    const mine = { party: { type: 'anyone', thumbprint: KEY }, action: 'ask', signature: 'unverified' };
    const reading = { party: { type: 'anyone', thumbprint: KEY }, signature: 'unverified' };
    const v6 = normalizeCard({ ...anything(), vocabVersion: 6 });
    for (const scope of ['lab-results', 'conditions', 'clinical-notes', 'patient-summary', 'meds-allergies', 'everything']) {
      expect(both([anything()], req({ ...mine, scope })).outcome, scope).toBe('allow');
      expect(both([anything()], req({ ...reading, scope })).outcome, `read ${scope}`).toBe('allow');
      expect(both([v6], req({ ...mine, scope })).outcome, `v6 ${scope}`).toBe('allow');
      expect(both([v6], req({ ...reading, scope })).outcome, `v6 read ${scope}`).toBe('ask');
    }
    expect(cardBlockers(v6, req(reading))).toEqual(['action']);
    expect(both([anything()], req({ ...mine, party: { type: 'anyone', thumbprint: OTHER } })).outcome).toBe('ask');
    expect(both([anything()], req({ ...mine, party: { type: 'anyone' } })).outcome).toBe('ask');
    expect(both([anything()], req({ ...reading, party: { type: 'anyone', thumbprint: OTHER } })).outcome).toBe('ask');
    // Adding is never covered.
    expect(both([anything()], req({ ...reading, action: 'add', scope: 'document' })).outcome).not.toBe('allow');
    expect(cardBlockers(anything(), req({ ...mine, party: { type: 'anyone', thumbprint: OTHER } }))).toEqual(['party']);
    // A refusal still wins.
    expect(both([anything(), card('deny', { scope: 'categories', categories: ['lab-results'], signature: 'unverified' })], req(mine)).outcome).toBe('deny');
    // Every request a client signs says which key signed it.
    const { access } = parseAccessV2({ type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['lab-results'], purpose: 'clinical', question: 'A1c?' });
    expect(toPolicyRequest(access, { thumbprint: KEY }).party).toEqual({ type: 'anyone', thumbprint: KEY });
  });

  it('is offered on a question from someone who signed, with the name they gave', () => {
    const r = { party: { type: 'anyone', thumbprint: KEY }, action: 'ask', purpose: 'clinical', scopes: ['lab-results'], signature: 'unverified', payment: 'none' };
    const x = explainDecision([], r, { requireConfirmed: true, asState: 'active' }, { requester: 'Dr. Lee' });
    const offer = x.options.find((o) => o.anything);
    expect(offer).toMatchObject({ kind: 'rule', who: 'requester', label: 'Let Dr. Lee see my records and ask MAIA anything' });
    expect(offer.card.elements).toMatchObject({ party: { type: 'requester', thumbprint: KEY, alias: 'Dr. Lee' }, action: 'ask', scope: 'everything', purpose: 'any', filtered: true });
    expect(offer.sentence).toBe(offer.card.authoredSentence);
    // On a read too (v7), and not without a key.
    expect(explainDecision([], { ...r, action: undefined }, {}, { requester: 'Dr. Lee' }).options.some((o) => o.anything)).toBe(true);
    expect(explainDecision([], { ...r, party: { type: 'anyone' } }, {}, { requester: 'Dr. Lee' }).options.some((o) => o.anything)).toBe(false);
  });
});

describe('rules, vocabulary v6: someone the patient invited', () => {
  const SUBJECT = 'S'.repeat(22);
  const KEY = 'A'.repeat(43);
  const invited = (over = {}) => card('allow', {
    party: { type: 'requester', invitee: SUBJECT, alias: 'Dr. Lee' }, action: 'ask', purpose: 'any', scope: 'everything', filtered: false, signature: 'verified-by-me', ...over
  });

  it('names the person, not a device, is stamped v6 or later, and reads "whom I invited" in both twins', () => {
    const c = invited();
    expect(c.elements.party).toEqual({ type: 'requester', invitee: SUBJECT, alias: 'Dr. Lee' });
    expect(c.vocabVersion).toBe(7);
    expect(normalizeCard({ ...c, vocabVersion: 5 }).vocabVersion).toBe(6);
    expect(isAskAnything(c)).toBe(true);
    expect(c.authoredSentence).toBe('Dr. Lee (whom I invited) may read my records and ask MAIA anything about them for any purpose, with real names.');
    expect(sentenceFor(c)).toBe(c.authoredSentence);
    // A key-named card from v5 is still understood, and still stamped v5 or later.
    expect(card('allow', { party: { type: 'requester', thumbprint: KEY, alias: 'Dr. Lee' }, action: 'ask', purpose: 'any', scope: 'everything', signature: 'unverified' }).elements.party.thumbprint).toBe(KEY);
  });

  it('names exactly one of a person or a key', () => {
    expect(card('allow', { party: { type: 'requester', invitee: SUBJECT, thumbprint: KEY } })).toBeNull();
    expect(card('allow', { party: { type: 'requester', invitee: 'short' } })).toBeNull();
  });

  it('matches that person on any device, and no one else', () => {
    const theirs = { party: { type: 'anyone', thumbprint: KEY, invitee: SUBJECT }, action: 'ask', signature: 'verified-by-me' };
    expect(both([invited()], req(theirs)).outcome).toBe('allow');
    // Another of their devices: another key, the same person.
    expect(both([invited()], req({ ...theirs, party: { type: 'anyone', thumbprint: 'B'.repeat(43), invitee: SUBJECT } })).outcome).toBe('allow');
    // Someone else, or the same key not invited.
    expect(both([invited()], req({ ...theirs, party: { type: 'anyone', thumbprint: KEY, invitee: 'T'.repeat(22) } })).outcome).toBe('ask');
    expect(both([invited()], req({ ...theirs, party: { type: 'anyone', thumbprint: KEY } })).outcome).toBe('ask');
    expect(cardBlockers(invited(), req({ ...theirs, party: { type: 'anyone', thumbprint: KEY } }))).toEqual(['party']);
  });

  it('a request from them counts as verified by the patient, and offers the rule for them with real names', () => {
    const { access } = parseAccessV2({ type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['lab-results'], purpose: 'clinical', question: 'A1c?' });
    const r = toPolicyRequest(access, { thumbprint: KEY, invitee: SUBJECT, verifiedEmail: true });
    expect(r.party).toEqual({ type: 'anyone', thumbprint: KEY, invitee: SUBJECT });
    expect(r.signature).toBe('verified-by-me');
    const offer = explainDecision([], r, { requireConfirmed: true, asState: 'active' }, { requester: 'Dr. Lee' }).options.find((o) => o.anything);
    expect(offer.card.elements).toMatchObject({ party: { type: 'requester', invitee: SUBJECT, alias: 'Dr. Lee' }, filtered: false, signature: 'verified-by-me' });
    expect(offer.sentence).toBe('Dr. Lee (whom I invited) may read my records and ask MAIA anything about them for any purpose, with real names.');
  });
});

describe('a request for several categories', () => {
  const labs = card('allow', { scope: 'categories', categories: ['lab-results'] });
  const meds = card('allow', { scope: 'meds-allergies' });
  const many = (scopes, over = {}) => req({ scope: undefined, scopes, ...over });

  it('is shared when every part is, and says which rule covered each part', () => {
    const d = evaluateRequest([labs, meds], many(['lab-results', 'meds-allergies']));
    expect(d.outcome).toBe('allow');
    expect(d.parts.map((p) => [p.scope, p.outcome, p.decidedBy.id])).toEqual([['lab-results', 'allow', labs.id], ['meds-allergies', 'allow', meds.id]]);
  });

  it('asks when any part has no rule, and refuses when any part is refused', () => {
    const partly = evaluateRequest([meds], many(['lab-results', 'meds-allergies']));
    expect(partly.outcome).toBe('ask');
    expect(partly.decidedBy).toBeNull();
    expect(partly.parts.map((p) => p.outcome)).toEqual(['ask', 'allow']);
    const refused = evaluateRequest([labs, meds, card('deny', { scope: 'categories', categories: ['lab-results'] })], many(['lab-results', 'meds-allergies']));
    expect(refused.outcome).toBe('deny');
    expect(refused.decidedBy.outcome).toBe('deny');
  });

  it('with one scope decides exactly as evaluatePolicies does', () => {
    for (const cards of [[labs], [meds], [card('deny', { scope: 'everything' })], []]) {
      const one = evaluatePolicies(cards, req());
      const viaScopes = evaluateRequest(cards, many(['lab-results']));
      const viaScope = evaluateRequest(cards, req());
      expect([viaScopes.outcome, viaScopes.decidedBy]).toEqual([one.outcome, one.decidedBy]);
      expect([viaScope.outcome, viaScope.decidedBy]).toEqual([one.outcome, one.decidedBy]);
    }
    expect(evaluateRequest([labs], req(), { asState: 'paused' })).toMatchObject({ outcome: 'ask', reason: 'sharing-off' });
  });
});

describe('telling the patient why a request was not shared, and what they can do', () => {
  const many = (scopes, over = {}) => req({ scope: undefined, scopes, ...over });
  const kinds = (x) => x.options.map((o) => o.kind);

  it('a request the rules share needs no explanation', () => {
    const x = explainDecision([card('allow', { scope: 'categories', categories: ['lab-results'] })], many(['lab-results']));
    expect(x).toMatchObject({ outcome: 'allow', reasons: [], options: [] });
    expect(x.parts[0]).toMatchObject({ scope: 'lab-results', label: 'Lab Results', outcome: 'allow' });
  });

  it('no rule: says so, and offers the smallest rule that would share it', () => {
    const x = explainDecision([], many(['lab-results', 'conditions']));
    expect(x.outcome).toBe('ask');
    expect(x.reasons).toEqual([{ code: 'no-rule', sentence: 'None of your rules shares Lab Results and Conditions with this requester.' }]);
    expect(kinds(x)).toEqual(['once', 'rule', 'not-now']);
    const rule = x.options[1];
    expect(rule).toMatchObject({ who: 'class', label: 'Always share Lab Results and Conditions with anyone who verifies an email address' });
    expect(rule.card.elements).toMatchObject({ party: { type: 'anyone' }, purpose: 'clinical', scope: 'categories', categories: ['conditions', 'lab-results'], filtered: true, signature: 'verified-email', payment: 'none' });
    expect(rule.sentence).toBe(rule.card.authoredSentence);
    // Saving that rule is what makes the same request automatic.
    const saved = { id: 'pol_new', ...rule.card, confirmedAt: CONFIRMED };
    expect(evaluateRequest([saved], many(['lab-results', 'conditions']), { requireConfirmed: true }).outcome).toBe('allow');
  });

  it('partly covered: says which part, offers a rule for the rest and sharing less', () => {
    const meds = card('allow', { scope: 'meds-allergies' });
    const x = explainDecision([meds], many(['lab-results', 'meds-allergies']));
    expect(x.reasons[0]).toEqual({ code: 'partly-covered', sentence: 'Your rules already cover Current Medications and Allergies, but not Lab Results.' });
    expect(kinds(x)).toEqual(['once', 'rule', 'less', 'not-now']);
    expect(x.options[1].card.elements.categories).toEqual(['lab-results']);
    expect(x.options[2]).toEqual({ kind: 'less', scopes: ['meds-allergies'], label: 'Share only Current Medications and Allergies' });
  });

  it('someone the patient invited: the rule gives identified answers and asks for no deposit', () => {
    const x = explainDecision([], many(['lab-results'], { action: 'ask', signature: 'verified-by-me' }));
    const rule = x.options.find((o) => o.kind === 'rule');
    // A question is offered a rule about sharing, which covers questions too.
    expect(rule.label).toBe('Always share Lab Results with anyone I invite');
    expect(rule.card.elements).toMatchObject({ filtered: false, signature: 'verified-by-me', payment: 'none' });
    expect(rule.card.elements.action).toBeUndefined();
    expect(rule.sentence).toBe('Anyone I invited may receive my Lab Results for clinical use, unfiltered.');
    expect(rule.broad).toBeUndefined();
    expect(x.reasons[0].sentence).toBe('None of your rules shares Lab Results with this requester.');
    expect(x.options[0]).toEqual({ kind: 'once', label: 'Answer once' });
  });

  it('a requester with no identity check: the rule is marked as broad', () => {
    const x = explainDecision([], many(['lab-results'], { signature: 'unverified' }));
    expect(x.options.find((o) => o.kind === 'rule')).toMatchObject({ who: 'class', broad: true, label: 'Always share Lab Results with anyone, with no identity check' });
  });

  it('a group member: offers a rule for that member, then one for the group', () => {
    const x = explainDecision([], req({ party: { type: 'group', groupId: 'g1', pairwiseId: 'pw_9' }, scope: 'patient-summary', signature: 'group-member' }), {}, { requester: 'Dr. Lee', group: 'Clinic' });
    const rules = x.options.filter((o) => o.kind === 'rule');
    expect(rules.map((o) => [o.who, o.label])).toEqual([
      ['requester', 'Always share Patient Summary with Dr. Lee'],
      ['group', 'Always share Patient Summary with anyone in Clinic']
    ]);
    expect(rules[0].card.elements).toMatchObject({ party: { type: 'peer', pairwiseId: 'pw_9', alias: 'Dr. Lee' }, scope: 'patient-summary' });
    expect(rules[1].card.elements.party).toEqual({ type: 'group', groupId: 'g1', groupName: 'Clinic' });
  });

  it('a rule that came close says which element it failed', () => {
    const research = card('allow', { scope: 'categories', categories: ['lab-results'], purpose: 'research' });
    const invitedOnly = card('allow', { scope: 'categories', categories: ['lab-results'], signature: 'verified-by-me' });
    const deposit = card('allow', { scope: 'categories', categories: ['lab-results'], payment: 'spam-deposit' });
    const codes = (cards) => explainDecision(cards, many(['lab-results'])).reasons.map((r) => r.code);
    expect(codes([research])).toEqual(['no-rule', 'rule-purpose']);
    expect(codes([invitedOnly])).toEqual(['no-rule', 'rule-signature']);
    expect(codes([deposit])).toEqual(['no-rule', 'rule-payment']);
    expect(explainDecision([invitedOnly], many(['lab-results'])).reasons[1].sentence)
      .toBe(`Your rule “${invitedOnly.authoredSentence}” needs my invitation, and this request came with a verified email address.`);
    // A rule about other categories is not a near miss.
    expect(codes([card('allow', { scope: 'categories', categories: ['conditions'] })])).toEqual(['no-rule']);
  });

  it('a rule that says to ask first is the reason, and no new rule is offered', () => {
    const askFirst = card('ask', { scope: 'everything' });
    const x = explainDecision([askFirst, card('allow', { scope: 'categories', categories: ['lab-results'] })], many(['lab-results']));
    expect(x.reasons).toEqual([{ code: 'ask-rule', policyId: askFirst.id, sentence: `Your rule “${askFirst.authoredSentence}” says to ask you first.` }]);
    expect(kinds(x)).toEqual(['once', 'edit-rule', 'not-now']);
  });

  it('a rule waiting to be confirmed is pointed out', () => {
    const waiting = card('allow', { scope: 'categories', categories: ['lab-results'] }, { unconfirmed: true });
    const x = explainDecision([waiting], many(['lab-results']), { requireConfirmed: true, asState: 'active' });
    expect(x.reasons.map((r) => r.code)).toEqual(['no-rule', 'unconfirmed-rule']);
    expect(explainDecision([waiting], many(['lab-results'])).outcome).toBe('allow'); // the full edition needs no confirmation
  });

  it('sharing off: says so first, then what the rules would do', () => {
    const labs = card('allow', { scope: 'categories', categories: ['lab-results'] });
    const paused = explainDecision([labs], many(['lab-results', 'conditions']), { requireConfirmed: true, asState: 'paused' });
    expect(paused.outcome).toBe('ask');
    expect(paused.reasons.map((r) => r.code)).toEqual(['sharing-off', 'partly-covered']);
    expect(paused.reasons[0].sentence).toBe('Sharing is paused, so MAIA asks you about every request.');
    const setup = explainDecision([labs], many(['lab-results']), { requireConfirmed: true, asState: 'setup' });
    expect(setup.reasons).toEqual([{ code: 'sharing-off', sentence: 'Sharing is not turned on yet, so MAIA asks you about every request.' }]);
    expect(kinds(setup)).toEqual(['once', 'not-now']);
  });

  it('a refusal names the rule and offers nothing', () => {
    const deny = card('deny', { scope: 'everything' });
    expect(explainDecision([deny], many(['lab-results']))).toMatchObject({
      outcome: 'deny', options: [], reasons: [{ code: 'deny-rule', sentence: `Your rule “${deny.authoredSentence}” refuses this.` }]
    });
  });

  it('a document someone wants to add: the rule accepts documents', () => {
    const x = explainDecision([], req({ action: 'add', scope: 'document' }));
    expect(x.reasons[0].sentence).toBe('None of your rules accepts documents from this requester.');
    expect(x.options[0].label).toBe('Accept this one');
    expect(x.options[1]).toMatchObject({ kind: 'rule', label: 'Always accept documents from anyone who verifies an email address' });
    expect(x.options[1].card.elements).toMatchObject({ action: 'add', scope: 'document' });
    // Adding always needs a verified email, so no rule is offered for less.
    expect(kinds(explainDecision([], req({ action: 'add', scope: 'document', signature: 'unverified' })))).toEqual(['once', 'not-now']);
  });

  it('an older single-scope request gets a rule in its own scope', () => {
    const x = explainDecision([], req({ scope: 'ah-category', ahCategory: 'Lab Results' }));
    expect(x.reasons[0].sentence).toBe('None of your rules shares Lab Results with this requester.');
    expect(x.options[1].card.elements).toMatchObject({ scope: 'ah-category', ahCategory: 'Lab Results' });
  });

  it('listWords joins as a sentence does', () => {
    expect([listWords([]), listWords(['A']), listWords(['A', 'B']), listWords(['A', 'B', 'C'])]).toEqual(['', 'A', 'A and B', 'A, B and C']);
  });
});

describe.each(EDITIONS)('deciding a grant, edition "%s"', (edition) => {
  const userDoc = (cards, over = {}) => ({
    userId: 'u1', asState: 'active', sharingPolicies: cards,
    privacyFilteredSummary: { text: 'A filtered summary.' }, patientSummaryVerifiedAt: CONFIRMED, ...over
  });

  it('a category is never answered with the Patient Summary in its place', () => {
    setEditionForTests(edition);
    const doc = userDoc([card('allow', { scope: 'categories', categories: REQUEST_DATATYPES })]);
    for (const c of RECORD_CATEGORIES) expect(artifactFor(doc, c.key)).toBeNull();
    expect(artifactFor(doc, 'patient-summary')).toEqual({ datatype: 'patient-summary', text: 'A filtered summary.' });
    // The rules allow it, but there is nothing verified to send yet, so it asks.
    const labs = { party: { type: 'anyone' }, purpose: 'clinical', scopes: ['lab-results'], signature: 'verified-email', payment: 'none' };
    expect(decideGrant(doc, labs)).toEqual({ outcome: 'ask', policyId: null, reason: 'no-artifact' });
    // With the patient's Lab Results list in storage (gnap/records.js), the rule shares it.
    expect(decideGrant(doc, labs, { has: (scope) => scope === 'lab-results' }).outcome).toBe('allow');
    expect(decideGrant(doc, { ...labs, scopes: ['lab-results', 'procedures'] }, { has: (scope) => scope === 'lab-results' }))
      .toEqual({ outcome: 'ask', policyId: null, reason: 'no-artifact' });
    const summary = { ...labs, scopes: ['patient-summary'] };
    expect(decideGrant(doc, summary).outcome).toBe('allow');
  });

  it('an older single-scope request is decided exactly as before', () => {
    setEditionForTests(edition);
    const allow = card('allow', { scope: 'patient-summary' });
    const doc = userDoc([allow]);
    const r = { party: { type: 'anyone' }, purpose: 'clinical', scope: 'meds-allergies', signature: 'verified-email', payment: 'none' };
    expect(evaluationOptionsFor(doc).requireConfirmed).toBe(edition === 'personal-as');
    // meds-allergies has no verified list in this fixture, so an allow asks.
    expect(decideGrant(doc, { ...r, scope: 'patient-summary' })).toEqual({ outcome: 'allow', policyId: allow.id });
    expect(decideGrant(userDoc([card('deny', { scope: 'everything' }, { denyMode: 'respond' })]), r).outcome).toBe('deny-respond');
    expect(decideGrant(userDoc([]), r)).toEqual({ outcome: 'ask', policyId: null, reason: null });
    if (edition === 'personal-as') {
      expect(decideGrant(userDoc([allow], { asState: 'paused' }), { ...r, scope: 'patient-summary' })).toEqual({ outcome: 'ask', policyId: null, reason: 'sharing-off' });
    }
  });
});
