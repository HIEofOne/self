/**
 * Small helpers for setting up a MAIA (Documentation/Phone_First_Setup.md, phase A and §6.12): checking the email and code as they are typed, the MAIA IDs this device remembers so a sign-in can name the passkey, and which accounts the welcome page offers at its top.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Is this a plausible email address (the server checks it again)? */
export const isEmail = (s: string): boolean => EMAIL_RE.test(String(s || '').trim());

/** "adrian@example.com" → "a…@example.com": what S2 shows. */
export function maskEmail(email: string): string {
  const e = String(email || '').trim();
  const at = e.lastIndexOf('@');
  if (at < 1) return e;
  return `${e[0]}…${e.slice(at)}`;
}

/** What the code field keeps: digits only, at most six. */
export const cleanCode = (s: string): string => String(s || '').replace(/\D/g, '').slice(0, 6);

// The MAIA ID that last signed in on this device. Naming it lets the passkey
// sheet ask every password manager for that passkey (Google Password Manager
// on an iPhone answers only then: Testing issue 71). Not a secret: it is in
// the passkey itself. Forgotten when the account is gone.
const LAST_ID_KEY = 'maia_last_user_id';
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

type KeyStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
const store = (): KeyStore | null => {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
};

export function rememberedUserId(s: KeyStore | null = store()): string | null {
  try {
    const v = s?.getItem(LAST_ID_KEY) || '';
    return ID_RE.test(v) ? v : null;
  } catch { return null; }
}

// Every MAIA that signed in on this device, most recent first (a few): the
// welcome page's other accounts, each with Sign in and Delete account.
const RECENT_KEY = 'maia_recent_user_ids';
const RECENT_MAX = 5;

export function recentUserIds(s: KeyStore | null = store()): string[] {
  let list: unknown = [];
  try { list = JSON.parse(s?.getItem(RECENT_KEY) || '[]'); } catch { list = []; }
  const ids = (Array.isArray(list) ? list : []).filter((v): v is string => typeof v === 'string' && ID_RE.test(v));
  const last = rememberedUserId(s);
  return [...new Set(last ? [last, ...ids] : ids)].slice(0, RECENT_MAX);
}

export function rememberUserId(userId: string, s: KeyStore | null = store()): void {
  if (!ID_RE.test(String(userId || ''))) return;
  try {
    const list = [userId, ...recentUserIds(s).filter((v) => v !== userId)].slice(0, RECENT_MAX);
    s?.setItem(LAST_ID_KEY, userId);
    s?.setItem(RECENT_KEY, JSON.stringify(list));
  } catch { /* private mode */ }
}

/** Forget the last MAIA ID (its account is gone, or its passkey isn't on this device). */
export function forgetUserId(s: KeyStore | null = store()): void {
  try {
    const last = rememberedUserId(s);
    s?.removeItem(LAST_ID_KEY);
    if (last) s?.setItem(RECENT_KEY, JSON.stringify(recentUserIds(s).filter((v) => v !== last)));
  } catch { /* nothing to forget */ }
}

/** Forget one MAIA (its account was deleted): from the list, and as the last one. */
export function forgetMaia(userId: string, s: KeyStore | null = store()): void {
  try {
    const rest = recentUserIds(s).filter((v) => v !== userId);
    if (rememberedUserId(s) === userId) s?.removeItem(LAST_ID_KEY);
    s?.setItem(RECENT_KEY, JSON.stringify(rest));
  } catch { /* nothing to forget */ }
}

/** The welcome email's link names its MAIA: `?signin=<MAIA ID>`. */
export function readSignInParam(search: string): string | null {
  try {
    const v = new URLSearchParams(search).get('signin') || '';
    return ID_RE.test(v) ? v : null;
  } catch { return null; }
}

/** A MAIA this device knows: from a folder on this computer, or one that signed in here. */
export interface KnownMaia { userId: string; displayName: string; folder: boolean }

/** What the welcome page offers first (§6.12). */
export type WelcomePrimary =
  | { kind: 'get-started' }
  | { kind: 'continue-setup'; userId: string }
  | { kind: 'sign-in'; maia: KnownMaia };

/**
 * The welcome page's top: one button (Get Started; Continue setting up a
 * MAIA that has no passkey yet; or Sign in to the MAIA that signed in here
 * last), then this device's other MAIAs, each with Sign in and Delete account.
 * `setupUserId`: the account of this browser's setup cookie, when it has no
 * passkey yet. `lastUserId`: the server's cookie of the last sign-in here.
 * `recent`: the MAIA IDs this device remembers, most recent first.
 * `folders`: the MAIAs found in this computer's folders.
 */
export function welcomeAccounts(o: {
  setupUserId?: string | null;
  lastUserId?: string | null;
  recent?: string[];
  folders?: Array<{ userId: string; displayName?: string }>;
}): { primary: WelcomePrimary; others: KnownMaia[] } {
  const known = new Map<string, KnownMaia>();
  const add = (userId: string | null | undefined, displayName?: string, folder = false) => {
    if (!userId || !ID_RE.test(userId)) return;
    const had = known.get(userId);
    known.set(userId, {
      userId,
      displayName: had?.displayName && had.displayName !== userId ? had.displayName : (displayName || userId),
      folder: !!had?.folder || folder
    });
  };
  for (const id of o.recent || []) add(id);
  add(o.lastUserId);
  for (const f of o.folders || []) add(f.userId, f.displayName, true);
  const setup = o.setupUserId && ID_RE.test(o.setupUserId) ? o.setupUserId : null;
  if (setup) {
    known.delete(setup);
    return { primary: { kind: 'continue-setup', userId: setup }, others: [...known.values()] };
  }
  // The most recent sign-in: this device's own memory first, then the server's cookie, then a folder.
  const firstId = (o.recent || []).find((id) => known.has(id)) || (o.lastUserId && known.has(o.lastUserId) ? o.lastUserId : null)
    || (o.folders || []).map((f) => f.userId).find((id) => known.has(id)) || null;
  if (!firstId) return { primary: { kind: 'get-started' }, others: [] };
  const maia = known.get(firstId)!;
  known.delete(firstId);
  return { primary: { kind: 'sign-in', maia }, others: [...known.values()] };
}

/** The answer to "what does this verified email open?" (POST /api/phone-setup/email). */
export type EmailNext =
  | { next: 'new' }
  | { next: 'passkey'; userId: string; displayName: string }
  | { next: 'sign-in'; userId: string; others: string[] };

/** Read the server's answer; anything unexpected is null. */
export function readEmailNext(d: unknown): EmailNext | null {
  const r = d as { success?: boolean; next?: string; userId?: string; others?: unknown; user?: { userId?: string; displayName?: string } } | null;
  if (!r?.success) return null;
  if (r.next === 'new') return { next: 'new' };
  if (r.next === 'sign-in' && r.userId && ID_RE.test(r.userId)) {
    // The email's other MAIAs, the one used last first: offered beside it.
    const others = (Array.isArray(r.others) ? r.others : []).filter((id): id is string => typeof id === 'string' && ID_RE.test(id) && id !== r.userId).slice(0, 4);
    return { next: 'sign-in', userId: r.userId, others };
  }
  if (r.next === 'passkey' && r.user?.userId && ID_RE.test(r.user.userId)) {
    return { next: 'passkey', userId: r.user.userId, displayName: r.user.displayName || r.user.userId };
  }
  return null;
}
