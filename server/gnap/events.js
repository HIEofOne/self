/**
 * Change events for the phones of an encounter (Blinded_Notary_Spec.md §3.2.3): when a patient's request, its grant or an invitation changes, each phone following that patient is told at once over Server-Sent Events, and reloads what it shows.
 *
 * The events say only that something changed, and which request when it is
 * known; a phone then reads what it may see through its usual routes. A
 * clinician's stream passes on only the changes to their own requests (the
 * subject they were given when they redeemed the invitation).
 *
 * Events live in this server process. With more than one instance a phone
 * may miss one, and its regular check (every 15 seconds while a stream is
 * open) catches up.
 */
import { EventEmitter } from 'events';

const bus = new EventEmitter();
bus.setMaxListeners(0);

/** The most event streams one patient's MAIA keeps open at once (all their and their clinicians' phones). */
export const MAX_STREAMS_PER_PATIENT = 20;
/** A comment line this often keeps proxies from closing a quiet stream. */
export const HEARTBEAT_MS = 20000;
const ROW_PREFIX = 'asreq_gnap_';
/** The id an event carries when the patient's own conversation with their twin changed (Phone_First_Setup.md §6.9). */
export const MY_MAIA_EVENT = 'my-maia';
const open = new Map(); // userId → number of open streams

/**
 * Something about this patient's requests changed. `id` is the request
 * (`asreq_…`) when known; `subject` is the invited clinician it concerns.
 */
export const publishChange = (userId, { id = null, subject = null } = {}) => {
  if (!userId) return;
  bus.emit(`u:${userId}`, { id, subject });
};

/** What a document a phone shows is built from says about who to tell, or null. */
export const changeOf = (dbName, doc) => {
  if (!doc || typeof doc !== 'object' || !doc.userId) return null;
  const db = String(dbName || '');
  if (db === 'maia_as_requests' && doc.type === 'as_request') {
    return { userId: doc.userId, id: doc._id, subject: doc.invitee || null };
  }
  if (db === 'maia_gnap' && doc.type === 'gnap_grant' && String(doc._id).startsWith('gr_')) {
    const subject = doc.invited?.subject || doc.policyRequest?.party?.invitee || null;
    return { userId: doc.userId, id: `${ROW_PREFIX}${String(doc._id).slice(3)}`, subject };
  }
  if (db === 'maia_gnap' && doc.type === 'gnap_invitation') {
    return { userId: doc.userId, id: null, subject: doc.subject || null };
  }
  // What was said in an encounter (gnap/encounters.js): the phones re-read only that.
  if (db === 'maia_gnap' && doc.type === 'gnap_encounter' && doc.thread) {
    return { userId: doc.userId, id: `encounter:${doc.thread}`, subject: doc.subject || null };
  }
  // The visit going on (gnap/visit.js): the patient's phones, and its guest's.
  if (db === 'maia_gnap' && doc.type === 'gnap_visit') {
    return { userId: doc.userId, id: 'visit', subject: doc.subject || null };
  }
  // The patient's own conversation with their twin: their phones only (no subject, so never a clinician's).
  if (db === 'maia_gnap' && doc.type === 'gnap_my_maia') {
    return { userId: doc.userId, id: MY_MAIA_EVENT, subject: null };
  }
  return null;
};

/**
 * Tell the phones after each write of a request, a grant, an invitation,
 * what was said in an encounter, or the patient's own conversation:
 * wraps this client's saveDocument once (index.js and tests).
 */
export const watchWrites = (cloudant) => {
  if (!cloudant || cloudant.__watchingWrites) return cloudant;
  const save = cloudant.saveDocument.bind(cloudant);
  cloudant.saveDocument = async (dbName, doc) => {
    const result = await save(dbName, doc);
    try {
      const c = changeOf(dbName, doc);
      if (c) publishChange(c.userId, c);
    } catch { /* telling the phones is best-effort */ }
    return result;
  };
  Object.defineProperty(cloudant, '__watchingWrites', { value: true });
  return cloudant;
};

/**
 * Hold `res` open as an event stream of this patient's changes, passing on
 * those `pass(change)` allows. Answers 429 when the patient's MAIA already
 * has its most streams open.
 */
export const streamChanges = (req, res, userId, pass = () => true, { heartbeatMs = HEARTBEAT_MS } = {}) => {
  const n = open.get(userId) || 0;
  if (n >= MAX_STREAMS_PER_PATIENT) {
    res.status(429).json({ success: false, error: 'TOO_MANY_STREAMS' });
    return;
  }
  open.set(userId, n + 1);
  res.status(200);
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    // no-transform: compression would hold the events back.
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });
  res.flushHeaders?.();
  const send = (text) => { try { res.write(text); res.flush?.(); } catch { /* closed */ } };
  send('retry: 3000\n\nevent: ready\ndata: {}\n\n');
  const onChange = (change) => {
    if (!pass(change)) return;
    send(`event: changed\ndata: ${JSON.stringify(change.id ? { id: change.id } : {})}\n\n`);
  };
  const key = `u:${userId}`;
  bus.on(key, onChange);
  const beat = setInterval(() => send(': ping\n\n'), heartbeatMs);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    clearInterval(beat);
    bus.off(key, onChange);
    const left = (open.get(userId) || 1) - 1;
    if (left > 0) open.set(userId, left); else open.delete(userId);
  };
  req.on('close', close);
  res.on('close', close);
};

// ── Which guests have their page on screen (Phone_First_Setup.md §6.10) ──
/**
 * A guest's phone asks every 15 seconds while its page is on screen, and
 * stops when it isn't, so not asking for this long means they left. (A
 * closed stream isn't the sign: a proxy may hold one open.)
 */
export const HERE_MS = 45000;
const here = new Map(); // "<userId> <subject>" → the timer that ends it
const guestKey = (userId, subject) => `${userId} ${subject}`;
/** A guest's phone asked. → true when they weren't here before. `gone` runs once, when it stops asking. */
export const guestSeen = (userId, subject, gone = null, hereMs = HERE_MS) => {
  const k = guestKey(userId, subject);
  const fresh = !here.has(k);
  clearTimeout(here.get(k));
  const timer = setTimeout(() => { here.delete(k); gone?.(); }, hereMs);
  timer.unref?.();
  here.set(k, timer);
  return fresh;
};
export const isGuestHere = (userId, subject) => !!subject && here.has(guestKey(userId, subject));

/** For tests: how many streams this patient's MAIA has open. */
export const openStreams = (userId) => open.get(userId) || 0;
