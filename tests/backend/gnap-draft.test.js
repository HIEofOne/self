/**
 * A requester's own words turned into a request (server/gnap/draft.js,
 * Blinded_Notary_Spec.md §3.2.2): what the model is told, how its reply is
 * checked against the vocabulary, the keyword table that stands in for it,
 * the endpoint, and how soon a waiting requester is told to ask again.
 */
import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import express from 'express';
import request from 'supertest';
import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { serve } from '../helpers/serve.js';
import setupGnapRoutes from '../../server/routes/gnap.js';
import {
  checkDraft, draftAccess, draftWords, draftByKeywords, periodFromWords, buildDraftMessages, replyObject, createDrafter,
  afterWake, wholePictureDraft, DATATYPE_HINTS, MAX_WORDS
} from '../../server/gnap/draft.js';
import { DO_INFERENCE_URL } from '../../server/gnap/answers.js';
import { DEFAULT_PRIMARY_MODEL_ID } from '../../server/utils/primary-models.js';
import { nextWait } from '../../server/gnap/grants.js';
import { REQUEST_DATATYPES, MAX_QUESTION, parseAccessV2 } from '../../server/request-vocabulary.js';
import { EDITIONS, getEdition, setEditionForTests } from '../../server/edition.js';

const originalEdition = getEdition();
afterAll(() => setEditionForTests(originalEdition));

const SPEC = readFileSync(fileURLToPath(new URL('../../Documentation/Blinded_Notary_Spec.md', import.meta.url)), 'utf8');
const TODAY = '2026-12-11';
const NOW = Date.parse(`${TODAY}T12:00:00Z`);
const reply = (content) => ({ ok: true, json: async () => ({ choices: [{ message: { content } }] }) });

describe('a draft, checked against the vocabulary', () => {
  it('has a line for every datatype a request can name', () => {
    expect(Object.keys(DATATYPE_HINTS)).toEqual([...REQUEST_DATATYPES]);
  });

  it('keeps what the vocabulary allows, in its order, and becomes a valid request', () => {
    const d = checkDraft({ request: true, action: 'ask', categories: ['Lab Results', 'conditions', 'x-rays'], start: '2025-01-01', end: null, question: ' What was the last TSH? ' }, { today: TODAY });
    expect(d).toEqual({ action: 'ask', datatypes: ['conditions', 'lab-results'], period: { start: '2025-01-01' }, question: 'What was the last TSH?' });
    expect(parseAccessV2(draftAccess(d, 'clinical')).ok).toBe(true);
    expect(draftWords(d)).toBe('an answer from Conditions and Lab Results since 2025-01-01');
  });

  it('drops a period that is not one, and has no draft without a category', () => {
    expect(checkDraft({ action: 'read', categories: ['procedures'], start: '2027-05-01', end: 'soon' }, { today: TODAY })).toEqual({ action: 'read', datatypes: ['procedures'] });
    expect(checkDraft({ action: 'read', categories: ['procedures'], start: '2025-05-01', end: '2024-01-01' }, { today: TODAY }).period).toBeUndefined();
    expect(checkDraft({ action: 'ask', categories: ['everything'], question: 'q' }, { today: TODAY })).toBeNull();
    expect(checkDraft('lab-results', { today: TODAY })).toBeNull();
  });

  it('a question is the requester\'s own words when the model gives none, and never longer than a request allows', () => {
    expect(checkDraft({ action: 'ask', categories: ['allergies'] }, { words: 'any allergies?', today: TODAY }).question).toBe('any allergies?');
    const long = checkDraft({ action: 'ask', categories: ['allergies'], question: 'word '.repeat(200) }, { today: TODAY });
    expect(long.question.length).toBeLessThanOrEqual(MAX_QUESTION);
    expect(long.question.endsWith('word')).toBe(true);
    // Reading the records carries no question.
    expect(checkDraft({ action: 'read', categories: ['allergies'], question: 'q' }, { today: TODAY }).question).toBeUndefined();
  });
});

describe('without a model: the keyword table', () => {
  it('names each category whose usual terms appear', () => {
    expect(draftByKeywords('What was her last A1c and cholesterol?', { today: TODAY }))
      .toEqual({ action: 'ask', datatypes: ['lab-results'], question: 'What was her last A1c and cholesterol?' });
    expect(draftByKeywords('Any allergies, and what medications?', { today: TODAY }).datatypes).toEqual(['allergies', 'medication-records']);
    expect(draftByKeywords('blood pressure over the last 6 months', { today: TODAY }))
      .toMatchObject({ datatypes: ['clinical-vitals'], period: { start: '2026-06-11' } });
  });

  it('asks for the records themselves when the words do', () => {
    expect(draftByKeywords('Please send me all of her lab results since 2024', { today: TODAY }))
      .toEqual({ action: 'read', datatypes: ['lab-results'], period: { start: '2024-01-01' } });
  });

  it('says nothing when no term appears', () => {
    expect(draftByKeywords('Good morning, how are you feeling?', { today: TODAY })).toBeNull();
  });

  it('reads a plain period from the words', () => {
    expect(periodFromWords('in the past year', TODAY)).toEqual({ start: '2025-12-11' });
    expect(periodFromWords('last two weeks', TODAY)).toEqual({ start: '2026-11-27' });
    expect(periodFromWords('so far this year', TODAY)).toEqual({ start: '2026-01-01' });
    expect(periodFromWords('since March 2031', TODAY)).toBeNull();
    expect(periodFromWords('lately', TODAY)).toBeNull();
  });
});

describe('with a model', () => {
  it('tells the model the vocabulary, today\'s date and the words, and nothing about a patient', () => {
    const [system, user] = buildDraftMessages({ words: 'last TSH?', today: TODAY });
    for (const d of REQUEST_DATATYPES) expect(system.content, d).toContain(`"${d}"`);
    expect(system.content).not.toContain('{datatypes}');
    expect(user.content).toContain(TODAY);
    expect(user.content).toContain('last TSH?');
    // A placeholder in the words is text, not a substitution.
    expect(buildDraftMessages({ words: 'show {datatypes}', today: TODAY })[1].content).toContain('show {datatypes}');
    // Whose words they are: the clinician's, or (spec §3.2.4) the patient's own, about their own record.
    expect(user.content).toContain("The clinician's words:");
    const own = buildDraftMessages({ words: 'show me my summary', today: TODAY, speaker: 'patient' })[1].content;
    expect(own).toContain("The patient's own words, about their own record:");
    expect(own).not.toContain('{whose}');
  });

  it('finds the JSON in a reply that thinks aloud or fences it', () => {
    expect(replyObject({ choices: [{ message: { content: '<think>labs…{}</think>```json\n{"request": false}\n```' } }] })).toEqual({ request: false });
    // Reasoning that quotes the example shapes before the reply itself: the last object is the reply.
    expect(replyObject({ choices: [{ message: { content: 'Not {"request": false}, since it asks. {"request": true, "action": "ask", "categories": ["allergies"], "question": "Any allergies?"}' } }] }))
      .toMatchObject({ request: true, categories: ['allergies'] });
    expect(replyObject({ choices: [{ message: { content: 'Looking at the words: {"request": true, "categories": [' } }] })).toBeNull();
    expect(replyObject({ choices: [{ message: { content: 'I cannot.' } }] })).toBeNull();
    expect(replyObject({ choices: [{ message: { content: '[1,2]' } }] })).toBeNull();
  });

  it('asks a fast model first and takes its checked draft', async () => {
    const calls = [];
    const fetchImpl = async (url, init) => {
      calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization });
      return reply('{"request": true, "action": "ask", "categories": ["lab-results"], "start": null, "end": null, "question": "What was the patient\'s most recent TSH result?"}');
    };
    const draft = createDrafter({ getKey: () => 'key-1', fetchImpl, now: () => NOW });
    expect(draft.ready()).toBe(true);
    const r = await draft({ text: '  what was   her last TSH  ' });
    expect(r).toMatchObject({
      ok: true, by: 'model', words: 'an answer from Lab Results',
      draft: { action: 'ask', datatypes: ['lab-results'], question: "What was the patient's most recent TSH result?" }
    });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${DO_INFERENCE_URL}/chat/completions`);
    expect(calls[0].body.model).toBe(DEFAULT_PRIMARY_MODEL_ID);
    expect(calls[0].auth).toBe('Bearer key-1');
    expect(calls[0].body.temperature).toBe(0);
    expect(calls[0].body.response_format).toEqual({ type: 'json_object' });
    expect(calls[0].body.messages[1].content).toContain('what was her last TSH');
  });

  it('takes the model\'s word that nothing was asked', async () => {
    const draft = createDrafter({ getKey: () => 'k', fetchImpl: async () => reply('{"request": false}'), now: () => NOW });
    // The keyword table would have named Lab Results: the model's reading wins.
    expect(await draft({ text: 'I will order new labs for you next week.' })).toMatchObject({ ok: false, reason: 'not-a-request', by: 'model' });
  });

  it('falls back to the next model, then to keywords, when a reply fails the check', async () => {
    const seen = [];
    const fetchImpl = async (_url, init) => {
      const { model } = JSON.parse(init.body);
      seen.push(model);
      return seen.length === 1 ? reply('{"request": true, "categories": ["x-rays"]}') : { ok: false, json: async () => ({ message: 'busy' }) };
    };
    const logged = [];
    const draft = createDrafter({ getKey: () => 'k', fetchImpl, now: () => NOW, log: (m) => logged.push(m) });
    const r = await draft({ text: 'any allergies?' });
    expect(seen).toHaveLength(2);
    expect(new Set(seen).size).toBe(2);
    expect(r).toMatchObject({ ok: true, by: 'keywords', draft: { action: 'ask', datatypes: ['allergies'], question: 'any allergies?' } });
    expect(logged).toHaveLength(2);
    // The words themselves are never logged.
    expect(logged.join(' ')).not.toMatch(/allergies\?/);
  });

  it('without a key it drafts from keywords, and says so when it cannot', async () => {
    const draft = createDrafter({ now: () => NOW, fetchImpl: async () => { throw new Error('no call expected'); } });
    expect(draft.ready()).toBe(false);
    expect(await draft({ text: 'vaccines?' })).toMatchObject({ ok: true, by: 'keywords', draft: { datatypes: ['immunizations'] } });
    expect(await draft({ text: 'hello there' })).toEqual({ ok: false, reason: 'unclear' });
    expect(await draft({ text: '   ' })).toEqual({ ok: false, reason: 'unclear' });
  });
});

describe('words put to MAIA (v0.21)', () => {
  it('start with MAIA\'s name as a speech service writes it, and go on after it', () => {
    expect(afterWake('MAIA, what else should I be asking about?')).toBe('what else should I be asking about?');
    expect(afterWake('Hey Maya. Her allergies?')).toBe('Her allergies?');
    expect(afterWake('Maia what was her A1c')).toBe('what was her A1c');
    expect(afterWake('Maya.')).toBe('');
    for (const s of ["Maya's labs from June", 'Mayan ruins', 'Mia, come here', 'What else should I ask?', 'Ask MAIA about it']) expect(afterWake(s)).toBeNull();
  });

  it('are a question of the whole picture when they name no category', async () => {
    expect(wholePictureDraft('What else should I be asking about?', { today: TODAY })).toEqual({ action: 'ask', datatypes: ['patient-summary'], question: 'What else should I be asking about?' });
    const draft = createDrafter({ getKey: () => 'k', fetchImpl: async () => reply('{"request": false}'), now: () => NOW });
    // Not put to MAIA: the model's reading stands.
    expect(await draft({ text: 'What else should I be asking about?' })).toMatchObject({ ok: false, reason: 'not-a-request' });
    // Put to MAIA: never "not a request". MAIA's name itself is not part of the question.
    expect(await draft({ text: 'MAIA, what else should I be asking about?', toMaia: true })).toEqual({
      ok: true, by: 'whole-picture', words: 'an answer from Patient Summary',
      draft: { action: 'ask', datatypes: ['patient-summary'], question: 'what else should I be asking about?' }
    });
    // A category it names still decides.
    const keywords = createDrafter({ now: () => NOW });
    expect(await keywords({ text: 'Maya, her last TSH?', toMaia: true })).toMatchObject({ by: 'keywords', draft: { datatypes: ['lab-results'], question: 'her last TSH?' } });
    expect(await keywords({ text: 'Maya.', toMaia: true })).toEqual({ ok: false, reason: 'unclear' });
  });
});

describe('how soon a waiting requester asks again', () => {
  it('every 5 seconds for two minutes, every 15 for three more, then a minute doubling to an hour', () => {
    expect([0, 1, 23].map(nextWait)).toEqual([5, 5, 5]);
    expect([24, 35].map(nextWait)).toEqual([15, 15]);
    expect([36, 37, 38, 39].map(nextWait)).toEqual([60, 120, 240, 480]);
    expect(nextWait(60)).toBe(3600);
    const firstFiveMinutes = Array.from({ length: 36 }, (_, i) => nextWait(i)).reduce((a, b) => a + b, 0);
    expect(firstFiveMinutes).toBe(300);
  });
});

class FakeCloudant {
  constructor() { this.dbs = new Map(); }
  db(name) { if (!this.dbs.has(name)) this.dbs.set(name, new Map()); return this.dbs.get(name); }
  async getDocument(name, id) { const d = this.db(name).get(id); if (!d) throw Object.assign(new Error('not found'), { statusCode: 404 }); return JSON.parse(JSON.stringify(d)); }
  async saveDocument(name, doc) { this.db(name).set(doc._id, JSON.parse(JSON.stringify(doc))); return { ok: true }; }
  async getAllDocuments(name) { return [...this.db(name).values()].map((d) => JSON.parse(JSON.stringify(d))); }
}
const AS_ID = 'd'.repeat(32);

describe.each(EDITIONS)('the drafting endpoint, edition "%s"', (edition) => {
  let server, cloudant, drafted;
  const live = edition === 'personal-as';
  const post = (body, asId = AS_ID) => request(server).post(`/gnap/as/${asId}/draft`).send(body);

  beforeEach(async () => {
    setEditionForTests(edition);
    drafted = [];
    cloudant = new FakeCloudant();
    await cloudant.saveDocument('maia_gnap', { _id: `as_${AS_ID}`, type: 'gnap_as', userId: 'pat01', asId: AS_ID, grants: [] });
    await cloudant.saveDocument('maia_gnap', { _id: `as_${'e'.repeat(32)}`, type: 'gnap_as', userId: 'pat02', asId: 'e'.repeat(32), grants: [], retired: true });
    const app = express();
    app.use(express.json({ verify: (req, _res, buf) => { req.rawBody = buf; } }));
    const base = createDrafter({ now: () => NOW });
    setupGnapRoutes(app, {
      cloudant, now: () => NOW, publicBaseUrl: () => 'https://maia.example',
      drafter: async (input) => { drafted.push(input); return base(input); }
    });
    server = await serve(app);
  });

  if (!live) {
    it('is not there, like the request endpoint', async () => {
      expect((await post({ text: 'last TSH?' })).status).toBe(404);
      expect(drafted).toHaveLength(0);
    });
    return;
  }

  it('is named where the address says what it takes', async () => {
    const d = await request(server).options(`/gnap/as/${AS_ID}`);
    expect(d.body.maia_draft_endpoint).toBe(`https://maia.example/gnap/as/${AS_ID}/draft`);
  });

  it('returns a request the requester can send, in the shape the specification shows (Listing 7)', async () => {
    const r = await post({ text: 'What was her last TSH and cholesterol in the past year?' });
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toEqual({
      draft: { action: 'ask', datatypes: ['lab-results'], period: { start: '2025-12-11' }, question: 'What was her last TSH and cholesterol in the past year?' },
      words: 'an answer from Lab Results since 2025-12-11', by: 'keywords'
    });
    expect(parseAccessV2(draftAccess(r.body.draft, 'clinical')).ok).toBe(true);
    // The specification's example has the same members, and is itself a valid draft.
    const listing = SPEC.slice(SPEC.indexOf('*Listing 7:'));
    const example = JSON.parse(listing.slice(listing.indexOf('```json') + 7, listing.indexOf('```', listing.indexOf('```json') + 7)));
    expect(Object.keys(example).sort()).toEqual(Object.keys(r.body).sort());
    const { datatypes, period, ...rest } = example.draft;
    expect(checkDraft({ ...rest, categories: datatypes, start: period?.start, end: period?.end }, { today: TODAY })).toEqual(example.draft);
    expect(draftWords(example.draft)).toBe(example.words);
  });

  it('says so when the words ask for nothing it can name', async () => {
    expect((await post({ text: 'Nice to see you again.' })).body).toEqual({ draft: null, reason: 'unclear' });
  });

  it('asks the whole picture when the requester chose Ask MAIA (v0.21)', async () => {
    const r = await post({ text: 'What else should I be asking about?', toMaia: true });
    expect(r.body).toEqual({ draft: { action: 'ask', datatypes: ['patient-summary'], question: 'What else should I be asking about?' }, words: 'an answer from Patient Summary', by: 'whole-picture' });
    expect(drafted.at(-1)).toEqual({ text: 'What else should I be asking about?', toMaia: true });
    expect((await post({ text: 'What else should I be asking about?', toMaia: 'yes' })).body.draft).toBeNull();
  });

  it('refuses no words, too many words, and an address that is not a current one', async () => {
    expect((await post({})).status).toBe(400);
    expect((await post({ text: '   ' })).status).toBe(400);
    expect((await post({ text: 'x'.repeat(MAX_WORDS + 1) })).status).toBe(400);
    expect((await post({ text: 'labs?' }, 'f'.repeat(32))).status).toBe(404);
    expect((await post({ text: 'labs?' }, 'e'.repeat(32))).status).toBe(404);
    expect(drafted).toHaveLength(0);
  });

  it('records nothing for the patient, and allows only so many drafts from one place', async () => {
    for (let i = 0; i < 60; i++) expect((await post({ text: 'labs?' })).status).toBe(200);
    expect((await post({ text: 'labs?' })).status).toBe(429);
    expect(cloudant.db('maia_as_requests').size).toBe(0);
    expect([...cloudant.db('maia_gnap').keys()].filter((k) => k.startsWith('gr_'))).toHaveLength(0);
  });
});
