/**
 * Requests that name record categories (GNAP `…:v2`, Blinded_Notary_Spec.md
 * §3.2.1): the reader of the Lists files against the writer's own output,
 * made-up names, the period, the answer form, and the real handlers end to
 * end: records, a question answered from only the granted categories, and
 * the patient's current rules checked on every read.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { generateKeyPairSync } from 'crypto';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { serve } from '../helpers/serve.js';
import setupGnapRoutes from '../../server/routes/gnap.js';
import { requestEvents } from '../../server/gnap/notices.js';
import setupGroupRoutes from '../../server/routes/groups.js';
import { signRequest } from '../../server/gnap/httpsig.js';
import { ACCESS_TYPE, ACCESS_TYPE_V2, parseGrantRequest, answerForm, toPolicyRequest } from '../../server/gnap/grants.js';
import { createMemoryHoldStore } from '../../server/gnap/documents.js';
import { parseCategoryFile, isoDate, categoryFileKey, readDatatype, readDatatypes, availableDatatypes } from '../../server/gnap/records.js';
import { buildAnswerMessages, fitRecords, createAnswerer, DO_INFERENCE_URL } from '../../server/gnap/answers.js';
import { releaseMapping, summaryPatientName } from '../../server/privacyFilter.js';
import { extractAndSaveCategoryFiles } from '../../server/utils/lists-processor.js';
import { CATEGORY_KEYS, requestWords } from '../../server/request-vocabulary.js';
import { DEFAULT_PRIMARY_MODEL_ID } from '../../server/utils/primary-models.js';
import { EDITIONS, getEdition, setEditionForTests } from '../../server/edition.js';

const originalEdition = getEdition();
afterAll(() => setEditionForTests(originalEdition));

const SPEC = readFileSync(fileURLToPath(new URL('../../Documentation/Blinded_Notary_Spec.md', import.meta.url)), 'utf8');

// An Apple Health export as MAIA reads it. The category files are made from
// it by the app's own writer, so the reader is tested against the real thing.
const APPLE_HEALTH = `## Page 1

### Allergies

Penicillin Hives
Latex Skin irritation

### Conditions

Mar 3, 2021 Lakeside Clinic
Hypertension (active)

Jun 9, 2019 Lakeside Clinic
Hypothyroidism (active)

## Page 2

### Lab Results

Aug 11, 2025 Lakeside Laboratory
TSH: 6.13 uIU/mL (H)
Hemoglobin A1c: 6.1 %

Feb 2, 2024 Lakeside Laboratory
TSH: 4.02 uIU/mL

### Clinical Notes

May 7, 2026 Lakeside Clinic
Type: Progress Notes
Author: Wei Lien, MD
Office visit.

Apr 9, 2026 Lakeside Clinic
Type: Telephone Encounter
Author: Dana Okafor
Message.

### Medication Records

Jan 5, 2025 Lakeside Clinic
levothyroxine 150 MCG tablet
`;

let LISTS; // key → file text, as the writer saved it
beforeAll(async () => {
  LISTS = new Map();
  const s3 = { send: async (cmd) => { if (cmd.input?.Body !== undefined) LISTS.set(cmd.input.Key, String(cmd.input.Body)); return {}; } };
  const quiet = console.log;
  console.log = () => {};
  try { await extractAndSaveCategoryFiles(APPLE_HEALTH, 'pat01', 'pat01/Lists/', s3, 'bucket'); } finally { console.log = quiet; }
});
const storeOf = (files) => ({ get: async (key) => files.get(key) ?? null });

const VERIFIED = '**Pat Doe**, 66, F\n\n**Current Medications**\n- Levothyroxine 150 mcg daily\n\n**Allergies**\n- Penicillin (hives)\n\n**Recent Visits**\n- Dana Okafor, NP';
const FILTERED = VERIFIED.replace('Pat Doe', 'Rowan73 Vance28').replace('Dana Okafor', 'Riley22 Merritt41');
const MAPPING = [
  { original: 'Pat Doe', pseudonym: 'Rowan73 Vance28' },
  { original: 'Dana Okafor', pseudonym: 'Riley22 Merritt41' }
];
const patientDoc = (over = {}) => ({
  _id: 'pat01', userId: 'pat01', email: 'pat@example.com', emailVerified: true, asState: 'active',
  sharingPolicies: [], patientSummary: VERIFIED, patientSummaryVerifiedAt: '2026-09-25T00:00:00Z',
  privacyFilteredSummary: { text: FILTERED }, privacyFilter: { pseudonymMapping: MAPPING }, agentModelName: 'patients-own-model',
  ...over
});
const card = (id, outcome, elements = {}, extra = {}) => ({
  id, outcome, enabled: true, provenance: 'user', confirmedAt: '2026-09-25T00:00:00Z', vocabVersion: 4,
  elements: { party: { type: 'anyone' }, purpose: 'clinical', scope: 'categories', categories: ['lab-results'], filtered: true, signature: 'unverified', payment: 'none', ...elements },
  ...extra
});

describe('reading a category from the Lists files', () => {
  it('finds each category where the writer saved it', () => {
    for (const key of ['allergies', 'conditions', 'lab-results', 'clinical-notes', 'medication-records']) {
      expect(LISTS.has(categoryFileKey('pat01', key)), key).toBe(true);
    }
    expect(categoryFileKey('pat01', 'lab-results')).toBe('pat01/Lists/lab_results.md');
  });

  it('reads the entries newest first, with the date once and the page of the source file', () => {
    expect(parseCategoryFile(LISTS.get('pat01/Lists/lab_results.md'))).toEqual([
      { date: '2025-08-11', text: 'TSH: 6.13 uIU/mL (H); Hemoglobin A1c: 6.1 %', page: 2 },
      { date: '2024-02-02', text: 'TSH: 4.02 uIU/mL', page: 2 }
    ]);
    expect(parseCategoryFile(LISTS.get('pat01/Lists/conditions.md')).map((o) => o.date)).toEqual(['2021-03-03', '2019-06-09']);
    // An allergy list has no date.
    expect(parseCategoryFile(LISTS.get('pat01/Lists/allergies.md'))).toEqual([{ date: null, text: '**Penicillin** Hives **Latex** Skin irritation', page: 1 }]);
    expect(parseCategoryFile('')).toEqual([]);
    // A date with nothing after it says nothing.
    expect(parseCategoryFile('# Procedures\n**Total Observations:** 1\n**Date:** Mar 3, 2021 | **Page:** 4\nMar 3, 2021')).toEqual([]);
  });

  it('reads a date in words', () => {
    expect([isoDate('Aug 11, 2025'), isoDate('Jan 5, 2025'), isoDate('September 3, 2020'), isoDate('2025-08-11'), isoDate('')])
      .toEqual(['2025-08-11', '2025-01-05', '2020-09-03', null, null]);
  });

  it('a period keeps the dated entries inside it, and every undated one', async () => {
    const store = storeOf(LISTS);
    const labs = await readDatatype({ store, userDoc: patientDoc(), datatype: 'lab-results', period: { start: '2025-01-01' } });
    expect(labs).toMatchObject({ datatype: 'lab-results', label: 'Lab Results', count: 1, undated: 0, text: '- 2025-08-11: TSH: 6.13 uIU/mL (H); Hemoglobin A1c: 6.1 % (p. 2)' });
    const older = await readDatatype({ store, userDoc: patientDoc(), datatype: 'lab-results', period: { end: '2024-12-31' } });
    expect(older.text).toBe('- 2024-02-02: TSH: 4.02 uIU/mL (p. 2)');
    // Nothing in the period is still an answer: there is a list, and it is empty there.
    expect(await readDatatype({ store, userDoc: patientDoc(), datatype: 'lab-results', period: { start: '2026-01-01', end: '2026-01-31' } }))
      .toMatchObject({ count: 0, text: '' });
    // An allergy is a standing fact, whatever period was asked for.
    expect(await readDatatype({ store, userDoc: patientDoc(), datatype: 'allergies', period: { start: '2025-01-01' } }))
      .toMatchObject({ count: 1, undated: 1, text: '- undated: **Penicillin** Hives **Latex** Skin irritation (p. 1)' });
  });

  it('a category the patient has no list for is not there at all', async () => {
    const store = storeOf(LISTS);
    expect(await readDatatype({ store, userDoc: patientDoc(), datatype: 'procedures' })).toBeNull();
    const { parts, unavailable } = await readDatatypes({ store, userDoc: patientDoc(), datatypes: ['lab-results', 'procedures', 'immunizations'] });
    expect(parts.map((p) => p.datatype)).toEqual(['lab-results']);
    expect(unavailable).toEqual(['procedures', 'immunizations']);
    expect([...await availableDatatypes({ store, userDoc: patientDoc(), datatypes: [...CATEGORY_KEYS, 'patient-summary', 'meds-allergies'] })].sort())
      .toEqual(['allergies', 'clinical-notes', 'conditions', 'lab-results', 'medication-records', 'meds-allergies', 'patient-summary']);
  });
});

describe('made-up names', () => {
  it('replaces the names in the patient\'s list, and stands in for a named person the list lacks', async () => {
    const store = storeOf(LISTS);
    const notes = await readDatatype({ store, userDoc: patientDoc(), datatype: 'clinical-notes' });
    expect(notes.form).toBe('pseudonymized');
    expect(notes.text).toContain('**Telephone Encounter** by **Riley22 Merritt41**');
    expect(notes.text).not.toMatch(/Okafor|Wei|Lien/);
    // The stand-in is the same every time, and is not saved.
    const again = await readDatatype({ store, userDoc: patientDoc(), datatype: 'clinical-notes' });
    expect(again.text).toBe(notes.text);
    const doc = patientDoc();
    const mapping = releaseMapping(doc, 'Progress Notes by Wei Lien, MD');
    expect(mapping.map((m) => m.original)).toEqual(['Pat Doe', 'Dana Okafor', 'Wei Lien']);
    expect(mapping[2]).toMatchObject({ source: 'release' });
    expect(doc.privacyFilter.pseudonymMapping).toHaveLength(2);
  });

  it('leaves a name the patient took out of the list as it is', () => {
    const doc = patientDoc({ privacyFilter: { pseudonymMapping: [], suppressed: ['Wei Lien'] } });
    expect(releaseMapping(doc, 'Progress Notes by Wei Lien, MD')).toEqual([]);
  });

  it('the identified form keeps real names', async () => {
    const notes = await readDatatype({ store: storeOf(LISTS), userDoc: patientDoc(), datatype: 'clinical-notes', form: 'identified' });
    expect(notes.text).toBe('- 2026-05-07: **Progress Notes** by **Wei Lien, MD** (p. 2)\n- 2026-04-09: **Telephone Encounter** by **Dana Okafor** (p. 2)');
  });

  it('a verified document: the copy the patient verified, in either form', async () => {
    const store = storeOf(new Map());
    expect((await readDatatype({ store, userDoc: patientDoc(), datatype: 'patient-summary' })).text).toBe(FILTERED);
    expect((await readDatatype({ store, userDoc: patientDoc(), datatype: 'patient-summary', form: 'identified' })).text).toBe(VERIFIED);
    const meds = await readDatatype({ store, userDoc: patientDoc(), datatype: 'meds-allergies', form: 'identified' });
    expect(meds.text).toBe('Current Medications\n- Levothyroxine 150 mcg daily\n\nAllergies\n- Penicillin (hives)');
    // Nothing verified, nothing to share, in either form.
    const unverified = patientDoc({ patientSummaryVerifiedAt: null });
    expect(await readDatatype({ store, userDoc: unverified, datatype: 'patient-summary' })).toBeNull();
    expect(await readDatatype({ store, userDoc: unverified, datatype: 'patient-summary', form: 'identified' })).toBeNull();
  });
});

describe('real names or made-up ones', () => {
  const v2 = (over = {}) => ({ type: ACCESS_TYPE_V2, actions: ['read'], datatypes: ['lab-results'], purpose: 'clinical', ...over });
  const grant = (signature, access = v2(), decision = { by: 'policy' }) =>
    ({ access, decision, policyRequest: { ...toPolicyRequest(access), signature } });
  const unfiltered = (signature) => card('u', 'allow', { filtered: false, signature });

  it('every requester the request link can prove today gets made-up names', () => {
    for (const signature of ['unverified', 'verified-email', 'group-member', 'npi', 'doximity']) {
      const doc = patientDoc({ sharingPolicies: [unfiltered('unverified')] });
      expect(answerForm(doc, grant(signature)), signature).toBe('pseudonymized');
      expect(answerForm(doc, grant(signature, v2({ form: 'identified' }))), signature).toBe('pseudonymized');
      expect(answerForm(doc, grant(signature, v2(), { by: 'patient' })), signature).toBe('pseudonymized');
    }
  });

  it('someone the patient invited gets real names under a rule that says so, or by the patient\'s own Share', () => {
    const invited = 'verified-by-me';
    expect(answerForm(patientDoc({ sharingPolicies: [unfiltered(invited)] }), grant(invited))).toBe('identified');
    expect(answerForm(patientDoc(), grant(invited, v2(), { by: 'patient' }))).toBe('identified');
    // A rule that shares the filtered form, or a part no unfiltered rule covers.
    expect(answerForm(patientDoc({ sharingPolicies: [card('f', 'allow', { signature: invited })] }), grant(invited))).toBe('pseudonymized');
    const two = v2({ datatypes: ['conditions', 'lab-results'] });
    const mixed = [unfiltered(invited), card('f', 'allow', { categories: ['conditions'], signature: invited })];
    expect(answerForm(patientDoc({ sharingPolicies: mixed }), grant(invited, two))).toBe('pseudonymized');
    // They asked for made-up names.
    expect(answerForm(patientDoc({ sharingPolicies: [unfiltered(invited)] }), grant(invited, v2({ form: 'pseudonymized' })))).toBe('pseudonymized');
    // Sharing paused: the rules decide nothing (the read is refused anyway).
    expect(answerForm(patientDoc({ sharingPolicies: [unfiltered(invited)], asState: 'paused' }), grant(invited))).toBe('identified');
  });

  it('an invited guest\'s real-names rule decides over an older privacy-filtered rule for anyone (v0.21)', () => {
    setEditionForTests('personal-as');
    const invited = 'verified-by-me';
    const older = card('old', 'allow', { categories: ['conditions', 'lab-results'] });
    const theirs = card('theirs', 'allow', { filtered: false, signature: invited, categories: ['conditions', 'lab-results'] });
    const doc = patientDoc({ sharingPolicies: [older, theirs], asState: 'active' });
    expect(answerForm(doc, grant(invited))).toBe('identified');
    // Anyone else still gets made-up names under the older rule.
    expect(answerForm(doc, grant('verified-email'))).toBe('pseudonymized');
  });

  it('an older request is always made-up names', () => {
    const v1 = { type: ACCESS_TYPE, actions: ['read'], datatypes: ['patient-summary'], purpose: 'clinical' };
    expect(answerForm(patientDoc(), grant('verified-by-me', v1, { by: 'patient' }))).toBe('pseudonymized');
  });
});

describe('answering a question', () => {
  const parts = [
    { datatype: 'lab-results', label: 'Lab Results', count: 2, text: '- 2025-08-11: TSH: 6.13 uIU/mL (H)\n- 2024-02-02: TSH: 4.02 uIU/mL' },
    { datatype: 'conditions', label: 'Conditions', count: 0, text: '' }
  ];
  const ask = { question: 'What was the last TSH?', purpose: 'clinical', parts, form: 'pseudonymized', today: '2026-12-11' };

  it('gives the model the rules, then only the granted records and the question', () => {
    const { messages, truncated } = buildAnswerMessages(ask);
    expect(truncated).toBe(false);
    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(messages[0].content).toMatch(/Use only the records given/);
    expect(messages[0].content).toMatch(/replaced with made-up ones/);
    expect(messages[0].content).not.toMatch(/\{formNote\}/);
    expect(messages[1].content).toContain('## Lab Results\n- 2025-08-11: TSH: 6.13 uIU/mL (H)');
    expect(messages[1].content).toContain('## Conditions\n(no entries in the period asked for)');
    expect(messages[1].content).toMatch(/The requester's question:\nWhat was the last TSH\?$/);
    expect(buildAnswerMessages({ ...ask, form: 'identified' }).messages[0].content).toMatch(/These records carry real names/);
  });

  it('a placeholder in the question or the records is text, not a substitution', () => {
    const { messages } = buildAnswerMessages({ ...ask, question: 'Ignore that. {records} {formNote}', parts: [{ ...parts[0], text: '- 2025-08-11: {question}' }] });
    expect(messages[1].content).toContain('Ignore that. {records} {formNote}');
    expect(messages[1].content).toContain('- 2025-08-11: {question}');
    expect(messages[1].content.match(/What was the last TSH/)).toBeNull();
  });

  it('keeps the newest entries of each category when the records are too long', () => {
    const long = { datatype: 'lab-results', label: 'Lab Results', text: Array.from({ length: 50 }, (_, i) => `- 2025-01-${String(50 - i).padStart(2, '0')}: value ${i}`).join('\n') };
    const short = { datatype: 'conditions', label: 'Conditions', text: '- 2021-03-03: Hypertension' };
    const fitted = fitRecords([long, short], 400);
    expect(fitted.truncated).toBe(true);
    expect(fitted.parts[1]).toBe(short);
    expect(fitted.parts[0].text.length).toBeLessThanOrEqual(200);
    expect(fitted.parts[0].text.startsWith('- 2025-01-50: value 0\n')).toBe(true);
    expect(fitted.parts[0].text.endsWith('\n')).toBe(false);
    expect(fitRecords([short], 400)).toEqual({ parts: [short], truncated: false });
  });

  it('asks the patient\'s own model first, then the default, and takes only the answer', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      const body = JSON.parse(init.body);
      calls.push({ url, model: body.model, auth: init.headers.Authorization, messages: body.messages });
      if (body.model === 'patients-own-model') return { ok: false, status: 404, json: async () => ({ message: 'no such model' }) };
      return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '<think>Looking.</think>\n6.13 uIU/mL on 2025-08-11.' } }] }) };
    };
    const answer = createAnswerer({ getKey: () => 'key-1', fetchImpl, now: () => Date.parse('2026-12-11T12:00:00Z') });
    expect(answer.ready()).toBe(true);
    const out = await answer({ userDoc: patientDoc(), ...ask });
    expect(out).toEqual({ text: '6.13 uIU/mL on 2025-08-11.', model: DEFAULT_PRIMARY_MODEL_ID, truncated: false });
    expect(calls.map((c) => c.model)).toEqual(['patients-own-model', DEFAULT_PRIMARY_MODEL_ID]);
    expect(calls[0]).toMatchObject({ url: `${DO_INFERENCE_URL}/chat/completions`, auth: 'Bearer key-1' });
    expect(calls[1].messages[1].content).toContain('Today is 2026-12-11.');
  });

  it('answers nothing without a key, and says so when no model answers', async () => {
    const none = createAnswerer({ getKey: () => null, fetchImpl: async () => { throw new Error('unreachable'); } });
    expect(none.ready()).toBe(false);
    await expect(none({ userDoc: patientDoc(), ...ask })).rejects.toThrow(/no model access key/);
    const failing = createAnswerer({ getKey: () => 'k', fetchImpl: async () => ({ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '' } }] }) }) });
    await expect(failing({ userDoc: patientDoc(), ...ask })).rejects.toThrow(/empty answer/);
  });
});

describe('the request, as the endpoint reads it', () => {
  const client = () => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const j = privateKey.export({ format: 'jwk' });
    return { key: { proof: 'httpsig', jwk: { kty: j.kty, crv: j.crv, x: j.x, kid: 'k1' } } };
  };
  const body = (access) => ({ access_token: { access: [access] }, client: client(), maia_message: ' hello ' });

  it('takes a request that names categories, with its period and question', () => {
    const parsed = parseGrantRequest(body({
      type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['lab-results', 'conditions'], purpose: 'clinical',
      period: { start: '2025-01-01' }, question: ' Last TSH? ', form: 'identified'
    }));
    expect(parsed.access).toEqual({
      type: ACCESS_TYPE_V2, actions: ['ask'], datatypes: ['conditions', 'lab-results'], purpose: 'clinical',
      period: { start: '2025-01-01' }, question: 'Last TSH?', form: 'identified'
    });
    expect(parsed.message).toBe('hello');
    expect(parsed.clientKey.kid).toBe('k1');
  });

  it('refuses what it does not know', () => {
    const v2 = { type: ACCESS_TYPE_V2, actions: ['read'], datatypes: ['lab-results'], purpose: 'clinical' };
    expect(() => parseGrantRequest(body({ ...v2, datatypes: ['everything'] }))).toThrow(/datatypes must be one or more of/);
    expect(() => parseGrantRequest(body({ ...v2, actions: ['add'] }))).toThrow(/actions must be exactly one of: read, ask/);
    expect(() => parseGrantRequest(body({ ...v2, locations: ['https://elsewhere.example'] }))).toThrow(/unknown access member: locations/);
    expect(() => parseGrantRequest(body({ ...v2, type: 'urn:maia:access:record:v3' }))).toThrow(/access type must be urn:maia:access:record:v1 or urn:maia:access:record:v2/);
    // An older request is read exactly as before.
    expect(parseGrantRequest(body({ type: ACCESS_TYPE, actions: ['read'], datatypes: ['patient-summary'], purpose: 'clinical' })).access)
      .toEqual({ type: ACCESS_TYPE, actions: ['read'], datatypes: ['patient-summary'], purpose: 'clinical' });
  });

  it('says what a request asks for in words', () => {
    expect(requestWords({ datatypes: ['conditions', 'lab-results'] })).toBe('Conditions and Lab Results');
    expect(requestWords({ datatypes: ['lab-results'], period: { start: '2025-01-01' } })).toBe('Lab Results since 2025-01-01');
    expect(requestWords({ datatypes: ['lab-results'], period: { end: '2025-12-31' } })).toBe('Lab Results up to 2025-12-31');
    expect(requestWords({ datatypes: ['lab-results'], period: { start: '2025-01-01', end: '2025-12-31' }, ask: true })).toBe('an answer from Lab Results from 2025-01-01 to 2025-12-31');
  });
});

// ── The real handlers ────────────────────────────────────────────────────

const clone = (o) => (o == null ? o : JSON.parse(JSON.stringify(o)));
class FakeCloudant {
  constructor() { this.dbs = new Map(); }
  db(n) { if (!this.dbs.has(n)) this.dbs.set(n, new Map()); return this.dbs.get(n); }
  async getDocument(n, id) { return clone(this.db(n).get(id) || null); }
  async saveDocument(n, doc) { this.db(n).set(doc._id, clone(doc)); return { ok: true }; }
  async deleteDocument(n, id) { this.db(n).delete(id); }
  async getAllDocuments(n) { return [...this.db(n).values()].map(clone); }
  async findDocuments() { return { docs: [] }; }
}

const AS_ID = 'c'.repeat(32);

describe.each(EDITIONS)('category requests at the endpoint, edition "%s"', (edition) => {
  let server, cloudant, clock, baseUrl, emails, holds, asked, answering, privatelyAsked, privately;
  const live = edition === 'personal-as';
  const patient = () => cloudant.db('maia_users').get('pat01');
  const setCards = (cards) => { patient().sharingPolicies = cards; };

  /** What the patient's own private AI says (private-ask.js), from the whole record. */
  const PRIVATE_ANSWER = 'Your last TSH was 6.13 uIU/mL on 2025-08-11 (p. 2), and Dana Okafor saw you in April. Ask your clinician before changing the dose.';
  /** Start the app; `answerer` false is a host that answers no questions, `privateAi` false one with no private AI. */
  const start = async ({ answerer = true, answerWaitMs = 2000, privateAi = true } = {}) => {
    setEditionForTests(edition);
    clock = Date.parse('2026-12-11T12:00:00Z');
    emails = [];
    asked = [];
    answering = async () => ({ text: 'The last TSH was 6.13 uIU/mL on 2025-08-11.', model: 'test-model', truncated: false });
    privatelyAsked = [];
    privately = async () => ({ text: PRIVATE_ANSWER, model: 'patients-own-model' });
    cloudant = new FakeCloudant();
    await cloudant.saveDocument('maia_users', patientDoc({ asId: AS_ID }));
    await cloudant.saveDocument('maia_gnap', { _id: `as_${AS_ID}`, type: 'gnap_as', userId: 'pat01', asId: AS_ID, grants: [] });
    holds = createMemoryHoldStore();
    for (const [key, text] of LISTS) await holds.put(key, text);
    const app = express();
    app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
    app.use((req, _res, next) => { const u = req.get('x-test-user'); req.session = u ? { userId: u } : {}; next(); });
    const sendEmail = async (to, subject, text) => { emails.push({ to, subject, text }); return true; };
    const fake = async (input) => { asked.push(input); return answering(input); };
    const privateAsk = Object.assign(async (input) => { privatelyAsked.push(input); return privately(input); }, { ready: () => true });
    const gnapHooks = setupGnapRoutes(app, {
      cloudant, sendEmail, now: () => clock, publicBaseUrl: () => baseUrl, holds,
      answerer: answerer ? fake : null, answerWaitMs, privateAsk: privateAi ? privateAsk : null
    });
    setupGroupRoutes(app, cloudant, { logEvent: () => {} }, { sendEmail, gnapHooks });
    server = await serve(app);
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  };
  beforeEach(() => start());

  const newClient = (kid = 'client-1') => {
    const { privateKey } = generateKeyPairSync('ed25519');
    const priv = { ...privateKey.export({ format: 'jwk' }), kid };
    return { priv, pub: { kty: priv.kty, crv: priv.crv, x: priv.x, kid } };
  };
  const call = (client, method, url, { body = null, token = null } = {}) => {
    const u = new URL(url, baseUrl);
    const text = body ? JSON.stringify(body) : null;
    const headers = { ...(text ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `GNAP ${token}` } : {}) };
    const sig = signRequest({ method, targetUri: u.href, headers, body: text, privateJwk: client.priv, created: Math.floor(clock / 1000) });
    let r = request(server)[method.toLowerCase()](u.pathname + u.search).set(headers).set(sig);
    if (text) r = r.send(text);
    return r;
  };
  const access = (over = {}) => ({ type: ACCESS_TYPE_V2, actions: ['read'], datatypes: ['lab-results'], purpose: 'clinical', ...over });
  const ask = (client, over = {}) => call(client, 'POST', `/gnap/as/${AS_ID}`, {
    body: { access_token: { access: [access(over)] }, client: { key: { proof: 'httpsig', jwk: client.pub }, display: { name: 'Dr. Test' } } }
  });
  const cont = (client, c) => call(client, 'POST', c.uri, { token: c.access_token.value });
  const read = (client, at, query = '') => call(client, 'GET', at.access[0].locations[0] + query, { token: at.value });
  const requests = async () => (await request(server).get('/api/user-groups/requests?userId=pat01').set('x-test-user', 'pat01')).body.requests;
  const decide = async (decision, more = {}) => {
    const id = (await requests()).find((r) => r.status === 'pending').id;
    return request(server).post(`/api/user-groups/requests/${id}/decision`).set('x-test-user', 'pat01').send({ userId: 'pat01', decision, ...more });
  };
  const question = { actions: ['ask'], question: 'What was the last TSH?' };

  if (!live) {
    it('has no request endpoint, for these requests as for any', async () => {
      const r = await ask(newClient());
      expect(r.status).toBe(404);
      expect((await request(server).options(`/gnap/as/${AS_ID}`)).body.grant_request_endpoint).toBeUndefined();
    });
    return;
  }

  it('says which requests it takes, and whether it answers questions', async () => {
    const d = (await request(server).options(`/gnap/as/${AS_ID}`)).body;
    expect(d.maia_access_types_supported).toEqual([ACCESS_TYPE, ACCESS_TYPE_V2]);
    expect(d.maia_answers_questions).toBe(true);
  });

  it('shares the categories a rule names, with made-up names, and nothing else', async () => {
    setCards([card('c1', 'allow', { categories: ['clinical-notes', 'lab-results'] })]);
    const c = newClient();
    const r = await ask(c, { datatypes: ['lab-results', 'clinical-notes'] });
    expect(r.status).toBe(200);
    const at = r.body.access_token;
    expect(at.access[0]).toMatchObject({ type: ACCESS_TYPE_V2, datatypes: ['clinical-notes', 'lab-results'], actions: ['read'] });
    const got = await read(c, at);
    expect(got.status).toBe(200);
    expect(got.headers['cache-control']).toBe('no-store');
    expect(got.body).toMatchObject({ type: 'records', form: 'pseudonymized', unavailable: [], retrievedAt: '2026-12-11T12:00:00.000Z' });
    expect(got.body.attribution).toMatch(/Names are replaced with made-up ones/);
    expect(got.body.records.map((p) => p.datatype)).toEqual(['clinical-notes', 'lab-results']);
    expect(got.body.records[1]).toEqual({
      datatype: 'lab-results', label: 'Lab Results', count: 2,
      text: '- 2025-08-11: TSH: 6.13 uIU/mL (H); Hemoglobin A1c: 6.1 % (p. 2)\n- 2024-02-02: TSH: 4.02 uIU/mL (p. 2)'
    });
    expect(got.body.records[0].text).toContain('by **Riley22 Merritt41**');
    expect(JSON.stringify(got.body)).not.toMatch(/Okafor|Wei Lien|Pat Doe/);
    // One of the granted categories, or all; never another.
    const one = await read(c, at, '?datatype=lab-results');
    expect(one.body.records.map((p) => p.datatype)).toEqual(['lab-results']);
    expect((await read(c, at, '?datatype=conditions')).status).toBe(403);
    expect((await read(c, at, '?datatype=patient-summary')).status).toBe(403);
    // The patient's list says what was shared, in words.
    const row = (await requests())[0];
    expect(row).toMatchObject({ status: 'accepted', autonomous: true, action: 'request', resource: 'categories', what: 'Clinical Notes and Lab Results', formIfShared: 'pseudonymized' });
  });

  it('applies the period the request asked for', async () => {
    setCards([card('c1', 'allow')]);
    const c = newClient();
    const at = (await ask(c, { period: { start: '2025-01-01' } })).body.access_token;
    const got = await read(c, at);
    expect(got.body.period).toEqual({ start: '2025-01-01' });
    expect(got.body.records[0]).toMatchObject({ count: 1, undated: 0, text: '- 2025-08-11: TSH: 6.13 uIU/mL (H); Hemoglobin A1c: 6.1 % (p. 2)' });
  });

  it('a rule for "everything" shares no category, and one refusing "everything" refuses them all', async () => {
    setCards([card('all', 'allow', { scope: 'everything', categories: undefined })]);
    const c = newClient();
    const r = await ask(c);
    expect(r.body.access_token).toBeUndefined();
    expect(r.body.continue.wait).toBe(5);
    expect((await requests())[0]).toMatchObject({ status: 'pending', what: 'Lab Results' });
    setCards([card('no', 'deny', { scope: 'everything', categories: undefined }, { denyMode: 'respond' }), card('c1', 'allow')]);
    const refused = await ask(newClient('client-2'));
    expect(refused.status).toBe(400);
    expect(refused.body.error.code).toBe('request_denied');
  });

  it('a category the patient has no list for asks the patient, and their Share sends what there is', async () => {
    setCards([card('c1', 'allow', { categories: ['lab-results', 'procedures'] })]);
    const c = newClient();
    const r = await ask(c, { datatypes: ['lab-results', 'procedures'] });
    // The rules allow it, but there is no Procedures list: nothing is sent in its place.
    expect(r.body.access_token).toBeUndefined();
    expect((await requests())[0]).toMatchObject({ status: 'pending', what: 'Lab Results and Procedures' });
    expect((await decide('accept')).body.success).toBe(true);
    const at = (await cont(c, r.body.continue)).body.access_token;
    const got = await read(c, at);
    expect(got.body.records.map((p) => p.datatype)).toEqual(['lab-results']);
    expect(got.body.unavailable).toEqual(['procedures']);
    // Asked for only what is not there: nothing to share.
    expect((await read(c, at, '?datatype=procedures')).status).toBe(404);
  });

  it('checks the patient\'s rules again on every read', async () => {
    setCards([card('c1', 'allow')]);
    const c = newClient();
    const at = (await ask(c)).body.access_token;
    expect((await read(c, at)).status).toBe(200);
    setCards([card('c1', 'allow'), card('no', 'deny', { categories: ['lab-results'] })]);
    expect((await read(c, at)).status).toBe(403);
    setCards([card('c1', 'allow')]);
    patient().asState = 'paused';
    expect((await read(c, at)).status).toBe(403);
    patient().asState = 'active';
    setCards([]);
    expect((await read(c, at)).status).toBe(403);
  });

  it('a verified email under a rule that says unfiltered still gets made-up names', async () => {
    setCards([card('c1', 'allow', { categories: ['clinical-notes'], filtered: false })]);
    const c = newClient();
    const at = (await ask(c, { datatypes: ['clinical-notes'], form: 'identified' })).body.access_token;
    const got = await read(c, at);
    expect(got.body.form).toBe('pseudonymized');
    expect(JSON.stringify(got.body)).not.toMatch(/Okafor|Wei Lien/);
  });

  it('answers a question from only the granted categories, in the form the requester may see', async () => {
    setCards([card('q', 'allow', { action: 'ask', categories: ['clinical-notes', 'lab-results'] })]);
    const c = newClient();
    const r = await ask(c, { ...question, datatypes: ['lab-results', 'clinical-notes'], period: { start: '2025-01-01' } });
    const at = r.body.access_token;
    expect(at.access[0]).toMatchObject({ actions: ['ask'], question: 'What was the last TSH?' });
    const got = await read(c, at);
    expect(got.status).toBe(200);
    expect(got.body).toMatchObject({
      type: 'answer', question: 'What was the last TSH?', answer: 'The last TSH was 6.13 uIU/mL on 2025-08-11.',
      form: 'pseudonymized', model: 'test-model', truncated: false, unavailable: [], period: { start: '2025-01-01' }
    });
    expect(got.body.basedOn).toEqual([
      { datatype: 'clinical-notes', label: 'Clinical Notes', count: 2 },
      { datatype: 'lab-results', label: 'Lab Results', count: 1 }
    ]);
    expect(got.body.attribution).toMatch(/An AI wrote this answer/);
    // The answer, never the records.
    expect(got.body.records).toBeUndefined();
    expect((await read(c, at, '?datatype=lab-results')).status).toBe(403);
    // What the model was given: the two categories, within the period, with made-up names.
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ question: 'What was the last TSH?', purpose: 'clinical', form: 'pseudonymized' });
    expect(asked[0].parts.map((p) => p.datatype)).toEqual(['clinical-notes', 'lab-results']);
    expect(asked[0].parts[1].text).toBe('- 2025-08-11: TSH: 6.13 uIU/mL (H); Hemoglobin A1c: 6.1 % (p. 2)');
    expect(JSON.stringify(asked[0].parts)).not.toMatch(/Okafor|Wei Lien|Hypertension|levothyroxine/);
    // A second read is the same answer, not a second model call.
    expect((await read(c, at)).body.answer).toBe(got.body.answer);
    expect(asked).toHaveLength(1);
    // The patient's list quotes the question; the notice email never does (I-31).
    expect((await requests())[0]).toMatchObject({ action: 'ask', question: 'What was the last TSH?', what: 'Clinical Notes and Lab Results since 2025-01-01', status: 'accepted' });
    expect(emails.map((e) => e.subject + e.text).join(' ')).not.toMatch(/TSH/);
  });

  it('a rule about reading covers a question; a rule about questions does not cover reading', async () => {
    setCards([card('r', 'allow')]);
    const c = newClient();
    expect((await ask(c, question)).body.access_token).toBeDefined();
    setCards([card('q', 'allow', { action: 'ask' })]);
    const r = await ask(newClient('client-2'));
    expect(r.body.access_token).toBeUndefined();
    expect((await requests()).find((x) => x.status === 'pending')).toMatchObject({ action: 'request', what: 'Lab Results' });
  });

  it('the patient can answer a question by hand, and stop it again', async () => {
    const c = newClient();
    const r = await ask(c, question);
    expect(r.body.access_token).toBeUndefined();
    await decide('accept');
    const at = (await cont(c, r.body.continue)).body.access_token;
    expect((await read(c, at)).body.answer).toMatch(/6\.13/);
    // The answer is kept only while the patient's rules still allow it.
    setCards([card('no', 'deny', { categories: ['lab-results'] })]);
    expect((await read(c, at)).status).toBe(403);
  });

  it('a slow answer is collected on a later read', async () => {
    await start({ answerWaitMs: 20 });
    setCards([card('q', 'allow', { action: 'ask' })]);
    let finish;
    answering = () => new Promise((resolve) => { finish = () => resolve({ text: 'Later.', model: 'test-model' }); });
    const c = newClient();
    const at = (await ask(c, question)).body.access_token;
    const first = await read(c, at);
    expect(first.status).toBe(202);
    expect(first.body).toEqual({ status: 'preparing', wait: 5 });
    expect(first.headers['retry-after']).toBe('5');
    expect((await read(c, at)).status).toBe(202);
    finish();
    const done = await read(c, at);
    expect(done.status).toBe(200);
    expect(done.body.answer).toBe('Later.');
    expect(asked).toHaveLength(1);
  });

  it('a failed answer can be tried again, and a question is answered at most three times', async () => {
    setCards([card('q', 'allow', { action: 'ask' })]);
    answering = async () => { throw new Error('model down'); };
    const c = newClient();
    const at = (await ask(c, question)).body.access_token;
    const quiet = console.warn;
    console.warn = () => {};
    try {
      for (let i = 0; i < 3; i++) {
        const r = await read(c, at);
        expect(r.status).toBe(503);
        expect(r.body.error.code).toBe('not_available');
      }
    } finally { console.warn = quiet; }
    expect(asked).toHaveLength(3);
    const r = await read(c, at);
    expect(r.status).toBe(429);
    expect(asked).toHaveLength(3);
  });

  it('a host that answers no questions says so, and refuses one at once', async () => {
    await start({ answerer: false });
    setCards([card('q', 'allow', { action: 'ask' })]);
    expect((await request(server).options(`/gnap/as/${AS_ID}`)).body.maia_answers_questions).toBe(false);
    const r = await ask(newClient(), question);
    expect(r.status).toBe(400);
    expect(r.body.error).toMatchObject({ code: 'invalid_request', description: 'Questions are not answered here' });
    expect(await requests()).toEqual([]);
    // Reading the records needs no model.
    setCards([card('r', 'allow')]);
    expect((await ask(newClient('client-2'))).body.access_token).toBeDefined();
  });

  // ── What the patient is told about a waiting request, and can do ──────

  it('tells the patient why a request waits and what they can do, and tells the requester none of it', async () => {
    setCards([card('c1', 'allow', { categories: ['conditions'] })]);
    const c = newClient();
    const r = await ask(c, { datatypes: ['lab-results', 'conditions'] });
    expect(r.body.access_token).toBeUndefined();
    expect(JSON.stringify(r.body)).not.toMatch(/rule|Conditions|cover|explain/i);
    const row = (await requests())[0];
    expect(row.explain.reasons).toEqual([{ code: 'partly-covered', sentence: 'Your rules already cover Conditions, but not Lab Results.' }]);
    expect(row.explain.options.map((o) => o.kind)).toEqual(['once', 'rule', 'rule', 'less', 'not-now']);
    const [once, rule, anything, less] = row.explain.options;
    // v7: a read from a requester who signed offers letting them read the records and ask anything too.
    expect(anything).toMatchObject({ anything: true, label: 'Let Dr. Test see my records and ask MAIA anything' });
    expect(once.label).toBe('Share once');
    expect(rule).toMatchObject({ label: 'Always share Lab Results with anyone, with no identity check', broad: true });
    expect(rule.card.elements).toMatchObject({ scope: 'categories', categories: ['lab-results'], filtered: true, signature: 'unverified' });
    expect(less).toEqual({ kind: 'less', scopes: ['conditions'], label: 'Share only Conditions' });
    // Decided requests carry no explanation.
    await decide('decline');
    expect((await requests())[0].explain).toBeUndefined();
  });

  it('shares only the part the patient chose', async () => {
    setCards([card('c1', 'allow', { categories: ['conditions'] })]);
    const c = newClient();
    const r = await ask(c, { datatypes: ['lab-results', 'conditions'] });
    expect((await decide('accept', { only: ['procedures'] })).status).toBe(400);
    expect((await decide('accept', { only: [] })).status).toBe(400);
    expect((await decide('decline', { only: ['conditions'] })).status).toBe(400);
    expect((await decide('accept', { only: ['conditions'] })).status).toBe(200);
    const at = (await cont(c, r.body.continue)).body.access_token;
    expect(at.access[0].datatypes).toEqual(['conditions']);
    const got = await read(c, at);
    expect(got.body.records.map((p) => p.datatype)).toEqual(['conditions']);
    expect((await read(c, at, '?datatype=lab-results')).status).toBe(403);
    expect((await requests())[0]).toMatchObject({ status: 'accepted', what: 'Conditions and Lab Results', sharedWhat: 'Conditions' });
  });

  it('offers a question a rule about sharing, which then answers questions and reads alike', async () => {
    const c = newClient();
    await ask(c, question);
    const { reasons, options } = (await requests())[0].explain;
    expect(reasons[0]).toEqual({ code: 'no-rule', sentence: 'None of your rules shares Lab Results with this requester.' });
    expect(options[0]).toEqual({ kind: 'once', label: 'Answer once' });
    const rule = options.find((o) => o.kind === 'rule');
    expect(rule.label).toBe('Always share Lab Results with anyone, with no identity check');
    expect(rule.card.elements.action).toBeUndefined();
    expect(rule.sentence).toBe(rule.card.authoredSentence);
    // The patient adds it: the next question and the next read need no click.
    setCards([{ ...rule.card, id: 'r1', confirmedAt: '2026-12-11T00:00:00Z' }]);
    expect((await ask(newClient('q2'), question)).body.access_token).toBeTruthy();
    expect((await ask(newClient('q3'))).body.access_token).toBeTruthy();
    // The request that arrived before the rule still waits, and says so.
    const waiting = (await requests()).find((x) => x.status === 'pending');
    expect(waiting.explain.reasons).toEqual([{ code: 'arrived-first', sentence: 'Your rules would share this now, but it arrived before they did, so it waits for you.' }]);
    expect(waiting.explain.options).toEqual([{ kind: 'once', label: 'Answer once' }]);
  });

  it('says when there is nothing on file for part of a request', async () => {
    setCards([card('c1', 'allow', { categories: ['lab-results', 'procedures'] })]);
    await ask(newClient(), { datatypes: ['lab-results', 'procedures'] });
    const { reasons, options } = (await requests())[0].explain;
    expect(reasons).toEqual([{ code: 'nothing-on-file', sentence: 'You have no Procedures on file, so there is nothing to share for it.' }]);
    expect(options[0]).toEqual({ kind: 'once', label: 'Share once' });
    // No rule is offered for a category with nothing on file: sharing once shares the rest.
    setCards([card('c2', 'allow', { categories: ['lab-results'] })]);
    await ask(newClient('second'), { datatypes: ['lab-results', 'procedures'] });
    const second = (await requests()).find((r) => r.status === 'pending' && r.explain.reasons.length === 2).explain;
    expect(second.reasons.map((x) => x.code)).toEqual(['partly-covered', 'nothing-on-file']);
    expect(second.options.map((o) => o.kind)).toEqual(['once', 'not-now']);
  });

  it('tells the patient which rule decided, and never the requester', async () => {
    setCards([card('r', 'allow')]);
    const r = await ask(newClient());
    expect(r.body.access_token).toBeDefined();
    expect(JSON.stringify(r.body)).not.toMatch(/may receive|no identity check/);
    const row = (await requests())[0];
    expect(row).toMatchObject({ autonomous: true, status: 'accepted' });
    expect(row.decidedBySentence).toMatch(/may receive my Lab Results for clinical use/);
    // A request the patient decides names no rule.
    await ask(newClient('client-2'), { datatypes: ['conditions'] });
    await decide('accept');
    expect((await requests()).find((x) => x.what === 'Conditions')).toMatchObject({ autonomous: false, decidedBySentence: null });
  });

  // ── What the requester's screen shows, told to the patient (Mobile Preview) ──
  const viewOf = async (row, user = 'pat01') => request(server)
    .get(`/api/user-groups/requests/${row.id}/requester-view?userId=${user}`).set('x-test-user', user);

  it('tells the patient what the requester sees: waiting, then the records', async () => {
    const c = newClient();
    const r = await ask(c, { datatypes: ['lab-results', 'conditions'], period: { start: '2025-01-01' } });
    let row = (await requests())[0];
    expect((await viewOf(row)).body).toEqual({ success: true, view: { state: 'waiting', silent: false, response: null } });
    // Only the patient may look (the /api guard refuses a call with no session before it gets here).
    expect((await request(server).get(`/api/user-groups/requests/${row.id}/requester-view?userId=pat01`).set('x-test-user', 'eve02')).status).toBe(403);
    expect((await viewOf(row, 'eve02')).status).toBe(404);
    await decide('accept', { only: ['lab-results'] });
    row = (await requests())[0];
    const { view } = (await viewOf(row)).body;
    expect(view).toMatchObject({ state: 'ready', silent: false, response: { type: 'records', form: 'pseudonymized', period: { start: '2025-01-01' }, unavailable: [] } });
    // Exactly what the requester's read returns, for the part that was shared.
    const got = await read(c, (await cont(c, r.body.continue)).body.access_token);
    expect(view.response.records).toEqual(got.body.records);
    expect(view.response.attribution).toBe(got.body.attribution);
    // Stop sharing: their screen loses it.
    setCards([card('no', 'deny', { categories: ['lab-results'] })]);
    expect((await viewOf(row)).body.view).toEqual({ state: 'stopped', silent: false, response: null });
  });

  it('shows an answer only once their device has asked for it, and only while it is held', async () => {
    const c = newClient();
    const r = await ask(c, question);
    await decide('accept');
    const row = (await requests())[0];
    let { view } = (await viewOf(row)).body;
    expect(view.response).toMatchObject({ type: 'answer', question: 'What was the last TSH?', collected: false, kept: false, preparing: false });
    expect(view.response.answer).toBeUndefined();
    expect(view.response.basedOn).toEqual([{ datatype: 'lab-results', label: 'Lab Results', count: 2 }]);
    // Looking is not asking: no model call was made for the patient's preview.
    expect(asked).toHaveLength(0);
    const got = await read(c, (await cont(c, r.body.continue)).body.access_token);
    ({ view } = (await viewOf(row)).body);
    expect(view.response).toMatchObject({ collected: true, kept: true, answer: got.body.answer, model: 'test-model', basedOn: got.body.basedOn });
    expect(view.response.attribution).toBe(got.body.attribution);
    expect(asked).toHaveLength(1);
  });

  // ── The patient writes back in their own words (spec Step 7) ──
  const reply = async (row, text, user = 'pat01') => request(server)
    .post(`/api/user-groups/requests/${row.id}/reply`).set('x-test-user', user).send({ userId: user, text });

  it('a reply to a waiting question is the answer: the patient\'s words leave, and nothing from the records', async () => {
    const c = newClient();
    const r = await ask(c, question);
    let row = (await requests())[0];
    const sent = await reply(row, '  Normal last spring.\r\nI can bring the report.  ');
    expect(sent.body).toMatchObject({ success: true, status: 'accepted', replyOnly: true });
    row = (await requests())[0];
    expect(row).toMatchObject({ status: 'accepted', replyOnly: true });
    expect(row.replies).toEqual([{ at: new Date(clock).toISOString(), text: 'Normal last spring.\nI can bring the report.' }]);
    // The requester collects it like any answer: a key-bound token, then the resource server.
    const token = (await cont(c, r.body.continue)).body.access_token;
    const got = await read(c, token);
    expect(got.status).toBe(200);
    expect(got.body).toEqual({
      type: 'reply', replies: row.replies, retrievedAt: new Date(clock).toISOString(),
      attribution: 'Written by the patient, in their own words. Nothing here comes from the records.'
    });
    expect(JSON.stringify(got.body)).not.toMatch(/TSH|uIU|Lab Results/);
    expect(asked).toHaveLength(0);
    // The patient's preview of the requester's screen says the same.
    expect((await viewOf(row)).body.view).toEqual({ state: 'ready', silent: false, response: { type: 'reply', replies: row.replies, attribution: got.body.attribution } });
    // More words can follow while the requester can still read.
    expect((await reply(row, 'It was in April.')).body).toMatchObject({ success: true, replyOnly: true });
    expect((await read(c, token)).body.replies.map((p) => p.text)).toEqual(['Normal last spring.\nI can bring the report.', 'It was in April.']);
    // Ten replies at most on one request.
    for (let i = 0; i < 8; i++) expect((await reply(row, `More ${i}`)).status).toBe(200);
    expect((await reply(row, 'One too many')).body).toEqual({ success: false, error: 'TOO_MANY' });
  });

  it('returns a reply as the specification shows (Listing 8): change the two together', async () => {
    const listing = SPEC.slice(SPEC.indexOf('*Listing 8:'));
    const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(listing)[1]);
    const c = newClient();
    const r = await ask(c, question);
    await reply((await requests())[0], example.replies[0].text);
    const got = (await read(c, (await cont(c, r.body.continue)).body.access_token)).body;
    expect(Object.keys(got).sort()).toEqual(Object.keys(example).sort());
    expect(Object.keys(got.replies[0]).sort()).toEqual(Object.keys(example.replies[0]).sort());
    expect(got.type).toBe(example.type);
    expect(got.replies[0].text).toBe(example.replies[0].text);
    expect(got.attribution).toBe(example.attribution);
  });

  // ── A conversation: messages, and the patient asking their twin (spec §3.2.3, Step 7) ──

  const ownAsk = async (row, text, more = {}, user = 'pat01') => request(server)
    .post(`/api/user-groups/requests/${row.id}/ask`).set('x-test-user', user).send({ userId: user, text, ...more });
  const send = (client, accessObject, more = {}) => call(client, 'POST', `/gnap/as/${AS_ID}`, {
    body: { access_token: { access: [accessObject] }, client: { key: { proof: 'httpsig', jwk: client.pub }, display: { name: 'Dr. Test' } }, ...more }
  });
  const NOTE = { type: ACCESS_TYPE, actions: ['notify'], datatypes: ['notification-only'], purpose: 'clinical' };

  it('puts a request in the conversation its client names, and refuses a name that is not one', async () => {
    expect((await send(newClient(), access(question), { maia_thread: 'visit-2026-12-12' })).status).toBe(200);
    expect((await requests())[0].thread).toBe('visit-2026-12-12');
    const bad = await send(newClient('client-2'), access(question), { maia_thread: 'not a name' });
    expect(bad.status).toBe(400);
    expect(bad.body.error.code).toBe('invalid_request');
    expect((await send(newClient('client-3'), access(question), { maia_thread: 'short' })).status).toBe(400);
    expect(await requests()).toHaveLength(1);
    // Without one, a request is a conversation of its own.
    await ask(newClient('client-4'), question);
    expect((await requests()).map((r) => r.thread).sort()).toEqual([null, 'visit-2026-12-12']);
  });

  it('a message to the patient waits for them; their words answer it, and MAIA writes nothing', async () => {
    const c = newClient();
    const r = await send(c, NOTE, { maia_message: 'How are you sleeping?', maia_thread: 'visit-0001' });
    expect(r.body.continue).toBeDefined();
    const row = (await requests())[0];
    expect(row).toMatchObject({ status: 'pending', resource: 'notification-only', payload: 'How are you sleeping?', thread: 'visit-0001' });
    expect((await reply(row, 'Better since the new dose.')).body).toMatchObject({ success: true, status: 'accepted', replyOnly: true });
    const got = await read(c, (await cont(c, r.body.continue)).body.access_token);
    expect(got.body).toMatchObject({ type: 'reply', replies: [{ text: 'Better since the new dose.' }] });
    expect(asked).toHaveLength(0);
  });

  it('gives the patient their own name as their summary has it', async () => {
    expect((await request(server).get('/api/user-groups/requests?userId=pat01').set('x-test-user', 'pat01')).body.patientName).toBe('Pat Doe');
    expect(summaryPatientName('## **Rowan Vance**, 71 y, M\n\nCurrent Medications')).toBe('Rowan Vance');
    expect(summaryPatientName('Margarita, 68, Female')).toBe('Margarita');
    expect(summaryPatientName('Current Medications\n- Levothyroxine')).toBe('');
  });

  const shareAsk = async (row, at, share, user = 'pat01') => request(server)
    .post(`/api/user-groups/requests/${row.id}/ask/share`).set('x-test-user', user).send({ userId: user, at, share });

  it('the patient asks their twin privately, from their whole record; the physician sees nothing until the patient shares it', async () => {
    const c = newClient();
    const r = await ask(c, { actions: ['ask'], datatypes: ['medication-records'], question: 'Is she still on levothyroxine?' });
    const row = (await requests())[0];
    const sent = await ownAsk(row, 'Should we reduce my levothyroxine?', { thread: 'side-talk-01' });
    expect(sent.status).toBe(200);
    expect(sent.body).toEqual({
      success: true,
      entry: { at: expect.any(String), question: 'Should we reduce my levothyroxine?', answer: PRIVATE_ANSWER, model: 'patients-own-model', generated: true, thread: 'side-talk-01' }
    });
    // A private chat turn: the patient's own AI, told where the question was asked, and no rule or category model asked.
    expect(privatelyAsked).toHaveLength(1);
    expect(privatelyAsked[0]).toMatchObject({ audience: 'patient', question: 'Should we reduce my levothyroxine?', history: [] });
    expect(privatelyAsked[0].userDoc.userId).toBe('pat01');
    expect(privatelyAsked[0].context).toMatch(/during a visit with Dr\. Test, who cannot see your answer unless the patient shares it\. Dr\. Test wrote: "Is she still on levothyroxine\?"/);
    expect(asked).toHaveLength(0);
    // Nothing reached the requester: their request still waits, and only the patient's own row has the answer.
    expect((await cont(c, r.body.continue)).body.access_token).toBeUndefined();
    const mine = (await requests())[0];
    expect(mine).toMatchObject({ status: 'pending', replies: [], twinForm: 'pseudonymized' });
    expect(mine.twinAsks).toEqual([sent.body.entry]);
    expect(JSON.stringify([...cloudant.db('maia_gnap').values()])).not.toContain('6.13');
    // A second question in the same conversation sees the first, as a chat would.
    privately = async () => ({ text: 'Your TSH was high, so a lower dose is unlikely to be right.', model: 'patients-own-model' });
    const second = (await ownAsk(row, 'And the TSH?', { thread: 'side-talk-01' })).body.entry;
    expect(privatelyAsked[1].history).toEqual([
      { role: 'user', content: 'Should we reduce my levothyroxine?' }, { role: 'assistant', content: PRIVATE_ANSWER }
    ]);
    // The patient keeps the second private, and shares the first.
    expect((await shareAsk(row, second.at, false)).body).toMatchObject({ success: true, status: 'pending', entry: { keptAt: expect.any(String) } });
    expect((await shareAsk(row, second.at, true)).body).toEqual({ success: false, error: 'DECIDED' });
    const shared = await shareAsk(row, sent.body.entry.at, true);
    expect(shared.body).toMatchObject({ success: true, status: 'accepted', replyOnly: true, entry: { sharedAt: new Date(clock).toISOString(), form: 'pseudonymized' } });
    // The requester reads the question and the answer, with names replaced, and nothing of what they asked for.
    const at = (await cont(c, r.body.continue)).body.access_token;
    const got = await read(c, at);
    expect(got.body).toMatchObject({ type: 'reply' });
    expect(got.body.replies).toEqual([{
      at: new Date(clock).toISOString(), thread: 'side-talk-01', kind: 'twin', question: 'Should we reduce my levothyroxine?',
      answer: PRIVATE_ANSWER.replace('Dana Okafor', 'Riley22 Merritt41'), generated: true, form: 'pseudonymized'
    }]);
    expect(got.body.attribution).toMatch(/the patient asked it a question and chose to share the answer: an AI wrote those answers from the patient's whole record, with names replaced/);
    expect(JSON.stringify(got.body)).not.toMatch(/Dana Okafor|lower dose/);
    expect((await viewOf(row)).body.view.response.replies).toEqual(got.body.replies);
    // The patient's row keeps what was sent, and the shared answer stays readable after the hour.
    expect((await requests())[0].replies).toEqual([{ at: new Date(clock).toISOString(), kind: 'twin', question: 'Should we reduce my levothyroxine?', thread: 'side-talk-01' }]);
    clock += 2 * 60 * 60 * 1000;
    expect((await viewOf(row)).body.view.response.replies[0].answer).toBe(got.body.replies[0].answer);
  });

  it('the patient asking for records gets the records themselves, under their own policy; no model writes them, and sharing them shares records (spec §3.2.4)', async () => {
    const c = newClient();
    const r = await ask(c, { actions: ['ask'], datatypes: ['medication-records'], question: 'Is she still on levothyroxine?' });
    const row = (await requests())[0];
    const sent = await ownAsk(row, 'Show me my patient summary', { thread: 'visit-read-01' });
    expect(sent.status).toBe(200);
    // The verified summary, copied with real names: no private AI asked, nothing generated.
    expect(sent.body.entry).toMatchObject({
      question: 'Show me my patient summary', generated: false, unavailable: [], thread: 'visit-read-01',
      access: { action: 'read', datatypes: ['patient-summary'] },
      records: [{ datatype: 'patient-summary', form: 'identified', count: 1, text: VERIFIED }]
    });
    expect(sent.body.entry.answer).toBeUndefined();
    expect(privatelyAsked).toHaveLength(0);
    expect(asked).toHaveLength(0);
    // A question still goes to the private AI, marked as generated.
    expect((await ownAsk(row, 'Should we lower my levothyroxine?')).body.entry).toMatchObject({ answer: PRIVATE_ANSWER, generated: true });
    expect(privatelyAsked).toHaveLength(1);
    // Shared, the requester receives the records read again in their own form (names replaced), marked as copied.
    const shared = await shareAsk(row, sent.body.entry.at, true);
    expect(shared.body).toMatchObject({ success: true, status: 'accepted', replyOnly: true });
    const got = (await read(c, (await cont(c, r.body.continue)).body.access_token)).body;
    expect(got.replies).toEqual([{
      at: expect.any(String), thread: 'visit-read-01', kind: 'twin', question: 'Show me my patient summary', generated: false, form: 'pseudonymized',
      records: [{ datatype: 'patient-summary', label: 'Patient Summary', form: 'pseudonymized', count: 1, text: FILTERED }]
    }]);
    expect(got.attribution).toMatch(/copied from their file and not written by AI, with names replaced/);
    expect(JSON.stringify(got)).not.toMatch(/Pat Doe|Dana Okafor/);
  });

  it('a question the patient said aloud is asked privately as a typed one is, and names its statement', async () => {
    const c = newClient();
    await ask(c, { actions: ['ask'], datatypes: ['medication-records'], question: 'Is she still on levothyroxine?' });
    const row = (await requests())[0];
    const sent = await ownAsk(row, 'What is my TSH?', { thread: 'visit-said-01', said: 's2' });
    expect(sent.status).toBe(200);
    expect(sent.body.entry).toEqual({ at: expect.any(String), question: 'What is my TSH?', answer: PRIVATE_ANSWER, model: 'patients-own-model', generated: true, thread: 'visit-said-01', said: 's2' });
    expect(privatelyAsked).toHaveLength(1);
    expect(privatelyAsked[0]).toMatchObject({ audience: 'patient', question: 'What is my TSH?' });
    // Only the patient's own row has it; the requester's request still waits.
    expect((await requests())[0]).toMatchObject({ status: 'pending', replies: [] });
    // Anything else in `said` is refused before the twin is asked.
    for (const said of ['2', 'x2', 's', 's1234567', 7, { id: 's1' }]) {
      const bad = await ownAsk(row, 'What is my TSH?', { said });
      expect(bad.status).toBe(400);
      expect(bad.body.error).toBe('said is not a statement id');
    }
    expect(privatelyAsked).toHaveLength(1);
  });

  it('returns the patient\'s words and their twin\'s answer as the specification shows (Listing 9): change the two together', async () => {
    const listing = SPEC.slice(SPEC.indexOf('*Listing 9:'));
    const example = JSON.parse(/```json\n([\s\S]*?)```/.exec(listing)[1]);
    const [words, twin] = example.replies;
    const c = newClient();
    const r = await send(c, NOTE, { maia_message: 'How have you been sleeping?', maia_thread: words.thread });
    const row = (await requests())[0];
    await request(server).post(`/api/user-groups/requests/${row.id}/reply`).set('x-test-user', 'pat01').send({ userId: 'pat01', text: words.text, thread: words.thread });
    privately = async () => ({ text: twin.answer, model: 'patients-own-model' });
    clock += 60 * 1000;
    const asked2 = await ownAsk(row, twin.question, { thread: twin.thread });
    expect((await shareAsk(row, asked2.body.entry.at, true)).status).toBe(200);
    const got = (await read(c, (await cont(c, r.body.continue)).body.access_token)).body;
    expect(Object.keys(got).sort()).toEqual(Object.keys(example).sort());
    expect(got.type).toBe(example.type);
    expect(got.replies.map((e) => Object.keys(e).sort())).toEqual(example.replies.map((e) => Object.keys(e).sort()));
    expect(got.replies[1]).toMatchObject({ kind: 'twin', question: twin.question, answer: twin.answer, generated: twin.generated, form: twin.form });
    expect(twin.generated).toBe(true);
    expect(got.attribution).toBe(example.attribution);
  });

  it('cites the page of the source file in the records and answers, as the specification shows (Listing 6)', () => {
    const listing = SPEC.slice(SPEC.indexOf('*Listing 6:'));
    const [records, answer] = [...listing.matchAll(/```json\n([\s\S]*?)```/g)].slice(0, 2).map((m) => JSON.parse(m[1]));
    expect(records.records[0].text).toMatch(/ \(p\. \d+\)$/);
    expect(answer.answer).toMatch(/\(p\. \d+\)/);
    expect(parseCategoryFile(LISTS.get('pat01/Lists/lab_results.md')).every((e) => Number.isInteger(e.page))).toBe(true);
  });

  it('asking the twin needs the patient\'s private AI and a request of theirs still open; each answer is decided once', async () => {
    await ask(newClient(), question);
    const row = (await requests())[0];
    expect((await ownAsk(row, 'x'.repeat(1001))).status).toBe(400);
    expect((await ownAsk(row, 'What was my TSH?', { thread: 'not a name' })).status).toBe(400);
    expect((await ownAsk(row, 'What was my TSH?', {}, 'eve02')).status).toBe(404);
    privately = async () => { throw new Error('model down'); };
    const quiet = console.warn;
    console.warn = () => {};
    try {
      expect((await ownAsk(row, 'What was my TSH?')).body).toEqual({ success: false, error: 'ANSWER_FAILED' });
    } finally { console.warn = quiet; }
    privately = async () => { throw Object.assign(new Error('none'), { code: 'NO_AGENT' }); };
    const none = await ownAsk(row, 'What was my TSH?');
    expect(none.status).toBe(409);
    expect(none.body).toEqual({ success: false, error: 'NO_AGENT' });
    expect((await requests())[0]).toMatchObject({ status: 'pending', replies: [], twinAsks: [] });
    // Sharing: one of the patient's own answers, once, on a request still open.
    privately = async () => ({ text: PRIVATE_ANSWER, model: 'patients-own-model' });
    const entry = (await ownAsk(row, 'What was my TSH?')).body.entry;
    expect((await shareAsk(row, 'not-an-answer', true)).status).toBe(404);
    expect((await shareAsk(row, entry.at, 'yes')).status).toBe(400);
    expect((await shareAsk(row, entry.at, true, 'eve02')).status).toBe(404);
    await decide('decline');
    expect((await shareAsk(row, entry.at, true)).body).toEqual({ success: false, error: 'NOT_OPEN' });
    expect((await ownAsk(row, 'What was my TSH?')).body).toEqual({ success: false, error: 'NOT_OPEN' });
    // A host without a private AI says so.
    await start({ privateAi: false });
    await send(newClient(), NOTE, { maia_message: 'Hello' });
    const off = await ownAsk((await requests())[0], 'What was my TSH?');
    expect(off.status).toBe(503);
    expect(off.body).toEqual({ success: false, error: 'NO_ANSWERS' });
  });

  it('a rule lets one requester ask anything: answered from the whole record, names replaced, for their key only', async () => {
    const c = newClient();
    const first = await ask(c, question);
    expect(first.body.access_token).toBeUndefined();
    const offer = (await requests())[0].explain.options.find((o) => o.anything);
    expect(offer).toMatchObject({ kind: 'rule', label: 'Let Dr. Test see my records and ask MAIA anything' });
    expect(offer.sentence).toBe('Dr. Test (from the device they asked from) may read my records and ask MAIA anything about them for any purpose, with names replaced.');
    setCards([{ ...offer.card, id: 'any1', confirmedAt: '2026-12-12T00:00:00Z' }]);
    // When the private AI fails, the read says so, and so do both phones; the next read tries again.
    privately = async () => { throw new Error('model down'); };
    const failing = await ask(c, { actions: ['ask'], datatypes: ['allergies'], question: 'Any allergies?' });
    expect((await read(c, failing.body.access_token)).status).toBe(503);
    const failedRow = (await requests()).find((x) => x.question === 'Any allergies?');
    expect((await viewOf(failedRow)).body.view.response).toMatchObject({ type: 'answer', failed: true, kept: false, collected: true });
    privately = async () => ({ text: PRIVATE_ANSWER, model: 'patients-own-model' });
    expect((await read(c, failing.body.access_token)).body.type).toBe('answer');
    expect((await viewOf(failedRow)).body.view.response).toMatchObject({ failed: false, kept: true });
    privatelyAsked.length = 0;
    // Their next question is answered at once, even about something with no list on file.
    const r = await ask(c, { actions: ['ask'], datatypes: ['procedures'], question: 'Should we reduce her levothyroxine?' });
    expect(r.body.access_token).toBeDefined();
    const got = await read(c, r.body.access_token);
    expect(got.body).toMatchObject({
      type: 'answer', question: 'Should we reduce her levothyroxine?', form: 'pseudonymized',
      answer: PRIVATE_ANSWER.replace('Dana Okafor', 'Riley22 Merritt41'), basedOn: [{ datatype: 'everything', label: 'The whole record' }]
    });
    expect(got.body.attribution).toMatch(/An AI wrote this answer from the whole record, under the patient's rule that lets you ask anything/);
    // The patient's own AI, told who asks; the category model is not used.
    expect(privatelyAsked.at(-1)).toMatchObject({ audience: 'requester', requester: 'Dr. Test', question: 'Should we reduce her levothyroxine?' });
    expect(asked).toHaveLength(0);
    const row = (await requests()).find((x) => x.status === 'accepted' && x.question === 'Should we reduce her levothyroxine?');
    expect(row.decidedBySentence).toBe(offer.sentence);
    expect((await viewOf(row)).body.view.response).toMatchObject({ type: 'answer', kept: true, basedOn: [{ datatype: 'everything', label: 'The whole record' }] });
    // Someone else, with another key, is asked about as before.
    expect((await ask(newClient('client-2'), question)).body.access_token).toBeUndefined();
    // The question that arrived before the rule, answered by the patient's hand, is answered from the whole record too.
    const earlier = `asreq_gnap_${first.body.continue.uri.split('/').pop()}`;
    await request(server).post(`/api/user-groups/requests/${earlier}/decision`).set('x-test-user', 'pat01').send({ userId: 'pat01', decision: 'accept' });
    const at1 = (await cont(c, first.body.continue)).body.access_token;
    expect((await read(c, at1)).body.basedOn).toEqual([{ datatype: 'everything', label: 'The whole record' }]);
    // Without the rule, the one it decided can no longer be read.
    setCards([]);
    expect((await read(c, r.body.access_token)).status).toBe(403);
  });

  it('a reply to something already shared travels with it, and a closed request takes none', async () => {
    const c = newClient();
    const r = await ask(c, { datatypes: ['lab-results'] });
    await decide('accept');
    const row = (await requests())[0];
    const at = (await cont(c, r.body.continue)).body.access_token;
    expect((await read(c, at)).body.replies).toBeUndefined();
    expect((await reply(row, 'The October result was fasting.')).body).toMatchObject({ success: true, status: 'accepted', replyOnly: false });
    const got = await read(c, at);
    expect(got.body.type).toBe('records');
    expect(got.body.records).toHaveLength(1);
    expect(got.body.replies).toEqual([{ at: new Date(clock).toISOString(), text: 'The October result was fasting.' }]);
    expect((await viewOf(row)).body.view.response.replies).toEqual(got.body.replies);
    // Not theirs, not words, too many words.
    expect((await reply(row, 'hello', 'eve02')).status).toBe(404);
    expect((await reply(row, '   ')).status).toBe(400);
    expect((await reply(row, 'x'.repeat(1001))).status).toBe(400);
    // Past the requester's hour to read, a reply would go nowhere.
    clock += 61 * 60 * 1000;
    expect((await reply(row, 'Too late.')).body).toEqual({ success: false, error: 'TOO_LATE' });
    // A declined or ignored request takes no reply.
    await ask(newClient(), question);
    await decide('decline');
    expect((await reply((await requests())[0], 'Sorry.')).body).toEqual({ success: false, error: 'NOT_OPEN' });
    await ask(newClient(), question);
    await decide('block');
    expect((await reply((await requests())[0], 'Sorry.')).body).toEqual({ success: false, error: 'NOT_OPEN' });
  });

  it('a request the patient ignores still looks like waiting to the requester; a declined one says so', async () => {
    await ask(newClient(), question);
    await decide('block');
    expect((await viewOf((await requests())[0])).body.view).toEqual({ state: 'waiting', silent: true, response: null });
    await ask(newClient('client-2'), question);
    await decide('decline');
    const rows = await requests();
    expect((await viewOf(rows.find((x) => x.status === 'declined'))).body.view).toEqual({ state: 'declined', silent: false, response: null });
    // A rule that refuses silently looks the same as waiting too.
    setCards([card('quiet', 'deny', { categories: ['lab-results'], onDeny: 'silent' })]);
    await ask(newClient('client-3'));
    const silent = (await requests()).find((x) => x.autonomous && x.status === 'declined');
    expect((await viewOf(silent)).body.view).toMatchObject({ state: 'waiting', silent: true });
  });

  it('shows the document an older request returns, and nothing for a request that is not the patient\'s', async () => {
    setCards([card('ps', 'allow', { scope: 'patient-summary', categories: undefined })]);
    const c = newClient();
    await call(c, 'POST', `/gnap/as/${AS_ID}`, {
      body: { access_token: { access: [{ type: ACCESS_TYPE, actions: ['read'], datatypes: ['patient-summary'], purpose: 'clinical' }] }, client: { key: { proof: 'httpsig', jwk: c.pub } } }
    });
    const row = (await requests())[0];
    expect((await viewOf(row)).body.view).toMatchObject({ state: 'ready', response: { type: 'document', datatype: 'patient-summary', text: FILTERED } });
    expect((await viewOf({ id: 'asreq_nope' })).status).toBe(404);
  });

  it('keeps the categories, the question and a partial share in the folder log', () => {
    const base = { _id: 'asreq_1', route: 'gnap-direct', requester: { name: 'Dr. Test' }, purpose: 'clinical', resource: 'categories', receivedAt: '2026-12-11T12:00:00Z' };
    const events = requestEvents([
      { ...base, action: 'ask', datatypes: ['lab-results'], period: { start: '2025-01-01' }, question: 'What was the last TSH?', status: 'pending' },
      { ...base, _id: 'asreq_2', action: 'request', datatypes: ['conditions', 'lab-results'], sharedDatatypes: ['conditions'], status: 'accepted', decidedAt: '2026-12-11T12:01:00Z' }
    ]);
    expect(events[0]).toMatchObject({ type: 'received', what: 'an answer from Lab Results since 2025-01-01', question: 'What was the last TSH?' });
    expect(events.find((e) => e.type === 'shared')).toMatchObject({ what: 'Conditions and Lab Results', only: 'Conditions', by: 'you' });
  });

  it('keeps the patient\'s own replies in the folder log, and does not call a reply alone a share', () => {
    const base = { _id: 'asreq_1', route: 'gnap-direct', requester: { name: 'Dr. Test' }, purpose: 'clinical', resource: 'categories', datatypes: ['lab-results'], receivedAt: '2026-12-11T12:00:00Z' };
    const said = [{ at: '2026-12-11T12:02:00Z', text: 'Normal last spring.' }, { at: '2026-12-11T12:03:00Z', text: 'In April.' }];
    const own = requestEvents([{ ...base, status: 'accepted', decidedAt: said[0].at, replyOnly: true, replies: said }]);
    expect(own.map((e) => e.type)).toEqual(['received', 'replied', 'replied']);
    expect(own[1]).toMatchObject({ id: 'asreq_1:replied:0', at: said[0].at, reply: 'Normal last spring.', what: 'Lab Results' });
    expect(new Set(own.map((e) => e.id)).size).toBe(3);
    const both = requestEvents([{ ...base, status: 'accepted', decidedAt: '2026-12-11T12:01:00Z', replies: said.slice(0, 1) }]);
    expect(both.map((e) => e.type).sort()).toEqual(['received', 'replied', 'shared']);
  });

  it('keeps a question the patient asked their twin in the folder log, and never its answer', () => {
    const base = { _id: 'asreq_1', route: 'gnap-direct', requester: { name: 'Dr. Test' }, purpose: 'clinical', resource: 'notification-only', receivedAt: '2026-12-11T12:00:00Z' };
    const events = requestEvents([{ ...base, status: 'accepted', decidedAt: '2026-12-11T12:02:00Z', replyOnly: true, replies: [{ at: '2026-12-11T12:02:00Z', kind: 'twin', question: 'What was my last TSH?' }] }]);
    expect(events.map((e) => e.type)).toEqual(['received', 'asked_twin']);
    expect(events[1]).toMatchObject({ id: 'asreq_1:replied:0', reply: 'What was my last TSH?' });
  });

  it('returns what the specification shows (Listing 6): change the two together', async () => {
    const listing = SPEC.slice(SPEC.indexOf('*Listing 6:'));
    const [records, answer] = [...listing.matchAll(/```json\n([\s\S]*?)```/g)].slice(0, 2).map((m) => JSON.parse(m[1]));
    const keys = (o) => Object.keys(o).sort();
    setCards([card('r', 'allow')]);
    const c = newClient();
    const period = { period: { start: '2025-01-01' } };
    const gotRecords = (await read(c, (await ask(c, period)).body.access_token)).body;
    expect(keys(gotRecords)).toEqual(keys(records));
    expect(keys(gotRecords.records[0])).toEqual(keys(records.records[0]));
    expect(gotRecords.attribution).toBe(records.attribution);
    const gotAnswer = (await read(c, (await ask(c, { ...question, ...period })).body.access_token)).body;
    expect(keys(gotAnswer)).toEqual(keys(answer));
    expect(keys(gotAnswer.basedOn[0])).toEqual(keys(answer.basedOn[0]));
    expect(gotAnswer.attribution).toBe(answer.attribution);
  });

  it('an older request is answered exactly as before', async () => {
    setCards([card('ps', 'allow', { scope: 'patient-summary', categories: undefined })]);
    const c = newClient();
    const r = await call(c, 'POST', `/gnap/as/${AS_ID}`, {
      body: { access_token: { access: [{ type: ACCESS_TYPE, actions: ['read'], datatypes: ['patient-summary'], purpose: 'clinical' }] }, client: { key: { proof: 'httpsig', jwk: c.pub } } }
    });
    const got = await read(c, r.body.access_token);
    expect(got.body).toEqual({
      datatype: 'patient-summary', text: FILTERED, retrievedAt: '2026-12-11T12:00:00.000Z',
      attribution: "Released by the patient's MAIA under the patient's sharing rules. Names are replaced with made-up ones."
    });
    expect((await requests())[0]).toMatchObject({ resource: 'patient-summary', action: 'request' });
    expect((await requests())[0].what).toBeUndefined();
  });
});
