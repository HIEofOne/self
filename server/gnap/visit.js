/**
 * The visit going on (Documentation/Blinded_Notary_Spec.md §4.4, Phone_First_Setup.md §6.10): which guest is with the patient, in which conversation, and whether their phone should be listening, kept on the patient's MAIA so that every phone and window shows the same one.
 *
 * Neither the patient nor the doctor can be asked to watch a phone during
 * an encounter, so no phone keeps a visit to itself: a page that was
 * reloaded, hidden, locked or closed reads it from here and goes on. One
 * document per patient, `visit_<userId>` in maia_gnap.
 *
 * A visit opens when a guest joins in person (or is let in by someone
 * they're with), or when the patient starts listening in a conversation.
 * It ends when the guest signs out, the patient ends it, removes the guest
 * or deletes its conversation, another guest's visit opens, or nothing has
 * happened for VISIT_IDLE_MS. A guest who signed out and comes back within
 * that time is in the same visit.
 */
import { randomBytes } from 'crypto';
import { GNAP_DB, getDoc, updateDoc } from './store.js';
import { changeEncounter, listeningOf, loadEncounter, newEncounter, stopListening } from './encounters.js';
import { publishChange } from './events.js';

/** A visit with nothing new for this long is over. */
export const VISIT_IDLE_MS = 4 * 60 * 60 * 1000;
/** Listening that was interrupted (a locked phone, a lost connection) goes on by itself within this long; later, only a tap starts it. */
export const RESUME_MS = 10 * 60 * 1000;
/** How often listening is noted as activity. */
const TOUCH_MS = 5 * 60 * 1000;

export const visitIdFor = (userId) => `visit_${userId}`;
export const newThread = () => randomBytes(12).toString('hex');
const iso = (now) => new Date(now).toISOString();

/** The visit, when it is still going on. */
export const currentVisit = (d, now = Date.now()) => (d && d.type === 'gnap_visit' && d.thread && !d.endedAt
  && now - Date.parse(d.activeAt) < VISIT_IDLE_MS ? d : null);
export const loadVisit = async (cloudant, userId, now = Date.now()) => currentVisit(await getDoc(cloudant, visitIdFor(userId)), now);

/** Listening stops in a conversation, whichever phone it was. */
const haltListening = (cloudant, userId, thread, now) => changeEncounter(cloudant, userId, thread,
  (d) => (d.listening ? stopListening(d, { session: d.listening.session, now }) : false));

const saveVisit = async (cloudant, userId, fields) => {
  const id = visitIdFor(userId);
  const put = (d) => {
    for (const k of Object.keys(d)) if (!k.startsWith('_')) delete d[k];
    Object.assign(d, { type: 'gnap_visit', userId }, fields);
    return true;
  };
  const changed = await updateDoc(cloudant, id, put);
  if (changed) return changed;
  const fresh = { _id: id };
  put(fresh);
  try { await cloudant.saveDocument(GNAP_DB, fresh); return fresh; } catch (e) {
    if (e?.statusCode !== 409) throw e;
    return updateDoc(cloudant, id, put);
  }
};

/**
 * A visit opens, or moves to another conversation. Its conversation is made
 * now, so both phones share it before anything is said or asked in it, and
 * an earlier visit is over: what its phones heard stays in its own.
 */
export async function openVisit(cloudant, { userId, thread, subject = null, invitation = null, physicianName = '', how = 'listening', anything = false, listen = null }, now = Date.now()) {
  const before = await loadVisit(cloudant, userId, now);
  const same = !!before && before.thread === thread;
  if (before && !same) await haltListening(cloudant, userId, before.thread, now);
  await changeEncounter(cloudant, userId, thread, (d) => {
    if (d.visitAt && (d.subject || !subject)) return false;
    d.visitAt = d.visitAt || iso(now);
    if (!d.subject && subject) d.subject = subject;
    if (!d.physicianName && physicianName) d.physicianName = String(physicianName).slice(0, 120);
    return true;
  }, { create: () => newEncounter({ userId, thread, subject, physicianName, solo: how === 'just-me', now }) });
  const visit = await saveVisit(cloudant, userId, {
    thread, subject, invitation: invitation || (same ? before.invitation : null), physicianName: String(physicianName || '').slice(0, 120),
    how: same ? before.how : how, anything: same ? !!before.anything : !!anything,
    openedAt: same ? before.openedAt : iso(now), ...(same && before.returnedAt ? { returnedAt: before.returnedAt } : {}), activeAt: iso(now), listen,
    ...(same && before.listenDeclinedAt ? { listenDeclinedAt: before.listenDeclinedAt } : {})
  });
  // The guest whose visit this replaces hears of it too: the write itself tells only this one's phones.
  if (before && before.subject !== subject) publishChange(userId, { id: 'visit', subject: before.subject });
  return visit;
}

/** The visit is over, when it is this guest's or this conversation (or whichever it is); listening stops. */
export async function endVisit(cloudant, userId, { subject, thread, by = 'patient' } = {}, now = Date.now()) {
  let ended = null;
  await updateDoc(cloudant, visitIdFor(userId), (d) => {
    ended = null;
    if (d.type !== 'gnap_visit' || d.endedAt || (subject !== undefined && d.subject !== subject) || (thread !== undefined && d.thread !== thread)) return false;
    // One already over for want of anything happening isn't gone back to.
    Object.assign(d, { endedAt: iso(now), endedBy: currentVisit(d, now) ? by : 'idle', listen: null });
    ended = d;
    return true;
  });
  if (ended) await haltListening(cloudant, userId, ended.thread, now);
  return !!ended;
}

/** A guest who signed out is back, soon enough: the same visit goes on, and their patient is asked again about listening. */
export async function reopenVisit(cloudant, userId, subject, now = Date.now()) {
  let back = false;
  await updateDoc(cloudant, visitIdFor(userId), (d) => {
    back = d.type === 'gnap_visit' && !!subject && d.subject === subject && d.endedBy === 'guest' && !!d.endedAt && now - Date.parse(d.endedAt) < VISIT_IDLE_MS;
    if (!back) return false;
    delete d.endedAt;
    delete d.endedBy;
    delete d.listenDeclinedAt;
    Object.assign(d, { activeAt: iso(now), returnedAt: iso(now), listen: null });
    return true;
  });
  return back;
}

/**
 * A fresh page in the same visit ("New conversation", from either phone):
 * both phones go to it, and a phone that is listening goes on there.
 */
export async function movePage(cloudant, visit, thread, now = Date.now()) {
  const { userId } = visit;
  const old = await loadEncounter(cloudant, userId, visit.thread);
  const carried = listeningOf(old, now);
  const { doc, out } = await changeEncounter(cloudant, userId, thread, (d) => {
    if (d.subject !== visit.subject) return { error: 'NOT_FOUND' };
    d.visitAt = iso(now);
    if (carried) {
      d.listening = { ...carried };
      d.voices = { [carried.session]: { ...(old.voices?.[carried.session] || {}) } };
      d.voiceNames = { [carried.session]: { ...(old.voiceNames?.[carried.session] || {}) } };
    }
    return true;
  }, { create: () => newEncounter({ userId, thread, subject: visit.subject, physicianName: visit.physicianName, solo: visit.how === 'just-me', now }) });
  if (!doc || out?.error) return false;
  await haltListening(cloudant, userId, visit.thread, now);
  let moved = false;
  await updateDoc(cloudant, visitIdFor(userId), (d) => {
    moved = !!currentVisit(d, now) && d.subject === visit.subject;
    if (moved) Object.assign(d, { thread, activeAt: iso(now) });
    return moved;
  });
  return moved;
}

/** Whether the visit's phone should be listening: noted when it starts, when it is interrupted, and when its person stops it. */
export async function noteListening(cloudant, userId, thread, change, now = Date.now()) {
  await updateDoc(cloudant, visitIdFor(userId), (d) => {
    if (!currentVisit(d, now) || d.thread !== thread) return false;
    if (change === 'alive') {
      if (now - Date.parse(d.activeAt) < TOUCH_MS) return false;
    } else if (change === 'lost') {
      if (!d.listen?.wanted) return false;
      d.listen.lostAt = iso(now);
    } else d.listen = { ...(d.listen || {}), wanted: false };
    d.activeAt = iso(now);
    return true;
  });
}

/**
 * The patient's "Not now" to Activate listening: their phones stop asking for
 * the rest of this visit (until a guest who signed out comes back). They ask
 * until one of them is tapped, Activate or Not now (Phone_First_Setup.md §6.10).
 */
export async function declineListening(cloudant, userId, thread, now = Date.now()) {
  let done = false;
  await updateDoc(cloudant, visitIdFor(userId), (d) => {
    done = !!currentVisit(d, now) && d.thread === thread;
    if (!done || d.listenDeclinedAt) return false;
    d.listenDeclinedAt = iso(now);
    return true;
  });
  return done;
}

/**
 * Is the visit being listened to: 'on', 'paused' (interrupted, and its
 * phone should go on by itself), or 'off'. `enc` is its conversation.
 */
export const listeningState = (visit, enc, now = Date.now()) => {
  if (listeningOf(enc, now)) return 'on';
  const l = visit?.listen;
  if (!l?.wanted) return 'off';
  const since = Math.max(...[l.lostAt, enc?.listening?.beat, l.at].map((t) => Date.parse(t || '') || 0));
  return now - since < RESUME_MS ? 'paused' : 'off';
};

/** A guest's visit that the patient ended (or deleted its conversation), lately: what their phone tells them (Phone_First_Setup.md §6.10). */
export const endedByPatient = (d, subject, now = Date.now()) => (d && d.type === 'gnap_visit' && !!subject && d.subject === subject
  && d.endedAt && d.endedBy === 'patient' && now - Date.parse(d.endedAt) < VISIT_IDLE_MS ? { at: d.endedAt, thread: d.thread } : null);

/** What a phone is told of the visit. The device that listens is named to the patient's phones alone, so the right one goes on. */
export const visitView = (visit, enc, { side, here = false, now = Date.now() }) => (visit ? {
  thread: visit.thread, physicianName: visit.physicianName || '', openedAt: visit.openedAt, ...(visit.returnedAt ? { returnedAt: visit.returnedAt } : {}),
  listening: listeningState(visit, enc, now),
  ...(side === 'patient' ? {
    how: visit.how, anything: !!visit.anything, here, listened: !!visit.listen, ...(visit.listenDeclinedAt ? { declined: true } : {}),
    ...(visit.invitation ? { invitation: visit.invitation } : {}), ...(visit.listen?.device ? { device: visit.listen.device } : {})
  } : {})
} : null);
