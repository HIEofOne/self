<template>
  <div class="pw">
    <header class="pw-head">
      <button class="pw-menu" type="button" aria-label="Menu" :aria-expanded="menuOpen" @click="menuOpen = !menuOpen">
        <svg width="22" height="16" viewBox="0 0 22 16" aria-hidden="true"><path d="M1 1h20M1 8h20M1 15h20" stroke="#111" stroke-width="2" stroke-linecap="round" /></svg>
      </button>
      <div v-if="step === 'code'" class="pw-mark">MAIA</div>
    </header>
    <div v-if="menuOpen" class="pw-scrim" @click="menuOpen = false" />
    <nav v-if="menuOpen" class="pw-sheet" aria-label="Menu">
      <button type="button" @click="menuSignIn">Sign in</button>
      <a href="/">About MAIA</a>
      <a href="/ask">Ask Claude about MAIA</a>
      <a href="/MAIA_Request_Map.html">How requests travel</a>
      <a href="https://forum.agropper.xyz" target="_blank" rel="noopener">Community forum</a>
    </nav>

    <main class="pw-body">
      <!-- S1 Welcome -->
      <template v-if="step === 'email'">
        <h1 class="pw-title pw-title-mark">MAIA</h1>
        <p class="pw-text">Your health records, and an AI that answers your doctor for you.</p>
        <form class="pw-form" @submit.prevent="sendCode()">
          <input
            v-model="email"
            class="pw-input"
            type="email"
            inputmode="email"
            autocomplete="email"
            autocapitalize="none"
            spellcheck="false"
            placeholder="Email"
            aria-label="Email"
          />
          <button class="pw-button" type="submit" :disabled="!isEmail(email) || busy">
            {{ busy ? 'Sending…' : 'New account' }}
          </button>
        </form>
        <button class="pw-link" type="button" :disabled="signingIn" @click="signIn">
          {{ signingIn ? 'Signing in…' : (signInUserId ? `Sign in as ${signInUserId}` : 'Sign in') }}
        </button>
      </template>

      <!-- S2 Code, then the passkey -->
      <template v-else>
        <h1 class="pw-title">{{ resuming ? 'Set your passkey' : !ready ? 'Check your email' : ready.kind === 'sign-in' ? 'Welcome back' : 'Set your passkey' }}</h1>
        <p v-if="!ready && !resuming" class="pw-text">
          Type the 6-digit code we sent to <span class="pw-nowrap">{{ maskEmail(email) }}</span>.
          <span v-if="devCode" class="pw-dev">(local test: {{ devCode }})</span>
        </p>
        <input
          v-if="!ready && !resuming"
          :value="code"
          class="pw-input pw-code"
          type="text"
          inputmode="numeric"
          autocomplete="one-time-code"
          maxlength="6"
          placeholder="6-digit code"
          aria-label="6-digit code"
          :disabled="checking"
          @input="onCodeInput(($event.target as HTMLInputElement).value)"
        />
        <template v-if="ready?.kind === 'sign-in'">
          <p class="pw-text">
            This email already has a MAIA, <strong>{{ ready.userId }}</strong>. Sign in with its passkey, or make a new MAIA.
          </p>
          <p v-if="otherMaias.length" class="pw-text pw-also">
            It also has
            <template v-for="(id, i) in otherMaias" :key="id">{{ i ? ', ' : '' }}<button class="pw-inline" type="button" :disabled="busy || checking" @click="switchTo(id)">{{ id }}</button></template>.
          </p>
        </template>
        <p v-else-if="ready" class="pw-text">
          Your email is verified. Now make the passkey that opens your {{ beside ? 'new ' : '' }}MAIA.{{ beside ? ' ' + beside + ' keeps this email too.' : '' }}
        </p>
        <button class="pw-button" type="button" :disabled="!ready || busy || checking" @click="finish">
          {{ busy ? 'One moment…' : (ready?.kind === 'sign-in' ? 'Sign in' : 'Set passkey') }}
        </button>
        <div v-if="ready?.kind === 'sign-in'" class="pw-links">
          <button class="pw-link" type="button" :disabled="busy || checking" @click="makeNew">Make a new MAIA</button>
          <span aria-hidden="true">·</span>
          <button class="pw-link" type="button" :disabled="busy" @click="changeEmail">Change email</button>
        </div>
        <div v-if="!ready && !resuming" class="pw-links">
          <button class="pw-link" type="button" :disabled="busy || checking" @click="sendCode(true)">Send it again</button>
          <span aria-hidden="true">·</span>
          <button class="pw-link" type="button" :disabled="busy" @click="changeEmail">Change email</button>
        </div>
      </template>

      <p v-if="checking" class="pw-note">Checking…</p>
      <p v-if="error" class="pw-error" role="alert">{{ error }}</p>
      <p v-else-if="note" class="pw-note">{{ note }}</p>
    </main>
  </div>
</template>

<script setup lang="ts">
/**
 * The start of every new MAIA, on a phone or a computer (Documentation/Phone_First_Setup.md, phase A and §6.12): S1 takes an email for a new MAIA, S2 takes the code and makes the passkey (or signs in to the MAIA that email already has), and the passkey's own secret carries the folder key made here; a setup left before its passkey resumes at the passkey. ☰ holds everything else.
 */
import { onBeforeUnmount, onMounted, ref } from 'vue';
import {
  startAuthentication,
  startRegistration,
  type PublicKeyCredentialCreationOptionsJSON,
  type PublicKeyCredentialRequestOptionsJSON
} from '@simplewebauthn/browser';
import { cleanCode, forgetUserId, isEmail, maskEmail, readEmailNext, rememberUserId, rememberedUserId } from '../../utils/phoneSetup';
import { hasPrfSecret, rememberPrfSecret, syncFolderKeyWithPasskey, takePrfSecret, withPrf, withPrfAtCreation } from '../../utils/passkeyFolderKey';
import { ensureBrowserFolderKey } from '../../utils/folderKey';

// resumeUserId: this browser's setup (its signed cookie) made a MAIA that has no passkey yet:
// open at "Set your passkey" for it (the cookie restores its session).
const props = defineProps<{ resumeUserId?: string | null }>();
const emit = defineEmits<{ authenticated: [user: Record<string, unknown>] }>();

const step = ref<'email' | 'code'>('email');
const email = ref('');
const code = ref('');
const token = ref<string | null>(null);
const devCode = ref('');
const busy = ref(false);
const checking = ref(false);
const error = ref('');
const note = ref('');
const menuOpen = ref(false);

type Ready =
  | { kind: 'register'; userId: string; options: PublicKeyCredentialCreationOptionsJSON }
  | { kind: 'sign-in'; userId: string; options: PublicKeyCredentialRequestOptionsJSON; at: number };
const ready = ref<Ready | null>(null);
/** The email's other MAIAs with a passkey, beside the one Welcome back names. */
const otherMaias = ref<string[]>([]);
/** "Make a new MAIA" was tapped beside this MAIA, which keeps the email too. */
const beside = ref('');

const OPTIONS_TTL_MS = 4 * 60 * 1000;
/** Options for any passkey older than this are fetched again before anyone taps (refreshIfOld). */
const FRESH_MS = 3 * 60 * 1000;

const post = async (url: string, body: unknown) => {
  const r = await fetch(url, {
    method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {})
  });
  const d = await r.json().catch(() => ({}));
  return { r, d };
};

// ── S1 → S2: the code ────────────────────────────────────────────────
const sendCode = async (again = false) => {
  error.value = '';
  note.value = '';
  if (!isEmail(email.value)) { error.value = 'Check the email address.'; return; }
  busy.value = true;
  try {
    const { r, d } = await post('/api/email/send-code', { email: email.value.trim(), token: token.value || undefined });
    if (!r.ok || !d.success) {
      error.value = d.error === 'RATE_LIMITED' ? 'Wait half a minute, then send it again.'
        : d.error === 'INVALID_EMAIL' ? 'Check the email address.'
          : 'The code couldn’t be sent. Try again.';
      return;
    }
    token.value = d.token;
    devCode.value = d.devCode || '';
    step.value = 'code';
    code.value = '';
    ready.value = null;
    if (again) note.value = 'We sent a new code.';
    if (d.autoVerified) await afterCode();
  } catch {
    error.value = 'MAIA couldn’t be reached. Check your connection and try again.';
  } finally {
    busy.value = false;
  }
};

const changeEmail = () => {
  step.value = 'email';
  token.value = null;
  devCode.value = '';
  code.value = '';
  ready.value = null;
  otherMaias.value = [];
  beside.value = '';
  error.value = '';
  note.value = '';
};

const onCodeInput = (v: string) => {
  code.value = cleanCode(v);
  if (code.value.length === 6 && !checking.value) void checkCode();
};

const checkCode = async () => {
  error.value = '';
  note.value = '';
  checking.value = true;
  try {
    const { r, d } = await post('/api/email/verify-code', { token: token.value, code: code.value });
    if (!r.ok || !d.success) {
      code.value = '';
      error.value = d.error === 'BAD_CODE' ? 'That code isn’t right. Check the email and try again.'
        : d.error === 'TOO_MANY_ATTEMPTS' ? 'Too many tries. Tap Send it again for a new code.'
          : 'That code has expired. Tap Send it again.';
      return;
    }
    await afterCode();
  } catch {
    error.value = 'MAIA couldn’t be reached. Check your connection and try again.';
  } finally {
    checking.value = false;
  }
};

// The code is right: what this email opens, and the passkey prompt's options,
// fetched now so the button calls the passkey inside the tap (Safari).
// `fresh`: the person tapped Make a new MAIA beside the one this email has.
const afterCode = async (fresh = false) => {
  checking.value = true;
  try {
    const { d } = await post('/api/phone-setup/email', { token: token.value, ...(fresh ? { fresh: true } : {}) });
    const next = readEmailNext(d);
    if (!next) { error.value = fresh ? 'Something went wrong. Try again.' : 'Something went wrong. Tap Send it again.'; return; }
    if (next.next === 'sign-in') {
      otherMaias.value = next.others;
      await prepareSignIn(next.userId);
      return;
    }
    let userId: string;
    let displayName: string;
    if (next.next === 'passkey') {
      userId = next.userId;
      displayName = next.displayName;
    } else {
      const { r, d: s } = await post('/api/temporary/start', { email: email.value.trim(), emailVerifyToken: token.value, forceNew: true });
      if (!r.ok || !s.authenticated || !s.user?.userId) {
        error.value = s.message || 'Your MAIA couldn’t be made. Try again.';
        return;
      }
      userId = s.user.userId;
      displayName = s.user.displayName || userId;
    }
    const { r, d: o } = await post('/api/passkey/register', { userId, displayName });
    if (!r.ok || !o?.challenge) { error.value = o.error || 'The passkey couldn’t be started. Try again.'; return; }
    o.hints = ['client-device'];
    ready.value = { kind: 'register', userId, options: o };
  } catch {
    error.value = 'MAIA couldn’t be reached. Check your connection and try again.';
  } finally {
    checking.value = false;
  }
};

// Welcome back's other choices: a new MAIA with this email (the one named
// keeps it too), or another of its MAIAs, whose passkey Sign in then asks for.
const makeNew = async () => {
  const p = ready.value;
  if (p?.kind !== 'sign-in') return;
  error.value = '';
  note.value = '';
  beside.value = p.userId;
  await afterCode(true);
  if (ready.value?.kind !== 'register') beside.value = '';
};
const switchTo = async (userId: string) => {
  const p = ready.value;
  if (p?.kind !== 'sign-in' || busy.value) return;
  error.value = '';
  checking.value = true;
  try {
    if (await prepareSignIn(userId)) otherMaias.value = [p.userId, ...otherMaias.value.filter((id) => id !== userId)];
  } catch {
    error.value = 'MAIA couldn’t be reached. Check your connection and try again.';
  } finally {
    checking.value = false;
  }
};

const prepareSignIn = async (userId: string): Promise<boolean> => {
  const { r, d } = await post('/api/passkey/authenticate', { userId });
  if (!r.ok || !d?.challenge) { error.value = 'This MAIA’s passkey couldn’t be found. Try again.'; return false; }
  ready.value = { kind: 'sign-in', userId, options: d, at: Date.now() };
  return true;
};

// ── S2's button: make the passkey, or sign in ───────────────────────
const finish = async () => {
  const p = ready.value;
  if (!p) return;
  error.value = '';
  note.value = '';
  busy.value = true;
  try {
    if (p.kind === 'sign-in') {
      if (Date.now() - p.at > OPTIONS_TTL_MS && !(await prepareSignIn(p.userId))) return;
      const opts = (ready.value as Extract<Ready, { kind: 'sign-in' }>).options;
      const assertion = await startAuthentication({ optionsJSON: withPrf(opts) });
      const secret = takePrfSecret(assertion as unknown as { clientExtensionResults?: Record<string, unknown> });
      const { r, d } = await post('/api/passkey/authenticate-verify', { userId: p.userId, response: assertion });
      if (!r.ok || !d.success) throw new Error(d.error || 'Sign-in failed. Try again.');
      rememberPrfSecret(p.userId, assertion.id, secret);
      await done(d.user);
      return;
    }
    const created = await startRegistration({ optionsJSON: withPrfAtCreation(p.options) });
    const secret = takePrfSecret(created as unknown as { clientExtensionResults?: Record<string, unknown> });
    const { r, d } = await post('/api/passkey/register-verify', { userId: p.userId, response: created });
    if (!r.ok || !d.success) throw new Error(d.error || 'The passkey couldn’t be saved. Try again.');
    rememberPrfSecret(p.userId, created.id, secret);
    // The folder key (§6.2): made here, and carried by the passkey when it
    // gave its secret (done stores the copy); otherwise the next sign-in does.
    await ensureBrowserFolderKey(p.userId).catch(() => null);
    await done(d.user);
  } catch (e: unknown) {
    const err = e as { name?: string; message?: string };
    error.value = err?.name === 'NotAllowedError'
      ? (p.kind === 'sign-in' ? 'The passkey prompt was closed. Tap Sign in to try again.' : 'The passkey wasn’t made. Tap Set passkey to try again.')
      : err?.name === 'InvalidStateError' ? 'This device already has a passkey for this MAIA. Tap Change email, then Sign in.'
        : (err?.message || 'Something went wrong. Try again.');
  } finally {
    busy.value = false;
  }
};

// Signed in: remember the MAIA ID, and let this sign-in's passkey secret
// store the folder key's copy or open it into this browser.
const done = async (user: Record<string, unknown> | undefined) => {
  if (user?.userId) {
    const uid = String(user.userId);
    rememberUserId(uid);
    if (hasPrfSecret(uid)) await syncFolderKeyWithPasskey(uid).catch(() => null);
  }
  emit('authenticated', user || {});
};

// ── S1's Sign in: the passkey sheet ──────────────────────────────────
// A device that signed in before names its MAIA's passkey, so every
// password manager answers (Google Password Manager on an iPhone does only
// then); a new device asks for any passkey for this site.
const signInUserId = ref<string | null>(rememberedUserId());
const signingIn = ref(false);
let signInOptions: { userId: string | null; options: PublicKeyCredentialRequestOptionsJSON; token: string | null; at: number } | null = null;

let preparing: Promise<void> | null = null;
const prepareSignInSheet = () => (preparing ||= fetchSignInSheet().finally(() => { preparing = null; }));
const fetchSignInSheet = async () => {
  try {
    const remembered = signInUserId.value;
    if (remembered) {
      const { r, d } = await post('/api/passkey/authenticate', { userId: remembered });
      if (r.ok && d?.challenge) { signInOptions = { userId: remembered, options: d, token: null, at: Date.now() }; return; }
      if (r.status === 404) { forgetUserId(); signInUserId.value = null; }
    }
    const r = await fetch('/api/passkey/discover', { method: 'POST', credentials: 'include' });
    if (r.ok) signInOptions = { userId: null, options: await r.json(), token: r.headers.get('X-Maia-Discover-Token'), at: Date.now() };
  } catch { /* fetched again on the tap */ }
};
// The tap must not wait on the network: Safari opens the passkey sheet only
// straight from a tap. A named MAIA's options stay good (the server keeps its
// challenge until a sign-in uses it), so the tap uses them however old. Options
// for any passkey last 5 minutes on the server, so they are fetched again in
// the background, every minute the page is shown and when the phone comes back
// to it, once they are 3 minutes old; not while the email's own sign-in is
// under way.
const isStale = (o: typeof signInOptions, ms: number) => !o || (!o.userId && Date.now() - o.at > ms);
const refreshIfOld = () => {
  if (document.visibilityState !== 'visible' || signingIn.value || busy.value || ready.value || step.value !== 'email') return;
  if (isStale(signInOptions, FRESH_MS)) void prepareSignInSheet();
};
// A setup left before its passkey: its cookie reopens the MAIA (POST /api/temporary/start
// without forceNew), then the passkey prompt's options are fetched for S2's button.
const resuming = ref(false);
const resume = async (userId: string) => {
  step.value = 'code';
  resuming.value = true;
  checking.value = true;
  try {
    const { r, d: s } = await post('/api/temporary/start', {});
    if (!r.ok || !s.authenticated || s.user?.userId !== userId) { changeEmail(); return; }
    const { r: r2, d: o } = await post('/api/passkey/register', { userId, displayName: s.user.displayName || userId });
    if (!r2.ok || !o?.challenge) { changeEmail(); error.value = 'The passkey couldn’t be started. Type your email to try again.'; return; }
    o.hints = ['client-device'];
    ready.value = { kind: 'register', userId, options: o };
  } catch {
    changeEmail();
    error.value = 'MAIA couldn’t be reached. Check your connection and try again.';
  } finally {
    checking.value = false;
    resuming.value = false;
  }
};

let freshTimer: ReturnType<typeof setInterval> | undefined;
onMounted(() => {
  if (props.resumeUserId) void resume(props.resumeUserId);
  void prepareSignInSheet();
  freshTimer = setInterval(refreshIfOld, 60_000);
  document.addEventListener('visibilitychange', refreshIfOld);
});
onBeforeUnmount(() => { clearInterval(freshTimer); document.removeEventListener('visibilitychange', refreshIfOld); });

// From ☰: the passkey sheet opens inside this tap, as Safari requires.
const menuSignIn = () => { menuOpen.value = false; void signIn(); };

const signIn = async () => {
  error.value = '';
  note.value = '';
  signingIn.value = true;
  try {
    // A refresh already on its way: the server keeps only its challenge.
    if (preparing) await preparing;
    if (isStale(signInOptions, OPTIONS_TTL_MS)) await prepareSignInSheet();
    const p = signInOptions;
    signInOptions = null;
    if (!p) throw new Error('MAIA couldn’t be reached. Check your connection and try again.');
    const assertion = await startAuthentication({ optionsJSON: withPrf(p.options) });
    const secret = takePrfSecret(assertion as unknown as { clientExtensionResults?: Record<string, unknown> });
    const { r, d } = p.userId
      ? await post('/api/passkey/authenticate-verify', { userId: p.userId, response: assertion })
      : await post('/api/passkey/discover-verify', { response: assertion, token: p.token });
    if (!r.ok || !d.success) throw new Error(d.error || 'Sign-in failed. Try again.');
    rememberPrfSecret(d.user.userId, assertion.id, secret);
    await done(d.user);
  } catch (e: unknown) {
    const err = e as { name?: string; message?: string };
    if (err?.name === 'NotAllowedError') {
      // Perhaps not this device's MAIA after all: the next tap asks for any passkey.
      if (signInUserId.value) { signInUserId.value = null; }
      error.value = 'No passkey was chosen. To find your MAIA, type your email above and tap New account.';
    } else {
      error.value = err?.message || 'Sign-in failed. Try again.';
    }
    void prepareSignInSheet();
  } finally {
    signingIn.value = false;
  }
};

</script>

<style src="./phone-screens.css"></style>

<style scoped>
.pw-also { font-size: 15px; color: #555; }
.pw-inline { border: 0; background: none; padding: 0; font: inherit; font-weight: 600; color: #111; text-decoration: underline; cursor: pointer; }
.pw-inline:disabled { color: #888; cursor: default; }
.pw-menu { margin-left: -10px; width: 44px; height: 44px; border: 0; background: none; display: flex; align-items: center; justify-content: center; cursor: pointer; }
.pw-scrim { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.25); z-index: 10; }
.pw-sheet {
  position: fixed;
  top: max(56px, calc(env(safe-area-inset-top) + 48px));
  left: 12px;
  right: 12px;
  max-width: 416px;
  z-index: 11;
  background: #fff;
  border-radius: 14px;
  box-shadow: 0 8px 30px rgba(0, 0, 0, 0.18);
  display: flex;
  flex-direction: column;
  padding: 6px 0;
}
.pw-sheet a, .pw-sheet button {
  display: block;
  text-align: left;
  padding: 14px 20px;
  font-size: 17px;
  color: #111;
  text-decoration: none;
  border: 0;
  background: none;
  cursor: pointer;
}
.pw-sheet a + a, .pw-sheet a + button, .pw-sheet button + a, .pw-sheet button + button { border-top: 1px solid #eee; }
.pw-title-mark { font-size: 40px; letter-spacing: 0.04em; }
.pw-form { display: flex; flex-direction: column; gap: 14px; margin-top: 8px; }
.pw-input {
  width: 100%;
  height: 52px;
  border: 1px solid #c8c8c8;
  border-radius: 12px;
  padding: 0 14px;
  font-size: 18px;
  background: #fff;
  color: #111;
  -webkit-appearance: none;
}
.pw-input:focus { outline: 2px solid #111; outline-offset: 0; border-color: #111; }
.pw-code { letter-spacing: 0.3em; font-variant-numeric: tabular-nums; }
.pw-dev { color: #888; font-size: 14px; }
</style>
