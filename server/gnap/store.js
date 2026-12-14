/**
 * The maia_gnap database (group_requests.md §10.7). Every lookup is by
 * document id, so no query indexes are needed:
 *   as_<asId>        → the patient behind a personal AS address
 *   gr_<handle>      → a grant (the continue URI's handle)
 *   ix_<handle>      → an interaction page → its grant
 *   rs_<handle>      → a resource-server location → its grant
 *   tok_<sha256>     → an access token, by the hash of its value (I-28)
 *   tm_<handle>      → a token-management URI → its token
 * Token values are never stored, only their SHA-256.
 */
export const GNAP_DB = 'maia_gnap';

export const getDoc = async (cloudant, id) => {
  try { return await cloudant.getDocument(GNAP_DB, id); } catch { return null; }
};

/** Save with a conflict retry: `mutate(doc)` is re-applied to a fresh copy. */
export async function updateDoc(cloudant, id, mutate) {
  for (let attempt = 0; attempt < 3; attempt++) {
    const doc = await getDoc(cloudant, id);
    if (!doc) return null;
    const keep = mutate(doc);
    if (keep === false) return doc;
    try {
      await cloudant.saveDocument(GNAP_DB, doc);
      return doc;
    } catch (e) {
      if (e?.statusCode === 409 && attempt < 2) continue;
      throw e;
    }
  }
  return null;
}

/**
 * The patient decided an "ask" in their requests list. Accept → the next
 * continue gets a token; decline → request_denied; block → silence, like a
 * deny-silent card (I-29). Nothing is emailed with an artifact (I-31).
 * → { grant, changed } — changed is false when the grant was not pending.
 */
export async function recordPatientDecision(cloudant, grantHandle, decision, { only = null } = {}) {
  let changed = false;
  const grant = await updateDoc(cloudant, `gr_${grantHandle}`, (g) => {
    changed = false;
    if (g.state !== 'pending') return false;
    changed = true;
    const at = new Date().toISOString();
    // "Share only …": the grant is narrowed before anything is issued, so
    // the token, the records and an answer all cover just that part.
    if (decision === 'accept' && Array.isArray(only) && Array.isArray(g.access?.datatypes)) {
      g.askedDatatypes = [...g.access.datatypes];
      g.access.datatypes = g.access.datatypes.filter((d) => only.includes(d));
      if (Array.isArray(g.policyRequest?.scopes)) g.policyRequest.scopes = [...g.access.datatypes];
    }
    // An answer is ready: the requester may collect it at once, whatever
    // wait they were given (an hour, after many polls).
    if (decision === 'accept') {
      g.state = 'approved';
      g.nextPollAt = 0;
      g.decision = { outcome: 'allow', by: 'patient', policyId: null, at };
    } else if (decision === 'decline') {
      g.state = 'denied';
      g.nextPollAt = 0;
      g.decision = { outcome: 'deny-respond', by: 'patient', policyId: null, at };
    } else {
      g.silent = true;
      g.decision = { outcome: 'deny-silent', by: 'patient', policyId: null, at };
    }
    return true;
  });
  return { grant, changed };
}

/** How many replies one request can carry, and how long each can be. */
export const MAX_REPLIES = 10;
export const MAX_REPLY = 1000;

/**
 * Can the patient still send something on this request? null when they
 * can, else why not:
 *   NOT_OPEN  not waiting and not shared (declined, ignored, withdrawn, stopped)
 *   TOO_LATE  shared and collected, but the requester's hour to read has passed
 *             (not for someone the patient invited: they read with their own
 *             sign-in, so it stays open while the invitation stands)
 *   TOO_MANY  the request already carries MAX_REPLIES
 */
export async function entryClosed(cloudant, grant, now = Date.now()) {
  if (!grant) return 'NOT_OPEN';
  const waiting = grant.state === 'pending' && !grant.silent;
  if (!waiting && grant.state !== 'approved' && grant.state !== 'finalized') return 'NOT_OPEN';
  if ((grant.replies || []).length >= MAX_REPLIES) return 'TOO_MANY';
  if (grant.invited?.invitationId) {
    // Someone the patient invited reads with their own sign-in, not a token: open while the invitation stands.
    const inv = await getDoc(cloudant, grant.invited.invitationId);
    return inv && inv.type === 'gnap_invitation' && inv.redeemedAt && !inv.withdrawnAt ? null : 'NOT_OPEN';
  }
  if (grant.state === 'finalized') {
    // Collected already: readable only while a token the grant issued is still good.
    for (const id of grant.tokenIds || []) {
      const t = await getDoc(cloudant, id);
      if (t && !t.revoked && Date.parse(t.expiresAt) > now) return null;
    }
    return 'TOO_LATE';
  }
  return null;
}

/**
 * The patient sends something on a request (spec Step 7): their own words
 * (`{ text }`), or a question they asked their MAIA twin with the answer
 * they chose to share (`{ kind: 'twin', question, answer, form }`, the
 * answer already in the form this requester may read). `thread` puts it in
 * another conversation than the request's own.
 *
 * On a waiting request it is the answer: the grant is approved for what the
 * patient sent alone (`replyOnly`), and nothing else from the records is
 * released. On a request already shared, it is added to what the requester
 * reads. → { ok: true, grant, decided } or { ok: false, error } (entryClosed).
 */
/** A part of a records read (records.js readDatatype), as it is kept on an entry. */
const keptPart = (p) => ({
  datatype: String(p?.datatype || ''), label: String(p?.label || ''), form: p?.form === 'identified' ? 'identified' : 'pseudonymized',
  count: Number.isFinite(p?.count) ? p.count : 0, text: String(p?.text || ''), ...(Number.isFinite(p?.undated) ? { undated: p.undated } : {})
});

export async function addPatientEntry(cloudant, grantHandle, entry, { now = Date.now() } = {}) {
  const at = new Date(now).toISOString();
  const closed = await entryClosed(cloudant, await getDoc(cloudant, `gr_${grantHandle}`), now);
  if (closed) return { ok: false, error: closed };
  // A twin's answer is written by a model (`answer`), or is the records themselves (`records`, spec §3.2.4).
  const saved = entry.kind === 'twin'
    ? {
      at, kind: 'twin', question: String(entry.question || ''),
      ...(Array.isArray(entry.records) ? { records: entry.records.map(keptPart) } : { answer: String(entry.answer || '') }),
      form: entry.form === 'identified' ? 'identified' : 'pseudonymized'
    }
    : { at, text: String(entry.text || '') };
  if (entry.thread) saved.thread = entry.thread;
  let out = { ok: false, error: 'NOT_OPEN' };
  const grant = await updateDoc(cloudant, `gr_${grantHandle}`, (g) => {
    const waiting = g.state === 'pending' && !g.silent;
    if (!waiting && g.state !== 'approved' && g.state !== 'finalized') { out = { ok: false, error: 'NOT_OPEN' }; return false; }
    if ((g.replies || []).length >= MAX_REPLIES) { out = { ok: false, error: 'TOO_MANY' }; return false; }
    g.replies = [...(g.replies || []), saved];
    if (waiting) {
      g.state = 'approved';
      g.nextPollAt = 0;
      g.replyOnly = true;
      g.decision = { outcome: 'allow', by: 'patient', policyId: null, at, ownWords: true };
    }
    out = { ok: true, decided: waiting };
    return true;
  });
  return grant && out.ok ? { ...out, grant, entry: saved } : { ok: false, error: out.error || 'NOT_OPEN' };
}

/** The patient's own words on a request (addPatientEntry). */
export const addPatientReply = (cloudant, grantHandle, text, { now = Date.now(), thread = null } = {}) =>
  addPatientEntry(cloudant, grantHandle, { text, ...(thread ? { thread } : {}) }, { now });

/**
 * The patient stops a share: every token the grant issued is revoked, and a
 * grant not yet collected can no longer be (§8.4 "Stop sharing").
 */
export async function stopSharing(cloudant, grantHandle, at = new Date().toISOString()) {
  const grant = await updateDoc(cloudant, `gr_${grantHandle}`, (g) => {
    g.state = 'canceled';
    g.continueTokenHash = null;
    g.stoppedAt = at;
    return true;
  });
  for (const tokenId of grant?.tokenIds || []) {
    await updateDoc(cloudant, tokenId, (t) => { t.revoked = true; t.revokedAt = at; return true; });
  }
  return grant;
}
