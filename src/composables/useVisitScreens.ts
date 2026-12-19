/**
 * What the pages that show a visit know of each other: how many screens here show the visit itself (with none, ListeningPill.vue says that the microphone is on), and whether a guest signed out in another tab of this browser.
 */
import { ref } from 'vue';

export const visitScreens = ref(0);

const OUT_KEY = 'maia_guest_signed_out';
/** A guest signed out here: an open tab of theirs doesn't sign them in again. */
export const noteGuestSignedOut = () => { try { localStorage.setItem(OUT_KEY, String(Date.now())); } catch { /* private mode */ } };
export const guestSignedOutSince = (at: number) => { try { return Number(localStorage.getItem(OUT_KEY) || 0) > at; } catch { return false; } };
