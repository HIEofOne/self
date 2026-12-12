#!/usr/bin/env node
/**
 * GNAP reference client for a patient's personal MAIA (group_requests.md
 * §10.11). Asks for access, waits and continues as told, optionally sends
 * you to the email-verification page, and reads the artifact from the
 * resource server — the software counterpart of the request pages.
 *
 *   node scripts/gnap-client.mjs --as https://test.agropper.xyz/gnap/as/<asId> \
 *     [--datatype patient-summary] [--purpose clinical] [--name "Dr. Test"] \
 *     [--message "text"] [--thread <id>] [--interact] [--key ~/.maia-gnap-client.json] [--max-wait 300]
 *
 * --thread names the conversation the request belongs to (spec §3.2.3): 8 to
 * 64 letters, digits, "-" or "_".
 *
 * Record categories, and a question about them (Blinded_Notary_Spec.md §3.2.1):
 *     --categories lab-results,conditions [--from 2025-01-01] [--to 2025-12-31]
 *     --categories lab-results --ask "What was the last TSH?"
 *
 * In the requester's own words (§3.2.2): the patient's MAIA drafts the request,
 * this client prints the draft and sends it. --draft-only stops before sending.
 *     --say "what was her last TSH in the past year?" [--draft-only]
 *
 * --log <file> appends this run to a Markdown file: the request, each step
 * with its time as the requester sees it, and the response in full. The
 * response is the patient's data: keep the file where the patient keeps theirs.
 *
 * The patient finds their address with GET /api/gnap/request-link while
 * signed in (P5 shows it on screen). The client key is Ed25519, kept in
 * --key (created on first use); it signs every request (RFC 9421).
 */
import { readFileSync, writeFileSync, appendFileSync, existsSync } from 'fs';
import { homedir } from 'os';
import path from 'path';
import { generateKeyPairSync, randomBytes } from 'crypto';
import { signRequest } from '../server/gnap/httpsig.js';

const ACCESS_TYPE = 'urn:maia:access:record:v1';
const ACCESS_TYPE_V2 = 'urn:maia:access:record:v2';

const args = (() => {
  const out = { datatype: 'patient-summary', purpose: 'clinical', name: 'MAIA reference client', maxWait: 300 };
  const a = process.argv.slice(2);
  for (let i = 0; i < a.length; i++) {
    const k = a[i];
    const v = () => a[++i];
    if (k === '--as') out.as = v();
    else if (k === '--datatype') out.datatype = v();
    else if (k === '--categories') out.categories = v().split(',').map((s) => s.trim()).filter(Boolean);
    else if (k === '--ask') out.ask = v();
    else if (k === '--say') out.say = v();
    else if (k === '--draft-only') out.draftOnly = true;
    else if (k === '--from') out.from = v();
    else if (k === '--to') out.to = v();
    else if (k === '--form') out.form = v();
    else if (k === '--purpose') out.purpose = v();
    else if (k === '--name') out.name = v();
    else if (k === '--message') out.message = v();
    else if (k === '--thread') out.thread = v();
    else if (k === '--key') out.key = v();
    else if (k === '--max-wait') out.maxWait = Number(v());
    else if (k === '--log') out.log = v();
    else if (k === '--interact') out.interact = true;
    else if (k === '--help' || k === '-h') out.help = true;
    else { console.error(`Unknown option ${k}`); process.exit(2); }
  }
  return out;
})();

if (args.help || !args.as) {
  console.log('Usage: node scripts/gnap-client.mjs --as <grant endpoint URL> [--datatype patient-summary|meds-allergies|…] [--categories lab-results,conditions,… [--from YYYY-MM-DD] [--to YYYY-MM-DD] [--ask "question"]] [--purpose clinical|…] [--name "…"] [--message "…"] [--thread id] [--interact] [--key file] [--max-wait seconds] [--log file.md]');
  process.exit(args.help ? 0 : 2);
}

// --log: what this run did, written when the process ends (however it ends).
const run = { startedAt: new Date(), request: null, steps: [], response: null };
const clock = (d) => d.toISOString().slice(11, 19);
/** A step the requester sees: printed, and kept for the log with its time. */
const say = (text) => { run.steps.push({ at: new Date(), text: String(text).trim() }); console.log(text); };
if (args.log) {
  process.on('exit', () => {
    const r = run.request || {};
    const secs = ((run.steps.length ? run.steps[run.steps.length - 1].at : new Date()) - run.startedAt) / 1000;
    const section = [
      `## ${run.startedAt.toISOString().slice(0, 16).replace('T', ' ')} UTC · ${r.kind || 'request'} · ${(r.datatypes || []).join(', ')}`,
      '',
      `- **To:** ${args.as}`,
      `- **From:** ${args.name} (reference client${args.interact ? ', email check offered' : ', email not verified'})`,
      `- **Asked for:** ${r.kind === 'question' ? 'an answer from' : 'the records in'} ${(r.datatypes || []).join(', ')}; purpose ${args.purpose}; period ${r.period ? `${r.period.start || 'any'} to ${r.period.end || 'today'}` : 'any'}; names ${args.form || 'as the patient’s MAIA decides'}`,
      ...(r.said ? [`- **Typed:** ${r.said}`, `- **Drafted by:** ${r.draftedBy}`] : []),
      ...(r.question ? [`- **Question:** ${r.question}`] : []),
      '',
      '**What happened, as the requester sees it**',
      '',
      '| Time (UTC) | Step |', '|---|---|',
      `| ${clock(run.startedAt)} | Request sent |`,
      ...run.steps.map((s) => `| ${clock(s.at)} | ${s.text.replace(/\|/g, '/').replace(/\n+/g, ' ')} |`),
      '',
      `Took ${secs.toFixed(1)} s from sending to the last step.`,
      '',
      '**Response**',
      '',
      run.response ? ['```text', run.response.trim().replace(/```/g, "'''"), '```'].join('\n') : '*None: nothing was released to the requester in this run.*',
      '', ''
    ].join('\n');
    try { appendFileSync(args.log, section); } catch (e) { console.error(`Could not write the log: ${e?.message || e}`); }
  });
}

const keyFile = args.key || path.join(homedir(), '.maia-gnap-client.json');
const loadKey = () => {
  if (existsSync(keyFile)) return JSON.parse(readFileSync(keyFile, 'utf8'));
  const { privateKey } = generateKeyPairSync('ed25519');
  const jwk = { ...privateKey.export({ format: 'jwk' }), kid: `maia-client-${randomBytes(6).toString('hex')}` };
  writeFileSync(keyFile, JSON.stringify(jwk, null, 2), { mode: 0o600 });
  console.log(`New client key saved to ${keyFile}`);
  return jwk;
};
const priv = loadKey();
const pub = { kty: priv.kty, crv: priv.crv, x: priv.x, kid: priv.kid };

const signedFetch = async (method, url, { body = null, token = null } = {}) => {
  const text = body ? JSON.stringify(body) : null;
  const headers = { ...(text ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `GNAP ${token}` } : {}) };
  const sig = signRequest({ method, targetUri: url, headers, body: text, privateJwk: priv });
  const r = await fetch(url, { method, headers: { ...headers, ...sig }, ...(text ? { body: text } : {}) });
  const data = r.status === 204 ? null : await r.json().catch(() => ({}));
  return { status: r.status, data };
};

const sleep = (s) => new Promise((res) => setTimeout(res, s * 1000));

const readArtifact = async (at) => {
  const loc = at.access?.[0]?.locations?.[0];
  let r = await signedFetch('GET', loc, { token: at.value });
  // An answer still being written: come back as told.
  for (let tries = 0; r.status === 202 && tries < 60; tries++) {
    say('The answer is being prepared…');
    await sleep(r.data?.wait || 5);
    r = await signedFetch('GET', loc, { token: at.value });
  }
  if (r.status !== 200) {
    say(`Resource server said ${r.status}: ${JSON.stringify(r.data?.error || r.data)}`);
    process.exit(1);
  }
  const d = r.data;
  say(d.type === 'answer' ? 'Answer received' : d.type === 'reply' ? 'The patient replied in their own words' : 'Records received');
  const out = [];
  const show = (text) => { out.push(text); console.log(text); };
  const missing = d.unavailable?.length ? `\nNothing to share for: ${d.unavailable.join(', ')}` : '';
  if (d.type === 'answer') {
    show(`\n── Answer (${d.form}, ${d.model}, retrieved ${d.retrievedAt}) ──\nQ: ${d.question}\n\n${d.answer}\n\nFrom: ${d.basedOn.map((b) => `${b.label} (${b.count})`).join(', ')}${missing}\n\n${d.attribution}`);
  } else if (d.type === 'records') {
    for (const p of d.records) show(`\n── ${p.label}: ${p.count} (${d.form}, retrieved ${d.retrievedAt}) ──\n${p.text || '(none in the period asked for)'}`);
    show(`${missing}\n\n${d.attribution}`);
  } else if (d.type === 'reply') {
    show(`\n── The patient's own words (retrieved ${d.retrievedAt}) ──`);
  } else {
    show(`\n── ${d.datatype} (retrieved ${d.retrievedAt}) ──\n${d.text}\n\n${d.attribution}`);
  }
  // What the patient wrote back themselves, with or in place of the records.
  for (const p of d.replies || []) {
    if (p.kind === 'twin') {
      show(`\nThe patient asked their MAIA twin (${p.at}): ${p.question}\n${p.answer || '(its answer is no longer held)'}${p.basedOn?.length ? `\nFrom: ${p.basedOn.map((b) => `${b.label} (${b.count})`).join(', ')}` : ''}`);
    } else show(`\nThe patient wrote (${p.at}):\n${p.text}`);
  }
  if (d.type === 'reply') show(`\n${d.attribution}`);
  run.response = out.join('\n');
};

/** --say: the patient's MAIA turns the words into a request; the flags a draft would set are filled in from it. */
const draftFromWords = async () => {
  const res = await fetch(`${args.as.replace(/\/$/, '')}/draft`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: args.say }) });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) { console.error(`Draft failed: ${body?.error?.code || res.status} (${body?.error?.description || ''})`); process.exit(1); }
  if (!body.draft) { console.log(`No request drafted (${body.reason}): the words ask for nothing the vocabulary names.`); process.exit(0); }
  const d = body.draft;
  console.log(`Drafted by ${body.by}: ${body.words}${d.question ? `\n  Question: ${d.question}` : ''}`);
  if (args.draftOnly) process.exit(0);
  args.categories = d.datatypes;
  args.ask = d.action === 'ask' ? d.question : undefined;
  args.from = d.period?.start;
  args.to = d.period?.end;
  return body.by;
};

const main = async () => {
  const draftedBy = args.say ? await draftFromWords() : null;
  const access = args.categories
    ? {
      type: ACCESS_TYPE_V2, actions: [args.ask ? 'ask' : 'read'], datatypes: args.categories, purpose: args.purpose,
      ...(args.from || args.to ? { period: { ...(args.from ? { start: args.from } : {}), ...(args.to ? { end: args.to } : {}) } } : {}),
      ...(args.ask ? { question: args.ask } : {}), ...(args.form ? { form: args.form } : {})
    }
    : { type: ACCESS_TYPE, actions: [args.datatype === 'notification-only' ? 'notify' : 'read'], datatypes: [args.datatype], purpose: args.purpose };
  run.request = {
    kind: args.ask ? 'question' : 'records', datatypes: access.datatypes, period: access.period || null, question: access.question || null,
    ...(args.say ? { said: args.say, draftedBy } : {})
  };
  const grant = {
    access_token: { access: [access] },
    client: { key: { proof: 'httpsig', jwk: pub }, display: { name: args.name } },
    ...(args.interact ? { interact: { start: ['redirect'] } } : {}),
    ...(args.message ? { maia_message: args.message } : {}),
    ...(args.thread ? { maia_thread: args.thread } : {})
  };
  let r = await signedFetch('POST', args.as, { body: grant });
  const started = Date.now();
  for (;;) {
    if (r.data?.access_token) {
      say('Allowed. Reading…');
      return readArtifact(r.data.access_token);
    }
    if (r.data?.error) {
      say(`Finished: ${r.data.error.code || r.data.error}${r.data.error.description ? ` (${r.data.error.description})` : ''}`);
      process.exit(r.data.error.code === 'request_denied' ? 0 : 1);
    }
    if (!r.data?.continue) {
      say(`Unexpected response (${r.status}): ${JSON.stringify(r.data)}`);
      process.exit(1);
    }
    if (r.data.interact?.redirect) {
      console.log(`To verify your email, open:\n  ${r.data.interact.redirect}`);
    }
    const { uri, wait, access_token: ct } = r.data.continue;
    if ((Date.now() - started) / 1000 + wait > args.maxWait) {
      say('Still waiting for the patient when this client stopped waiting.');
      console.log(`Continue later at ${uri} (not saved; rerun to ask again).`);
      process.exit(0);
    }
    say(`Waiting ${wait} s for the patient…`);
    await sleep(wait);
    r = await signedFetch('POST', uri, { token: ct.value });
  }
};

main().catch((e) => { console.error(e?.message || e); process.exit(1); });
