/**
 * The "Welcome to MAIA" email (Documentation/Phone_First_Setup.md §6.12), sent once when a new MAIA saves its first passkey to its verified email: its MAIA ID, that its passkey opens it on any phone or computer that shares the passkey, and a link that opens the sign-in for it.
 */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

/** The link in the email: the welcome page, offering "Sign in to <MAIA ID>" (App.vue reads ?signin=). */
export function welcomeLink(appUrl, userId) {
  const base = String(appUrl || '').replace(/\/+$/, '');
  return `${base}/?signin=${encodeURIComponent(userId)}`;
}

/** The email itself, plain text like MAIA's other emails. It never names anything from the records. */
export function welcomeEmail({ userId, appUrl }) {
  const link = welcomeLink(appUrl, userId);
  const text = [
    'Welcome to MAIA.',
    '',
    `Your MAIA ID is ${userId}.`,
    '',
    'You can sign in to your MAIA with your MAIA ID and your passkey on any phone or computer that shares your passkey, for example through iCloud Keychain or Google Password Manager.',
    '',
    `Open your MAIA: ${link}`,
    '',
    'When convenient, open that link in Chrome on your own computer and sign in with your passkey to create a MAIA Patient Folder. There you can add more health records and index them into a knowledge base for your private MAIA.',
    '',
    'MAIA never sends your health information by email.'
  ].join('\n');
  return { subject: 'Welcome to MAIA', text, link };
}

/**
 * Send the welcome once: only to a verified email, only if none was sent
 * before (`welcomeEmailSentAt` on the account). Returns what happened:
 * 'sent', 'skipped' (nothing to send, or already sent) or 'not-sent' (no
 * email service, as on a local run). Never throws.
 */
export async function sendWelcomeOnce({ cloudant, sendEmail, userId, appUrl, now = () => Date.now(), log = console }) {
  try {
    if (!ID_RE.test(String(userId || '')) || typeof sendEmail !== 'function') return 'skipped';
    const doc = await cloudant.getDocument('maia_users', userId);
    const to = typeof doc?.email === 'string' ? doc.email.trim() : '';
    if (!doc || doc.welcomeEmailSentAt || doc.emailVerified !== true || !EMAIL_RE.test(to)) return 'skipped';
    const mail = welcomeEmail({ userId, appUrl });
    const sent = await sendEmail(to, mail.subject, mail.text);
    if (!sent) {
      log.log(`[WELCOME-EMAIL] ${userId}: not sent (no email service); the link would be ${mail.link}`);
      return 'not-sent';
    }
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const fresh = await cloudant.getDocument('maia_users', userId);
      if (!fresh) break;
      fresh.welcomeEmailSentAt = new Date(now()).toISOString();
      try {
        await cloudant.saveDocument('maia_users', fresh);
        break;
      } catch (e) {
        if (e?.statusCode !== 409) throw e;
      }
    }
    log.log(`[WELCOME-EMAIL] ${userId}: sent`);
    return 'sent';
  } catch (e) {
    log.warn(`[WELCOME-EMAIL] ${userId}: ${e?.message || e}`);
    return 'not-sent';
  }
}
