/**
 * Listening to the visit on this device, for as long as the visit wants it (Documentation/Blinded_Notary_Spec.md §4.4; server/gnap/visit.js): one microphone for the whole app, which goes on by itself after a locked screen, a lost connection or a reload, and stops only when someone stops it or the visit ends.
 *
 * It belongs to the app, not to a page: going to another tab of the Workbook
 * doesn't end it (ListeningPill.vue says it is on). It listens in the
 * visit's conversation, whatever page is on screen, and goes along when the
 * visit moves to a fresh page. Nobody is asked to watch a phone: when the
 * browser insists on a tap before the microphone may open again, any tap
 * anywhere on the page will do.
 *
 * Only the patient's devices listen (spec v0.22).
 */
import { reactive } from 'vue';
import { Listener, type EndReason, type HeardStatement } from './listener';
import { spellMaia } from './question';

/** The visit as the patient's phones are told of it (server/gnap/visit.js visitView). */
export interface Visit {
  thread: string; physicianName: string; openedAt: string; returnedAt?: string; listening: 'on' | 'paused' | 'off';
  how?: string; anything?: boolean; here?: boolean; listened?: boolean; declined?: boolean; invitation?: string; device?: string;
}
/** What is listened to; `thread` follows the visit. */
export interface ListenTarget { userId: string; thread: string; who: string; row?: string; invitation?: string }

/** What this device's microphone is doing, for every screen. */
export const hear = reactive({
  userId: '', thread: '', who: '', session: '', since: '', partial: '', starting: false,
  /** Interrupted, and going on by itself; `needsTap` when the browser wants a tap first. */
  paused: false, needsTap: false,
  error: '', takeOver: false
});

const DEVICE_KEY = 'maia_listen_device';
const random = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');
/** This browser's own name for itself, so that it, and not another of the patient's devices, goes on. */
export const DEVICE = (() => {
  try {
    const had = localStorage.getItem(DEVICE_KEY);
    if (had && /^[A-Za-z0-9_-]{8,64}$/.test(had)) return had;
    const made = random();
    localStorage.setItem(DEVICE_KEY, made);
    return made;
  } catch { return random(); }
})();

const SESSION_KEY = 'maia_listen_session';
/** This tab's own last session, also after a reload: MAIA may still think it is listening. */
const lastSession = () => { try { return sessionStorage.getItem(SESSION_KEY) || ''; } catch { return ''; } };
const rememberSession = (s: string) => { try { sessionStorage.setItem(SESSION_KEY, s); } catch { /* private mode */ } };

/** Screens that show the visit, told when something changed here. */
const watchers = new Set<() => void>();
export const onListeningChange = (fn: () => void) => { watchers.add(fn); return () => { watchers.delete(fn); }; };
const tell = () => { for (const fn of [...watchers]) fn(); };

let listener: Listener | null = null;
let target: ListenTarget | null = null;
let retryTimer: ReturnType<typeof setTimeout> | undefined;
let tries = 0;
/** Counts the times listening was stopped: a start still under way when someone stops it doesn't go on. */
let stops = 0;
/** How long to wait before trying again, one after the other; then the last one, as long as the visit wants it. */
const RETRY_MS = [300, 2000, 5000, 10000, 20000];

const post = (t: ListenTarget, op: string, body: Record<string, unknown>, keepalive = false) => fetch(
  `/api/user-groups/encounters/${encodeURIComponent(t.thread)}/${op}?userId=${encodeURIComponent(t.userId)}`,
  { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: t.userId, ...body }), keepalive }
);

/**
 * The microphone, opened from the tap itself: every iPhone browser (WebKit)
 * asks for it, and lets audio start, only within the tap, before anything
 * is awaited. So each button that starts listening opens it first.
 */
export const openMic = () => {
  const mic = new Listener();
  void mic.open().catch(() => undefined);
  return mic;
};
const wantsTap = (e: unknown) => e instanceof DOMException && (e.name === 'NotAllowedError' || e.name === 'SecurityError');
/** What to say when the microphone couldn't be opened; the error's name helps when trying it on a new phone. */
const micRefused = (e: unknown) => {
  const name = e instanceof DOMException ? e.name : '';
  const ua = navigator.userAgent;
  const iphone = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const app = /CriOS/.test(ua) ? 'Chrome' : /FxiOS/.test(ua) ? 'Firefox' : /EdgiOS/.test(ua) ? 'Edge' : 'Safari';
  const tag = name ? ` (${name})` : '';
  if (name === 'NotAllowedError' || name === 'SecurityError') {
    return iphone
      ? `This phone didn’t let MAIA use the microphone. In the iPhone’s Settings → Apps → ${app}, allow the Microphone; then close ${app} completely, open this page again and tap the microphone.${tag}`
      : `MAIA needs the microphone. Allow it for this site in the browser’s settings, then try again.${tag}`;
  }
  if (name === 'NotFoundError') return `This device has no microphone MAIA can use.${tag}`;
  if (name === 'NotReadableError' || name === 'AbortError') return `The microphone is busy: another app may be using it. Close that app, then try again.${tag}`;
  return `${e instanceof Error && e.message ? e.message : 'Listening couldn’t start.'}${tag}`;
};

// ── What was heard, in order, kept until MAIA has it ────────────────────
interface Heard { t: ListenTarget; session: string; items: HeardStatement[] }
const outbox: Heard[] = [];
let sending: Promise<void> | null = null;
/** A connection may be gone for this long before what was heard is given up (MAIA takes late words for two minutes). */
const KEEP_MS = 110 * 1000;
const sendAll = () => {
  sending = sending || (async () => {
    let failingSince = 0;
    while (outbox.length) {
      const { t, session, items } = outbox[0];
      const r = await post(t, 'said', { session, items }).catch(() => null);
      if (!r || r.status >= 500) {
        failingSince = failingSince || Date.now();
        if (Date.now() - failingSince > KEEP_MS) { outbox.shift(); failingSince = 0; continue; }
        await new Promise((res) => { setTimeout(res, 2000); });
        continue;
      }
      failingSince = 0;
      outbox.shift();
      if (r.status === 409 && hear.session === session) void refused(r);
      tell();
    }
  })().finally(() => { sending = null; });
  return sending;
};
/** MAIA no longer takes this phone for the one listening: another took over, or someone said stop, or the visit ended. */
const refused = async (r: Response) => {
  const d = await r.json().catch(() => ({}));
  if (d.wanted && !d.elsewhere) { listener?.lose(); return; }
  halt(d.elsewhere ? 'Another phone is listening now.' : 'Listening stopped.');
};

// ── Starting, stopping, going on ────────────────────────────────────────
/** Listen on this device: the microphone first (opened at the tap), then a session and a token from MAIA, then the stream. → whether it is on. */
export const startListening = async (t: ListenTarget, mic: Listener, { takeOver = false, resume = false, tapped = false } = {}): Promise<boolean> => {
  if (hear.starting || hear.session) { mic.cancel(); return false; }
  hear.starting = true;
  const at = stops;
  hear.takeOver = false;
  if (!resume) { hear.error = ''; clearPause(); }
  const say = (text: string) => { if (!resume) hear.error = text; };
  try {
    // Refused or unavailable: no session is started.
    try { await mic.open(); } catch (e) {
      mic.cancel();
      // Going on: a tap may be all the browser wants; if the tap didn't do it, say what will. Busy (a phone call), it is tried again.
      if (!resume) say(micRefused(e));
      else if (wantsTap(e)) { hear.needsTap = true; if (tapped) hear.error = micRefused(e); }
      return false;
    }
    if (at !== stops) { mic.cancel(); return false; }
    if (resume && !mic.running) { mic.cancel(); hear.needsTap = true; return false; }
    const r = await post(t, 'listen', { device: DEVICE, row: t.row || '', takeOver, ...(lastSession() ? { was: lastSession() } : {}), ...(resume ? { resume: true } : {}), ...(t.invitation ? { invitation: t.invitation } : {}) });
    const d = await r.json().catch(() => ({}));
    if (!r.ok || !d.success) {
      mic.cancel();
      // The visit ended meanwhile, or the break was too long for going on unasked.
      if (resume && (d.error === 'NOT_WANTED' || d.error === 'LISTENING_OFF' || d.error === 'TOO_MANY_TODAY' || r.status === 401 || r.status === 403)) {
        clearPause();
        hear.error = 'Listening stopped. Tap the microphone to listen again.';
        tell();
        return false;
      }
      // Another device, or another tab here, is listening already.
      if (resume && d.error === 'LISTENING_ELSEWHERE') { clearPause(); tell(); return false; }
      if (d.error === 'LISTENING_ELSEWHERE') {
        hear.takeOver = true;
        say(d.by === 'physician' ? 'The physician’s phone is listening.' : 'Your other device is listening.');
      } else {
        say(r.status === 401 ? 'Your sign-in has ended. Sign in again to listen.' : d.error === 'TOO_MANY_TODAY' ? 'This MAIA has listened as much as it may today.'
          : d.error === 'SPEECH_UNAVAILABLE' ? 'The speech service couldn’t be reached. Try again.' : 'Listening couldn’t start. Try again.');
      }
      return false;
    }
    const session = d.session as string;
    rememberSession(session);
    // "Still listening", as the audio goes out: a timer in a hidden window would run late.
    const beatMs = Number(d.beatMs) || 20000;
    let beatAt = Date.now();
    const beat = () => {
      beatAt = Date.now();
      void post(t, 'beat', { session }).then((b) => { if (b.status === 409 && hear.session === session) void refused(b); }).catch(() => null);
    };
    if (at !== stops) { mic.cancel(); void post(t, 'stop', { session, reason: 'stopped' }).catch(() => null).then(tell); return false; }
    target = t;
    Object.assign(hear, { userId: t.userId, thread: t.thread, who: t.who, session, since: new Date().toISOString(), partial: '', error: '' });
    mic.on({
      partial: (text) => { if (hear.session === session) hear.partial = spellMaia(text); },
      statements: (items) => { outbox.push({ t, session, items }); void sendAll(); },
      alive: () => { if (Date.now() - beatAt >= beatMs) beat(); },
      ended: (reason, detail) => { void ended(mic, t, session, reason, detail); }
    });
    listener = mic;
    try { await mic.start(d.url); } catch (e) {
      mic.cancel();
      listener = null;
      Object.assign(hear, { session: '', partial: '' });
      void post(t, 'stop', { session, reason: resume ? 'lost' : 'stopped' }).catch(() => null);
      if (at !== stops) return false;
      if (resume && wantsTap(e)) hear.needsTap = true; else say(micRefused(e));
      return false;
    }
    if (at !== stops) { mic.stop(); return false; }
    clearPause();
    hear.error = '';
    beatAt = Date.now();
    tell();
    return true;
  } catch {
    mic.cancel();
    say('Listening couldn’t start. Try again.');
    return false;
  } finally { hear.starting = false; }
};

const ended = async (mic: Listener, t: ListenTarget, session: string, reason: EndReason, detail?: string) => {
  if (listener === mic) listener = null;
  const lost = reason === 'lost' || reason === 'error' || reason === 'closed';
  if (hear.session === session) Object.assign(hear, { session: '', partial: '' });
  if (lost) { console.warn(`[listening] interrupted (${reason}${detail ? `: ${detail}` : ''}); going on`); markPaused(t); }
  else if (reason === 'quiet') hear.error = 'Listening stopped after ten quiet minutes. Tap the microphone to listen again.';
  // Its last words first; then MAIA knows whether it should go on.
  await Promise.race([sendAll(), new Promise((r) => { setTimeout(r, 1500); })]);
  await post(t, 'stop', { session, reason: lost ? 'lost' : 'stopped' }).catch(() => null);
  if (lost && hear.paused) later();
  tell();
};

const clearPause = () => { clearTimeout(retryTimer); tries = 0; hear.paused = false; hear.needsTap = false; };
/** Interrupted: it goes on as soon as it can, and nobody has to notice. */
const markPaused = (t: ListenTarget) => {
  target = t;
  Object.assign(hear, { userId: t.userId, thread: t.thread, who: t.who, paused: true, needsTap: false });
  tries = 0;
};
const later = () => {
  clearTimeout(retryTimer);
  retryTimer = setTimeout(() => { void goOn(); }, RETRY_MS[Math.min(tries, RETRY_MS.length - 1)]);
  tries++;
};
const goOn = async (mic?: Listener) => {
  if (!hear.paused || hear.session || hear.starting || !target) { mic?.cancel(); return; }
  clearTimeout(retryTimer);
  hear.needsTap = false;
  const on = await startListening(target, mic || openMic(), { resume: true, tapped: !!mic });
  if (!on && hear.paused && !hear.needsTap) later();
};

/** The microphone goes off now, on every screen; what was just said is still written out (a few seconds). */
const quit = () => {
  clearPause();
  Object.assign(hear, { session: '', partial: '' });
  listener?.stop();
};
/** Interrupted, and its person tapped the microphone (or anywhere, when the browser wants a tap): now, not at the next try. */
export const goOnNow = () => { if (hear.paused && !hear.session && !hear.starting) void goOn(openMic()); };
/** Stop: from the Stop button, the microphone, a spoken "stop listening", or signing out (which waits for it). It doesn't go on by itself after that. */
export const stopListening = async () => {
  const t = target;
  const session = hear.session;
  stops++;
  if (!t || !(session || hear.paused)) return;
  quit();
  // MAIA hears at once; the last words may follow.
  await post(t, 'stop', { session, reason: 'stopped' }).catch(() => null);
  tell();
};
/** Stop because of something that happened elsewhere: what to say, if anything. */
export const halt = (text = '') => {
  stops++;
  if (text) hear.error = text;
  quit();
};

/** News of the visit this soon after listening started may be from before it. */
const START_MS = 10000;
let earlyTimer: ReturnType<typeof setTimeout> | undefined;
const OTHER_TAB_MS = 15000;
let otherTimer: ReturnType<typeof setTimeout> | undefined;
let waiting: ListenTarget | null = null;
/**
 * What MAIA says of the visit, each time a screen hears it. Listening
 * follows the visit to a fresh page; stops when someone stopped it or the
 * visit ended; and goes on here when this device was the one listening and
 * was interrupted (a reload, a closed tab, a phone that was put away).
 */
export const followVisit = (userId: string, visit: Visit | null) => {
  if (hear.starting) return;
  if (hear.session && hear.userId === userId) {
    // What was asked before it started may still be on its way: if it says listening is over, ask again once it can't be.
    const early = START_MS - (Date.now() - Date.parse(hear.since));
    if (early > 0) {
      if (!visit || visit.listening === 'off') { clearTimeout(earlyTimer); earlyTimer = setTimeout(tell, early + 50); }
      return;
    }
    if (!visit) { halt(`Listening stopped: the visit${hear.who ? ` with ${hear.who}` : ''} ended.`); return; }
    if (visit.listening === 'off') { halt('Listening stopped.'); return; }
    if (target && visit.device === DEVICE && visit.thread !== target.thread) { target.thread = visit.thread; hear.thread = visit.thread; }
    return;
  }
  if (hear.paused && hear.userId === userId) {
    // Ended, stopped, or on again at another device or tab: there is nothing to go on with here.
    if (!visit || (visit.listening === 'off' && tries > 1) || (visit.device && visit.device !== DEVICE) || (visit.listening === 'on' && !lastSession())) clearPause();
    else if (target && visit.device === DEVICE) { target.thread = visit.thread; hear.thread = visit.thread; }
    return;
  }
  if (hear.session || hear.paused) return;
  waiting = null;
  if (!visit || visit.listening !== 'paused' || visit.device !== DEVICE) { clearTimeout(otherTimer); otherTimer = undefined; return; }
  const t = { userId, thread: visit.thread, who: visit.physicianName };
  // This tab was the one (a reload): at once. Another tab of this browser: only if the one that was listening doesn't come back.
  if (lastSession()) { markPaused(t); later(); return; }
  waiting = t;
  otherTimer = otherTimer || setTimeout(() => {
    otherTimer = undefined;
    if (waiting && !hear.session && !hear.paused && !hear.starting) { markPaused(waiting); later(); }
  }, OTHER_TAB_MS);
};

if (typeof window !== 'undefined') {
  // The browser wants a tap before the microphone may open again: any tap will do, but the one on Stop.
  // (iPhones send no click for a tap beside the buttons, so the end of the touch counts too.)
  const tap = (e: Event) => { if (hear.needsTap && !(e.target as Element | null)?.closest?.('[data-listen-stop]')) goOnNow(); };
  window.addEventListener('touchend', tap, { capture: true, passive: true });
  window.addEventListener('click', tap, true);
  // Back on screen, or back online: at once, not at the next try.
  const back = () => { if (document.visibilityState === 'visible' && hear.paused && !hear.session && !hear.starting) { tries = 0; void goOn(); } };
  document.addEventListener('visibilitychange', back);
  window.addEventListener('online', back);
  window.addEventListener('pageshow', back);
  // The page is going (a reload, another site): MAIA hears at once that listening was interrupted, not stopped.
  window.addEventListener('pagehide', () => { if (hear.session && target) void post(target, 'stop', { session: hear.session, reason: 'lost' }, true).catch(() => null); });
}
