/**
 * The patient deletes one of their conversations (Phone_First_Setup.md §6.10): its requests, what was written and asked in it, and what was said, from both phones.
 *
 * A conversation is the requests that share a thread (or one request with
 * none), the patient's words and twin answers filed under it, and the
 * encounter of that thread. Deleting it stops what its requests still share
 * (their grants' tokens are revoked), removes the request rows the phones
 * are drawn from, takes the patient's entries filed under it off other
 * requests (and off what those requesters read), and deletes what was said.
 * It isn't deleted while a request in it waits for the patient to decide:
 * they answer or decline that first. The patient's folder log keeps its
 * record of what was asked and shared, as when the server prunes old rows.
 * A Just me page also takes what the patient asked their twin on it
 * (gnap/my-maia.js).
 */
import { stopSharing, updateDoc } from './store.js';
import { deleteEncounter } from './encounters.js';
import { endVisit } from './visit.js';
import { publishChange } from './events.js';
import { changeMyMaia, loadMyMaia, removePage } from './my-maia.js';
// questions.js imports conversationOf from here: each uses the other only when called.
import { removeGuestQuestions } from './questions.js';

const AS_REQUESTS_DB = 'maia_as_requests';
const ROW_PREFIX = 'asreq_gnap_';

/** A conversation's id, as the phones group requests (MobilePreview `convOf`). */
export const conversationOf = (r) => r.thread || (String(r._id).startsWith(ROW_PREFIX) ? String(r._id).slice(ROW_PREFIX.length) : r._id);
/** What a conversation id may look like: a thread, a grant handle or a request id. */
export const isConversationId = (id) => typeof id === 'string' && /^[A-Za-z0-9_.:-]{1,160}$/.test(id);
/** A request still waiting for the patient's decision (a message is answered by writing back, so it doesn't hold a delete). */
const waitsForPatient = (r) => r.status === 'pending' && r.resource !== 'notification-only';

/**
 * → { ok: true, rows, entries, said } or { ok: false, error: 'WAITING' | 'NOT_FOUND' }.
 */
export async function deleteConversation(cloudant, userId, convId, { at = new Date().toISOString() } = {}) {
  const all = ((await cloudant.getAllDocuments(AS_REQUESTS_DB).catch(() => [])) || [])
    .filter((r) => r?.type === 'as_request' && r.userId === userId);
  const inIt = all.filter((r) => conversationOf(r) === convId);
  if (inIt.some(waitsForPatient)) return { ok: false, error: 'WAITING' };
  const filed = (e) => e && e.thread === convId;
  const carrying = all.filter((r) => conversationOf(r) !== convId && [...(r.replies || []), ...(r.twinAsks || [])].some(filed));
  // The visit going on in it is over.
  await endVisit(cloudant, userId, { thread: convId, by: 'patient' }, Date.parse(at)).catch(() => null);
  const said = await deleteEncounter(cloudant, userId, convId).catch(() => null);
  const asked = (await loadMyMaia(cloudant, userId).catch(() => null))?.entries?.some((e) => e.thread === convId)
    ? (await changeMyMaia(cloudant, userId, (d) => removePage(d, convId)).catch(() => ({ out: 0 }))).out || 0 : 0;
  if (!inIt.length && !carrying.length && !said && !asked) return { ok: false, error: 'NOT_FOUND' };

  // Its requests: what they still share stops, then they go.
  for (const r of inIt) {
    if (r.gnapGrant && (r.status === 'accepted' || r.status === 'pending')) await stopSharing(cloudant, r.gnapGrant, at).catch(() => null);
    await cloudant.deleteDocument(AS_REQUESTS_DB, r._id);
    publishChange(userId, { id: r._id, subject: r.invitee || null });
  }
  // The patient's words and twin answers filed under it from other requests, and what those requesters read of them.
  let entries = 0;
  for (const r of carrying) {
    const latest = (await cloudant.getDocument(AS_REQUESTS_DB, r._id).catch(() => null)) || r;
    const before = (latest.replies || []).length + (latest.twinAsks || []).length;
    latest.replies = (latest.replies || []).filter((e) => !filed(e));
    latest.twinAsks = (latest.twinAsks || []).filter((e) => !filed(e));
    entries += before - latest.replies.length - latest.twinAsks.length;
    await cloudant.saveDocument(AS_REQUESTS_DB, latest);
    if (latest.gnapGrant) {
      await updateDoc(cloudant, `gr_${latest.gnapGrant}`, (g) => {
        const kept = (g.replies || []).filter((e) => !filed(e));
        if (kept.length === (g.replies || []).length) return false;
        g.replies = kept;
        return true;
      }).catch(() => null);
    }
  }
  if (said) publishChange(userId, { id: `encounter:${convId}`, subject: said.subject || null });
  // The three questions a guest was given about it go with it, from their record too (§6.11).
  await removeGuestQuestions(cloudant, userId, convId).catch(() => 0);
  return { ok: true, rows: inIt.length, entries: entries + asked, said: !!said };
}
