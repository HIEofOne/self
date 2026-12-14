/**
 * Small helpers for setting up a MAIA on a phone (Documentation/Phone_First_Setup.md,
 * phase A): checking the email and code as they are typed, and the MAIA ID
 * this device remembers so its next sign-in can name the passkey.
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

export function rememberUserId(userId: string, s: KeyStore | null = store()): void {
  try { if (ID_RE.test(String(userId || ''))) s?.setItem(LAST_ID_KEY, userId); } catch { /* private mode */ }
}

export function forgetUserId(s: KeyStore | null = store()): void {
  try { s?.removeItem(LAST_ID_KEY); } catch { /* nothing to forget */ }
}

/** The answer to "what does this verified email open?" (POST /api/phone-setup/email). */
export type EmailNext =
  | { next: 'new' }
  | { next: 'passkey'; userId: string; displayName: string }
  | { next: 'sign-in'; userId: string };

/** Read the server's answer; anything unexpected is null. */
export function readEmailNext(d: unknown): EmailNext | null {
  const r = d as { success?: boolean; next?: string; userId?: string; user?: { userId?: string; displayName?: string } } | null;
  if (!r?.success) return null;
  if (r.next === 'new') return { next: 'new' };
  if (r.next === 'sign-in' && r.userId && ID_RE.test(r.userId)) return { next: 'sign-in', userId: r.userId };
  if (r.next === 'passkey' && r.user?.userId && ID_RE.test(r.user.userId)) {
    return { next: 'passkey', userId: r.user.userId, displayName: r.user.displayName || r.user.userId };
  }
  return null;
}
