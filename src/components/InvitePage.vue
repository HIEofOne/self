<template>
  <div class="iv">
    <div class="iv__card">
      <div class="iv__brand">MAIA</div>

      <div v-if="stage === 'loading'" class="iv__center"><q-spinner size="28px" color="primary" /></div>

      <template v-else-if="stage === 'closed'">
        <h1 class="iv__title">This invitation can't be used</h1>
        <p class="iv__text">{{ closedWords }}</p>
        <p class="iv__muted">If you expected to use it, ask the patient for a new one.</p>
        <q-btn v-if="me.signedIn" flat no-caps color="primary" label="Go to your patients" href="/c" />
      </template>

      <template v-else-if="stage === 'mine'">
        <h1 class="iv__title">You already accepted this invitation</h1>
        <p class="iv__text">You can ask {{ patientName }}'s MAIA from your patients page.</p>
        <q-btn unelevated no-caps color="primary" :label="`Open ${patientName}'s MAIA`" :loading="busy" @click="openPatient" />
      </template>

      <template v-else-if="stage === 'open'">
        <h1 class="iv__title">A patient invited you to their MAIA</h1>
        <p class="iv__text">
          MAIA is the patient's digital twin: you can ask it about their health record, and write to the patient, from your phone.
          The patient sees your name, and what you ask.
        </p>
        <p class="iv__muted">
          You use a passkey on this site, saved on your phone or computer. One passkey serves every patient who invites you here.
          The link works once: whoever continues with it first holds it.
        </p>
        <div class="iv__actions">
          <q-btn unelevated no-caps color="primary" label="Continue with passkey" @click="stage = me.signedIn ? 'confirm' : 'who'" />
          <q-btn outline no-caps color="primary" label="Not yet" @click="stage = 'later'" />
        </div>
      </template>

      <template v-else-if="stage === 'later'">
        <h1 class="iv__title">The link is still unused</h1>
        <p class="iv__text">Nothing has changed. You can open it again later, on this device or another, or forward it to the person who should use it.</p>
        <div class="iv__link">{{ link }}</div>
        <div class="iv__actions">
          <q-btn unelevated no-caps color="primary" icon="content_copy" :label="copied ? 'Copied' : 'Copy link'" @click="copy" />
          <q-btn v-if="canShare" outline no-caps color="primary" icon="ios_share" label="Share" @click="share" />
        </div>
        <q-btn flat no-caps color="primary" label="Back" class="q-mt-sm" @click="stage = 'open'" />
      </template>

      <template v-else-if="stage === 'confirm'">
        <h1 class="iv__title">Accept as {{ me.name }}?</h1>
        <p class="iv__text">You're signed in on this site as {{ me.name }}. The patient will see that name.</p>
        <div class="iv__actions">
          <q-btn unelevated no-caps color="primary" :label="`Accept as ${me.name}`" :loading="busy" @click="redeem" />
          <q-btn flat no-caps color="primary" label="Not me" :disable="busy" @click="signOut" />
        </div>
      </template>

      <template v-else-if="stage === 'who'">
        <h1 class="iv__title">Your passkey</h1>
        <p class="iv__text">New here? Give your name as the patient should see it, then create a passkey.</p>
        <q-input v-model="name" outlined dense label="Your name, e.g. Dr. Lee Park" maxlength="60" :disable="busy" @keydown.enter="register" />
        <div class="iv__actions">
          <q-btn unelevated no-caps color="primary" label="Create a passkey" :disable="!name.trim()" :loading="busy && how === 'register'" @click="register" />
        </div>
        <div class="iv__or">or</div>
        <q-btn outline no-caps color="primary" label="I have a MAIA clinician passkey on this site" :loading="busy && how === 'login'" :disable="busy" @click="login" />
      </template>

      <div v-if="error" class="iv__error">{{ error }}</div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The invitation page (/i/<token>): a clinician opens the one-time link a patient sent, continues with a passkey on this host (new or returning), and accepts it; "Not yet" leaves it unused, to forward or open elsewhere (Blinded_Notary_Spec.md Steps 1–3, Profile H).
 *
 * Opening the page changes nothing and shows nothing about the patient
 * (POST /gnap/invite/:token/state). Accepting signs with this browser's
 * request key, so its later requests are from someone the patient invited
 * (bindInvitedDevice in src/gnap/client.ts); then it goes to /c/<asId>.
 */
import { ref, computed, onMounted } from 'vue';
import { startRegistration, startAuthentication } from '@simplewebauthn/browser';
import { bindInvitedDevice } from '../gnap/client';

type Stage = 'loading' | 'closed' | 'mine' | 'open' | 'later' | 'confirm' | 'who';
const token = window.location.pathname.split('/')[2] || '';
const link = `${window.location.origin}/i/${token}`;
const stage = ref<Stage>('loading');
const state = ref('');
const me = ref<{ signedIn: boolean; name?: string }>({ signedIn: false });
const patientName = ref('the patient');
const mineAsId = ref('');
const name = ref('');
const busy = ref(false);
const how = ref<'register' | 'login' | ''>('');
const error = ref('');
const copied = ref(false);
const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

const closedWords = computed(() => ({
  redeemed: 'Someone has already accepted it. An invitation works once.',
  expired: 'It has expired.',
  withdrawn: 'The patient withdrew it.',
  unknown: 'This link is not an invitation on this site.'
} as Record<string, string>)[state.value] || 'It is no longer open.');

const post = async (url: string, body: unknown = {}) => {
  const res = await fetch(url, { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, status: res.status, d: await res.json().catch(() => ({})) };
};
const refresh = async () => {
  try {
    const [s, m] = await Promise.all([
      post(`/gnap/invite/${encodeURIComponent(token)}/state`),
      fetch('/gnap/clinician/me', { credentials: 'include', cache: 'no-store' }).then((r) => r.json()).catch(() => ({ signedIn: false }))
    ]);
    me.value = m;
    state.value = s.d.state || 'unknown';
    if (s.d.mine) { patientName.value = s.d.patientName || 'the patient'; mineAsId.value = s.d.asId || ''; stage.value = 'mine'; return; }
    stage.value = state.value === 'open' ? 'open' : 'closed';
  } catch {
    error.value = "This page couldn't reach MAIA. Check the connection and reload.";
    stage.value = 'closed';
  }
};

const failed = (e: unknown, fallback: string) => {
  const n = (e as { name?: string })?.name;
  if (n === 'NotAllowedError' || n === 'AbortError') return 'The passkey was cancelled.';
  return e instanceof Error && e.message && !/^HTTP/.test(e.message) ? e.message : fallback;
};
const REDEEM_ERRORS: Record<string, string> = {
  ALREADY_USED: 'Someone has already accepted this invitation. An invitation works once.',
  EXPIRED: 'This invitation has expired.', WITHDRAWN: 'The patient withdrew this invitation.',
  SIGN_IN: 'Your sign-in ended. Continue with your passkey again.'
};
const redeem = async () => {
  busy.value = true;
  error.value = '';
  try {
    const d = await bindInvitedDevice({ token });
    window.location.href = `/c/${d.asId}`;
  } catch (e) {
    const code = (e as { code?: string })?.code || '';
    error.value = REDEEM_ERRORS[code] || failed(e, "The invitation couldn't be accepted. Try again.");
    if (code === 'ALREADY_USED' || code === 'EXPIRED' || code === 'WITHDRAWN') { state.value = code === 'ALREADY_USED' ? 'redeemed' : code.toLowerCase(); stage.value = 'closed'; }
    if (code === 'SIGN_IN') { me.value = { signedIn: false }; stage.value = 'who'; }
  } finally { busy.value = false; }
};
const register = async () => {
  if (!name.value.trim() || busy.value) return;
  busy.value = true; how.value = 'register'; error.value = '';
  try {
    const o = await post('/gnap/clinician/passkey/register-options', { name: name.value.trim() });
    if (!o.ok) throw new Error(o.d.error === 'NAME_NEEDED' ? 'Give your name first.' : "The passkey couldn't be started.");
    const response = await startRegistration({ optionsJSON: o.d.options });
    const v = await post('/gnap/clinician/passkey/register-verify', { challengeId: o.d.challengeId, response });
    if (!v.ok) throw new Error("The passkey couldn't be saved. Try again.");
    me.value = { signedIn: true, name: v.d.name };
    busy.value = false;
    await redeem();
  } catch (e) {
    error.value = failed(e, "The passkey couldn't be created. Try again.");
  } finally { busy.value = false; how.value = ''; }
};
const login = async () => {
  if (busy.value) return;
  busy.value = true; how.value = 'login'; error.value = '';
  try {
    const o = await post('/gnap/clinician/passkey/login-options');
    if (!o.ok) throw new Error("The passkey couldn't be started.");
    const response = await startAuthentication({ optionsJSON: o.d.options });
    const v = await post('/gnap/clinician/passkey/login-verify', { challengeId: o.d.challengeId, response });
    if (!v.ok) {
      throw new Error(v.d.error === 'NOT_A_CLINICIAN_PASSKEY'
        ? "That passkey isn't a MAIA clinician passkey on this site. Create one instead."
        : "Signing in didn't work. Try again.");
    }
    me.value = { signedIn: true, name: v.d.name };
    busy.value = false;
    await redeem();
  } catch (e) {
    error.value = failed(e, "Signing in didn't work. Try again.");
  } finally { busy.value = false; how.value = ''; }
};
const signOut = async () => {
  await post('/gnap/clinician/logout').catch(() => null);
  me.value = { signedIn: false };
  stage.value = 'who';
};
const openPatient = () => { if (mineAsId.value) window.location.href = `/c/${mineAsId.value}`; };
const copy = async () => {
  try { await navigator.clipboard.writeText(link); copied.value = true; setTimeout(() => { copied.value = false; }, 2000); } catch { /* the link is on screen */ }
};
const share = async () => { try { await navigator.share({ title: 'MAIA invitation', url: link }); } catch { /* cancelled */ } };

onMounted(refresh);
</script>

<style scoped>
.iv { min-height: 100dvh; display: flex; justify-content: center; align-items: flex-start; background: #eef2f7; padding: max(24px, env(safe-area-inset-top)) 16px 24px; }
.iv__card { width: 100%; max-width: 440px; background: #fff; border-radius: 16px; padding: 22px 20px; box-shadow: 0 2px 12px rgba(0, 0, 0, 0.06); display: flex; flex-direction: column; gap: 12px; }
.iv__brand { font-weight: 700; letter-spacing: 0.08em; color: #1565c0; font-size: 14px; }
.iv__title { font-size: 21px; line-height: 1.25; font-weight: 600; margin: 0; }
.iv__text { margin: 0; font-size: 16px; line-height: 1.45; }
.iv__muted { margin: 0; font-size: 14px; color: #5f6368; line-height: 1.45; }
.iv__actions { display: flex; flex-wrap: wrap; gap: 10px; }
.iv__center { display: flex; justify-content: center; padding: 24px; }
.iv__link { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; word-break: break-all; background: #f4f6f9; border-radius: 8px; padding: 10px; }
.iv__or { text-align: center; color: #888; font-size: 13px; }
.iv__error { color: #b3261e; font-size: 14px; }
</style>
