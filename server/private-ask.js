/**
 * The patient's own private AI, asked one question outside the chat page: the same agent, the same identity and, for the patient, the same context as a private chat turn (routes/chat.js), so the twin answers on a phone as it would in the chat.
 *
 * Two audiences (Blinded_Notary_Spec.md §3.2.3):
 *   patient    the patient asks their twin on their phone. Exactly a private
 *              chat turn: the agent with the patient's whole record, the
 *              identity line, and the context every private turn gets in
 *              this edition (advisor-context.js). Only the patient sees the
 *              answer; they choose whether to share it.
 *   requester  a requester a rule lets ask anything (vocabulary v5,
 *              policies.js isAskAnything). The same agent and record, told
 *              who is asking, with the patient's summary but none of the
 *              patient's own business with MAIA (their rules, requests,
 *              features, logs). The caller replaces names when the
 *              requester may not have real ones.
 *
 * The agent answers from the patient's own knowledge base; nothing here
 * decides what may be shared. Proposal blocks the chat page would turn into
 * buttons (```policy-card, ```maia-feature, ```maia-request) are taken out:
 * a phone answer is words only.
 */
import { DigitalOceanProvider } from '../lib/chat-client/providers/digitalocean.js';
import { getOrCreateAgentApiKey, recreateAgentApiKey } from './utils/agent-helper.js';
import { buildEditionAdvisorContext } from './advisor-context.js';

const DEFAULT_MODEL = 'openai-gpt-oss-120b';
const MAX_HISTORY = 12;
const MAX_SUMMARY_CHARS = 12000;
const PROPOSAL_BLOCK = /```(?:policy-card|maia-feature|maia-request)\b[\s\S]*?(?:```|$)/g;

const isPlainObject = (v) => v && typeof v === 'object' && !Array.isArray(v);

/**
 * The line every private turn starts with, so the agent states truly what
 * it is (routes/chat.js uses the same one).
 */
export const agentIdentityMessage = (agentName, modelName) => ({
  role: 'system',
  content:
    'You are MAIA, this patient\'s private medical AI assistant, ' +
    `running as their dedicated agent "${agentName}" on model "${modelName || 'an unknown model'}" ` +
    'on their own MAIA deployment. If asked what AI or model you are, state exactly that ' +
    `(agent "${agentName}", model "${modelName || 'an unknown model'}") and do not speculate about ` +
    'your architecture beyond it.'
});

/** The patient's default private AI: the one the chat uses when they pick none. */
export const defaultAgentProfile = (userDoc) => {
  const profiles = isPlainObject(userDoc?.agentProfiles) ? userDoc.agentProfiles : {};
  const key = userDoc?.agentProfileDefaultKey || 'default';
  const p = isPlainObject(profiles[key]) ? profiles[key] : null;
  const agentId = p?.agentId || userDoc?.assignedAgentId || null;
  const agentName = p?.agentName || userDoc?.assignedAgentName || null;
  const endpoint = p?.endpoint || userDoc?.agentEndpoint || null;
  if (!agentId || !agentName || !endpoint) return null;
  return { key, agentId, agentName, endpoint, modelName: p?.modelName || userDoc?.agentModelName || null };
};

/** An answer with the chat page's proposal blocks taken out. */
export const wordsOnly = (text) => String(text || '').replace(PROPOSAL_BLOCK, '').replace(/\n{3,}/g, '\n\n').trim();

/** What a requester's question is answered with: who asks, and the patient's summary. */
const requesterContext = (userDoc, requester) => {
  const summary = String(userDoc?.patientSummary || '').trim();
  return {
    role: 'system',
    content: [
      `You are answering ${requester || 'a clinician'}, not the patient. The patient lets ${requester || 'them'} ask you anything about their record, and you answer as the patient's digital twin: from their records, plainly, citing the page ("p. 12") where your sources give one. When you repeat the summary or any part of it, keep each of its [File N p.<page>] citations next to the fact it supports.`,
      'Say when the records do not answer the question; never guess. Do not discuss the patient\'s sharing rules, requests or settings.',
      summary
        ? `THE PATIENT'S SUMMARY:\n${summary.length > MAX_SUMMARY_CHARS ? `${summary.slice(0, MAX_SUMMARY_CHARS)}\n[…]` : summary}`
        : 'The patient has no summary yet.'
    ].join('\n\n')
  };
};

/**
 * → privateAsk({ userDoc, question, history, audience, requester, context })
 *   → { text, model }; throws when the patient has no private AI
 *   (`NO_AGENT`) or it does not answer.
 *
 * `history` is the earlier turns of this conversation ({ role, content }),
 * `context` a line saying where the question was asked.
 */
export function createPrivateAsk({ cloudant, doClient, makeProvider = (key, endpoint) => new DigitalOceanProvider(key, { baseURL: endpoint }), log = () => {} } = {}) {
  const ask = async ({ userDoc, question, history = [], audience = 'patient', requester = '', context = '' }) => {
    if (!doClient || !cloudant) throw Object.assign(new Error('No private AI on this server'), { code: 'NO_AGENT' });
    const doc = userDoc;
    const profile = defaultAgentProfile(doc);
    if (!profile) throw Object.assign(new Error('The patient has no private AI'), { code: 'NO_AGENT' });
    const model = profile.modelName || doc.agentModelName || DEFAULT_MODEL;

    const messages = [
      agentIdentityMessage(profile.agentName, profile.modelName),
      ...(audience === 'patient'
        ? [{ role: 'system', content: await buildEditionAdvisorContext(cloudant, doc, { question }) }]
        : [requesterContext(doc, requester)]),
      ...(context ? [{ role: 'system', content: context }] : []),
      ...history.slice(-MAX_HISTORY).filter((m) => m && (m.role === 'user' || m.role === 'assistant') && m.content),
      { role: 'user', content: String(question) }
    ];

    const call = async (key) => makeProvider(key, profile.endpoint).chat(messages, { model });
    let res;
    try {
      res = await call(await getOrCreateAgentApiKey(doClient, cloudant, doc.userId, profile.agentId, profile.key));
    } catch (e) {
      const status = e?.status || e?.statusCode;
      if (status !== 401 && status !== 403) throw e;
      // A stale key: make a new one once, as the chat does.
      log(`[private-ask] ${status} from the agent; recreating its key`);
      res = await call(await recreateAgentApiKey(doClient, cloudant, doc.userId, profile.agentId, profile.key));
    }
    const text = wordsOnly(res?.content);
    if (!text) throw new Error('The private AI gave no answer');
    return { text, model: res?.model || model };
  };
  ask.ready = () => !!doClient && !!cloudant;
  return ask;
}
