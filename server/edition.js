/**
 * The feature registry (Documentation/group_requests.md §4) and the host role.
 *
 * Every MAIA is the same MAIA (the full edition and MAIA_EDITION are gone,
 * December 2026). Core features are on; the rest stay off until the user
 * turns them on.
 *
 * The server enforces this (I-26): server/edition-routes.js maps every
 * route to a feature, and its /api guard answers 403 FEATURE_OFF for a
 * feature that is off, whatever the UI shows. The registry is also the
 * only source of the text that describes a feature: when the private AI
 * suggests turning one on, the confirm card quotes this text, never the
 * AI's (I-27).
 */

// A feature's mode:
//   'on'          always on
//   'unlockable'  off until the user turns it on (userDoc.features[key].enabledAt)
//   'off'         not available (retired)
export const FEATURE_MODES = Object.freeze(['on', 'unlockable', 'off']);

const feature = (name, description, whatItMeans, mode) =>
  Object.freeze({ name, description, whatItMeans, mode });

const CORE = 'on';
const UNLOCKABLE = 'unlockable';

export const FEATURES = Object.freeze({
  account: feature('Account',
    'Sign in with a passkey, your verified email, your MAIA folder, and backup and restore.',
    null, CORE),
  'groups-core': feature('Groups',
    'Join a group, receive its suggested policies and their updates, and send and receive requests through the group.',
    null, CORE),
  policies: feature('Sharing policies',
    'Your rules for who may see or add what, with a way to test them before you turn sharing on.',
    null, CORE),
  requests: feature('Requests',
    'Every request to your MAIA in one list, where you decide, stop sharing, and see what happened.',
    null, CORE),
  summary: feature('Patient Summary',
    'Your Patient Summary and Current Medications, the privacy-filtered copy that may be shared, and PDF copies in your folder.',
    null, CORE),
  advisor: feature('Private AI',
    'A private AI that helps you understand and edit your policies, your summary and your requests.',
    null, CORE),
  notifications: feature('Email notifications',
    'An email when something was shared or needs your decision, and a weekly summary.',
    null, CORE),
  gnap: feature('Request API (GNAP)',
    'The standard way people, apps and other MAIAs ask your MAIA for information. Your request pages use it too.',
    null, CORE),
  'documents-in': feature('Documents from others',
    'Lets others add documents, such as a radiology report, to your folder when your rules allow it.',
    null, CORE),
  'requests-out': feature('Requests you send',
    'Lets your MAIA ask other MAIAs for information for you, after you click Send.',
    null, CORE),

  'records-index': feature('Search all my records',
    'Indexes the record files in your folder so your private AI can answer questions from all of them.',
    'Copies your record files into a private search index at the hosting service. Indexing takes a few minutes, and the host pays for a search cluster.',
    UNLOCKABLE),
  'lists-full': feature('Lists',
    'Categories, encounters, out-of-range labs and medication worksheets built from your records.',
    null, UNLOCKABLE),
  'second-ai': feature('Second private AI',
    'A second private AI, on an open-weights model you choose, for a second opinion.',
    'Creates a second AI agent at the hosting service.',
    UNLOCKABLE),
  'public-ai': feature('Public AIs',
    'Chat with commercial AI models from Anthropic, OpenAI, DeepSeek or Google.',
    'What you send in those chats goes to that model\'s provider.',
    UNLOCKABLE),
  // Saving a chat is the patient's own click (chat text is then stored on
  // the MAIA server), and a clinician link exists only once the patient
  // shares one.
  'saved-chats': feature('Saved chats',
    'Keep chats so you can come back to them.',
    'Chat text is stored on the MAIA server.',
    CORE),
  'deep-links': feature('Links for clinicians',
    'Share a link that lets a clinician chat with your private AI about your records.',
    'Anyone with the link can ask your private AI questions until you remove the link.',
    CORE),
  'peer-messaging': feature('Messages with members',
    'Message threads with other members of your groups, the Everyone channel, the member directory and mentors.',
    null, UNLOCKABLE),
  vouch: feature('People I vouch for',
    'Give people you know stronger standing, so your rules can treat them as verified by you.',
    null, UNLOCKABLE),
  diary: feature('Patient Diary',
    'A private diary in your Workbook.',
    null, UNLOCKABLE),
  references: feature('References',
    'Links and reference documents you keep for your private AI.',
    null, UNLOCKABLE),
  'mobile-preview': feature('Mobile Preview',
    'Two phone screens in your Workbook, yours and a physician\'s, that show each conversation live between the physician, your MAIA twin and you. Either of you can write to the other or ask your twin; what you ask it, only you see until you share the answer. From your phone you can also invite a physician to use MAIA from their own phone.',
    null, UNLOCKABLE),
  // The encounter on two phones, spoken (spec §4.4): the patient's choice, because the audio goes to another company.
  'encounter-listening': feature('Listening in a visit',
    'During a visit, your phone or your invited physician\'s phone can listen. What is said is written out on both phones, with who said it, and MAIA suggests requests to the physician from what they ask.',
    'The audio goes to AssemblyAI to be written out and is not kept. What was said is kept with the conversation on your MAIA until you delete it.',
    UNLOCKABLE),
  'privacy-filter-editor': feature('Privacy filter editor',
    'Edit the full list of names and details that are replaced before anything is shared. Reviewing your Patient Summary\'s replacements stays part of Patient Summary.',
    null, UNLOCKABLE),

  // Retired with the full edition: GNAP replaced it. Its routes stay
  // refused until their code is removed (Documentation/Issues.md 160).
  'legacy-requests': feature('Request form with email delivery',
    'The original group request form, which answers requesters by email.',
    null, 'off')
});

export const featureMode = (key) => FEATURES[key]?.mode || 'off';

/** Is `key` on for this user? `userDoc` matters only for unlockable features. */
export const isFeatureEnabled = (key, userDoc = null) => {
  const mode = featureMode(key);
  if (mode === 'on') return true;
  if (mode === 'unlockable') return !!userDoc?.features?.[key]?.enabledAt;
  return false;
};

// ── Host role (MAIA_HOST_ROLE) ──────────────────────────────────────────
// 'patients' (default): a host for patients' MAIAs. 'group-only': a host
// that runs groups and nothing else — no patient accounts, no private AIs,
// no health records (trustee.ai as a demonstration host). Members join its
// groups from their own MAIA host; MAIA_MEMBER_HOSTS names the hosts its
// welcome page offers for that (comma-separated https URLs).
export const HOST_ROLES = Object.freeze(['patients', 'group-only']);
export const resolveHostRole = (raw) => (String(raw ?? '').trim().toLowerCase() === 'group-only' ? 'group-only' : 'patients');
let currentHostRole = resolveHostRole(process.env.MAIA_HOST_ROLE);
export const getHostRole = () => currentHostRole;
export const isGroupOnlyHost = () => currentHostRole === 'group-only';
/** Tests only. */
export const setHostRoleForTests = (role) => { currentHostRole = resolveHostRole(role); return currentHostRole; };

export const parseMemberHosts = (raw) => String(raw || '').split(',')
  .map((s) => s.trim().replace(/\/$/, ''))
  .filter((s) => { try { const u = new URL(s); return u.protocol === 'https:' || /^(localhost|127\.0\.0\.1)$/.test(u.hostname); } catch { return false; } })
  .slice(0, 5);

/** The body of GET /api/edition: this host's role and the features. */
export const describeFeatures = (userDoc = null) => ({
  hostRole: currentHostRole,
  ...(currentHostRole === 'group-only' ? { memberHosts: parseMemberHosts(process.env.MAIA_MEMBER_HOSTS) } : {}),
  features: Object.fromEntries(Object.entries(FEATURES).map(([key, f]) => [key, {
    name: f.name,
    description: f.description,
    whatItMeans: f.whatItMeans,
    available: f.mode !== 'off',
    defaultOn: f.mode === 'on',
    unlockable: f.mode === 'unlockable',
    enabled: isFeatureEnabled(key, userDoc)
  }]))
});

/**
 * May the server create this user's primary private AI agent now? Only
 * once the email is verified, so an unverified visitor (or a bot) never
 * creates a DO resource (§9, I-26), and never on a group-only host.
 */
export const mayCreatePrimaryAgent = (userDoc) => !isGroupOnlyHost() && !!userDoc?.emailVerified;
