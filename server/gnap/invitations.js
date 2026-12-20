/**
 * One-time invitations from a patient to a clinician, and the clinicians who redeem them with a passkey on this host (Blinded_Notary_Spec.md Steps 1–3, Profile H).
 *
 * Kept in the GNAP database:
 *   inv_<id>       an invitation: whose, for whom (the patient's own label),
 *                  whether it lets them ask anything, when it ends, and once
 *                  redeemed, by which clinician and under which identifier.
 *                  The id is a hash of the link's token, so the link alone
 *                  finds it; the token is kept only while the link is open,
 *                  so the patient can copy it again.
 *   invidx_<user>  the ids of one patient's invitations, newest last.
 *   clin_<id>      a clinician: the name they gave, their passkeys, and the
 *                  patients whose invitations they redeemed.
 *   clincred_<h>   a passkey's credential id → its clinician.
 *
 * A clinician's identifier at one patient's MAIA (`subject`) is random and
 * kept per patient, so two patients' MAIAs never see the same identifier
 * for the same clinician (spec Step 3).
 *
 * A guest the patient stopped, or whose visit the patient ended, may ask to
 * restart (`restartAsk` on their invitation, Phone_First_Setup.md §6.10):
 * the patient's *Let them in* puts the same invitation back, with its
 * devices, its rule and its conversations. A guest the patient removed from
 * their list (`offListAt`) can't ask.
 */
import { createHash, randomBytes } from 'crypto';
import { getDoc, updateDoc } from './store.js';
import { endVisit, reopenVisit } from './visit.js';

/** How long a link stays open by default, and at most (days). */
export const INVITE_DAYS = 7;
export const MAX_INVITE_DAYS = 30;
/** Invitations one patient may hold at once, open or redeemed. */
export const MAX_INVITATIONS = 20;
/** While a guest's page stays open, when they were last seen is saved this often. */
export const SEEN_EVERY_MS = 5 * 60 * 1000;
/** A guest not seen for this long who opens their page again is back: a new session. */
export const SESSION_GAP_MS = 30 * 60 * 1000;
/** A redeemed invitation's standing on a device lasts this long, unless withdrawn. */
export const INVITED_INSTANCE_DAYS = 365;
/** After the patient's "Not now", a guest may ask to restart again after this long. */
export const RESTART_AGAIN_MS = 10 * 60 * 1000;

export const TOKEN_RE = /^[A-Za-z0-9_-]{32}$/;
export const newToken = () => randomBytes(24).toString('base64url');
const hashOf = (s) => createHash('sha256').update(String(s)).digest('base64url').slice(0, 32);
export const invitationIdFor = (token) => `inv_${hashOf(token)}`;
export const indexIdFor = (userId) => `invidx_${userId}`;
/** A clinician's identifier at one patient's MAIA: 22 characters, random. */
export const newSubject = () => randomBytes(16).toString('base64url');
export const newClinicianId = () => randomBytes(12).toString('base64url');
export const clinicianCredIdFor = (credentialId) => `clincred_${hashOf(credentialId)}`;

/** 'open', 'redeemed', 'expired' or 'withdrawn'. */
export const invitationState = (inv, now = Date.now()) => (
  inv.withdrawnAt ? 'withdrawn' : inv.redeemedAt ? 'redeemed' : Date.parse(inv.expiresAt) < now ? 'expired' : 'open');

/** What the patient's own list shows of one invitation. */
export const invitationSummary = (inv, now = Date.now()) => ({
  id: inv._id,
  name: inv.name || '',
  anything: !!inv.anything,
  createdAt: inv.createdAt,
  expiresAt: inv.expiresAt,
  state: invitationState(inv, now),
  redeemedAt: inv.redeemedAt || null,
  redeemerName: inv.redeemerName || null,
  withdrawnAt: inv.withdrawnAt || null,
  // Let in from a request they made in person (Phone_First_Setup.md §6.6), not by a link.
  letIn: !!inv.letIn,
  // Shown on the patient's phone for ten minutes, used with a name only (§6.10); and whether it asks for an email.
  inPerson: !!inv.inPerson,
  askEmail: !!inv.askEmail,
  // The email they verified, when one was asked for or they were let in with one.
  redeemerEmail: inv.redeemerEmail || inv.letIn?.email || null,
  // When they signed out of MAIA on their phone, until they sign in again (Phone_First_Setup.md §6.10).
  signedOutAt: inv.redeemedAt && !inv.withdrawnAt ? (inv.signedOutAt || null) : null,
  // When they last had this patient's page open, when they last arrived or came back, and whether they came in the room.
  lastSeenAt: inv.redeemedAt ? (inv.seenAt || inv.redeemedAt) : null,
  arrivedAt: inv.redeemedAt ? (inv.sessionAt || inv.redeemedAt) : null,
  remote: !(inv.inPerson || inv.letIn?.withPatient),
  // Taken off the patient's list of guests (the trash under History): only that takes a guest off it.
  offList: !!inv.offListAt,
  // The guest asked to restart, and the patient's answer.
  restart: restartView(inv),
  // The link, while it can still be used.
  ...(invitationState(inv, now) === 'open' && inv.token ? { token: inv.token } : {})
});

/** A guest's ask to restart: when, and the patient's answer (`yes`, `no`, or none yet). */
export const restartView = (inv) => (inv?.restartAsk?.askedAt ? {
  askedAt: inv.restartAsk.askedAt, answer: inv.restartAsk.answer || null, answeredAt: inv.restartAsk.answeredAt || null
} : null);

/** Is the invitation a request came in under still standing? (A withdrawn one stops the next read.) */
export async function invitationStands(cloudant, invitationId) {
  if (!invitationId) return false;
  const inv = await getDoc(cloudant, invitationId);
  return !!inv && inv.type === 'gnap_invitation' && !!inv.redeemedAt && !inv.withdrawnAt;
}

/** The invited clinician signed in on this browser (their own session, `clinicianId`), or null. */
export async function clinicianOfSession(cloudant, req, now = Date.now()) {
  const id = req.session?.clinicianId;
  const c = id ? await getDoc(cloudant, `clin_${id}`) : null;
  if (!c || c.type !== 'gnap_clinician') return null;
  // Signed in again, here or on another device: the patients' phones are told they're back.
  if (c.signedOutAt) {
    await markClinicianSignedIn(cloudant, c, true, new Date(now).toISOString()).catch(() => {});
    delete c.signedOutAt;
  }
  return c;
}

/**
 * Whether an invited clinician is signed in, kept on each patient's
 * invitation they hold (`signedOutAt`), so the patients' phones follow it:
 * the Workbook's physician phone goes back to waiting when its guest signs
 * out (Phone_First_Setup.md §6.10). Their next signed-in call marks them back.
 */
export async function markClinicianSignedIn(cloudant, clin, signedIn, at = new Date().toISOString()) {
  if (!clin || clin.type !== 'gnap_clinician') return;
  const id = clin._id.slice(5);
  const mark = (d) => {
    if (signedIn) {
      if (!d.signedOutAt) return false;
      delete d.signedOutAt;
    } else d.signedOutAt = at;
    // Signed out, their session with this patient is over: the next time they open the page is a new one (markSeen).
    if (!signedIn && d.type === 'gnap_invitation') d.sessionOver = true;
    return true;
  };
  for (const p of clin.patients || []) {
    const inv = await updateDoc(cloudant, p.invitationId, (d) => (d.type === 'gnap_invitation' && d.clinicianId === id && !d.withdrawnAt ? mark(d) : false)).catch(() => null);
    if (!inv?.subject || inv.clinicianId !== id || inv.withdrawnAt) continue;
    // Their visit with this patient ends with it, and goes on when they're back soon (gnap/visit.js).
    await (signedIn ? reopenVisit(cloudant, p.userId, inv.subject, Date.parse(at)) : endVisit(cloudant, p.userId, { subject: inv.subject, by: 'guest' }, Date.parse(at))).catch(() => null);
  }
  await updateDoc(cloudant, clin._id, mark).catch(() => null);
}

/**
 * A guest has this patient's page open: when they were last seen (`seenAt`,
 * saved every few minutes), and when this session began (`sessionAt`), once
 * they come back after signing out or a while away. Only their visits to
 * this patient count, so one patient never learns of another's.
 * `leaving` notes when the page closed, and begins no session.
 * → whether it was saved (which tells the patient's phones).
 */
export async function markSeen(cloudant, inv, now = Date.now(), { leaving = false } = {}) {
  const due = (d) => leaving || !!d.sessionOver || !d.seenAt || now - Date.parse(d.seenAt) >= SEEN_EVERY_MS;
  if (!inv || !due(inv)) return false;
  let saved = false;
  await updateDoc(cloudant, inv._id, (d) => {
    saved = d.type === 'gnap_invitation' && !!d.redeemedAt && !d.withdrawnAt && due(d);
    if (!saved) return false;
    const at = new Date(now).toISOString();
    if (!leaving && (d.sessionOver || now - Date.parse(d.seenAt || d.redeemedAt) > SESSION_GAP_MS)) d.sessionAt = at;
    if (!leaving) delete d.sessionOver;
    d.seenAt = at;
    return true;
  });
  return saved;
}

/** The invitation by which this clinician stands with the patient at this address, if it still does. */
export async function clinicianStanding(cloudant, clin, asId) {
  const as = /^[0-9a-f]{32}$/.test(String(asId || '')) ? await getDoc(cloudant, `as_${asId}`) : null;
  if (!as || as.retired || !clin) return null;
  for (const p of [...(clin.patients || [])].reverse()) {
    if (p.userId !== as.userId) continue;
    const inv = await getDoc(cloudant, p.invitationId);
    if (inv && inv.redeemedAt && !inv.withdrawnAt && inv.clinicianId === clin._id.slice(5)) return inv;
  }
  return null;
}

/** The latest invitation by which this clinician stood with the patient at this address, standing or withdrawn. */
export async function clinicianLastInvitation(cloudant, clin, asId) {
  const as = /^[0-9a-f]{32}$/.test(String(asId || '')) ? await getDoc(cloudant, `as_${asId}`) : null;
  if (!as || as.retired || !clin) return null;
  for (const p of [...(clin.patients || [])].reverse()) {
    if (p.userId !== as.userId) continue;
    const inv = await getDoc(cloudant, p.invitationId);
    if (inv && inv.type === 'gnap_invitation' && inv.redeemedAt && inv.clinicianId === clin._id.slice(5)) return inv;
  }
  return null;
}

/** Add an id to a patient's list (newest last), and drop those in `ended`: links and codes nobody used. */
export async function indexInvitation(cloudant, saveNew, userId, id, ended = []) {
  const idx = indexIdFor(userId);
  const done = await updateDoc(cloudant, idx, (d) => {
    if (!d.ids.includes(id)) d.ids = [...d.ids, id];
    if (ended.length) d.ids = d.ids.filter((x) => !ended.includes(x));
    return true;
  });
  if (!done) await saveNew({ _id: idx, type: 'gnap_invitation_index', userId, ids: [id] });
}
