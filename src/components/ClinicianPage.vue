<template>
  <div class="cp">
    <div v-if="stage === 'loading'" class="cp__center"><q-spinner size="28px" color="primary" /></div>

    <!-- One patient: the physician's phone, full screen -->
    <MobilePreview v-else-if="stage === 'patient'" :clinician-as-id="asId" @sign-out="signOut" />

    <div v-else class="cp__page">
      <div class="cp__card">
        <div class="cp__brand">MAIA</div>

        <template v-if="stage === 'signin'">
          <h1 class="cp__title">{{ left ? "You're signed out" : "Your patients' MAIAs" }}</h1>
          <p class="cp__text">{{ left ? 'To come back, sign in' : 'Sign in' }} with your MAIA clinician passkey for this site.</p>
          <q-btn unelevated no-caps color="primary" label="Sign in with passkey" :loading="busy" @click="login" />
          <p class="cp__muted">New here? Open the invitation link a patient sent you; it sets up your passkey.</p>
        </template>

        <template v-else-if="stage === 'list'">
          <div class="cp__row">
            <h1 class="cp__title">Your patients</h1>
            <q-btn flat dense no-caps color="primary" label="Sign out" @click="signOut" />
          </div>
          <p class="cp__muted">Signed in as {{ me.name }}.</p>
          <div v-if="!me.patients.length" class="cp__text">No patient has invited you yet, or every invitation was withdrawn.</div>
          <!-- The visit they're in comes first, and opens by itself when nobody touches this page -->
          <button v-for="p in visits" :key="`v${p.asId}`" type="button" class="cp__patient cp__patient--visit" :disabled="busy" @click="open(p.asId)">
            <q-icon name="groups" size="26px" />
            <span class="cp__pname">Back to your visit with {{ p.patientName }}</span>
            <q-icon name="chevron_right" size="22px" />
          </button>
          <button v-for="p in others" :key="p.asId" type="button" class="cp__patient" :disabled="busy" @click="open(p.asId)">
            <q-icon name="person" size="24px" color="primary" />
            <span class="cp__pname">{{ p.patientName }}</span>
            <span class="cp__since">since {{ dayOf(p.since) }}</span>
            <q-icon name="chevron_right" size="22px" color="grey-6" />
          </button>
        </template>

        <template v-else-if="stage === 'gone'">
          <h1 class="cp__title">Not available</h1>
          <p class="cp__text">This patient's invitation was withdrawn, or you were not invited to this MAIA.</p>
          <q-btn flat no-caps color="primary" label="Your patients" href="/c" />
        </template>

        <div v-if="error" class="cp__error">{{ error }}</div>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The invited clinician's page: /c lists the patients who invited them (after a passkey sign-in on this host); /c/<asId> is their phone for one patient, the Mobile Preview's physician phone at full screen, asking with this device's invited key (Blinded_Notary_Spec.md Steps 1–3).
 *
 * A device that never redeemed this patient's invitation (a second phone,
 * a cleared browser) is added with a signed call before it asks
 * (bindInvitedDevice in src/gnap/client.ts). A doctor the patient let in
 * at a visit has no passkey yet: the device they asked from signs them in
 * (claimLetInDevice; Phone_First_Setup.md §6.6).
 *
 * During a visit (server/gnap/visit.js) the conversation is what this site
 * opens to: /c goes straight to it, and the list, which they reach from the
 * conversation's + (/c?list), goes back by itself when nobody touches it.
 */
import { computed, ref, onMounted, onUnmounted } from 'vue';
import { startAuthentication } from '@simplewebauthn/browser';
import MobilePreview from './MobilePreview.vue';
import { bindInvitedDevice, claimLetInDevice, loadInstance } from '../gnap/client';
import { noteGuestSignedOut } from '../composables/useVisitScreens';

type Stage = 'loading' | 'signin' | 'list' | 'patient' | 'gone';
interface Me { signedIn: boolean; name?: string; patients: { asId: string; patientName: string; since: string; visit?: boolean }[] }

const asId = (window.location.pathname.match(/^\/c\/([0-9a-f]{32})\/?$/) || [])[1] || '';
const stage = ref<Stage>('loading');
const me = ref<Me>({ signedIn: false, patients: [] });
const busy = ref(false);
const error = ref('');
/** They just signed out here. */
const left = ref(false);

const dayOf = (iso: string) => { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch { return ''; } };
const post = async (url: string, body: unknown = {}) => {
  const res = await fetch(url, { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, d: await res.json().catch(() => ({})) };
};
const loadMe = async () => {
  const d = await fetch('/gnap/clinician/me', { credentials: 'include', cache: 'no-store' }).then((r) => r.json()).catch(() => ({ signedIn: false }));
  me.value = { signedIn: !!d.signedIn, name: d.name, patients: Array.isArray(d.patients) ? d.patients : [] };
};
/** Show one patient's conversation, after making sure this device may ask there. */
const show = async (id: string) => {
  if (!me.value.patients.some((p) => p.asId === id)) { stage.value = 'gone'; return; }
  const inst = await loadInstance(id).catch(() => null);
  if (!inst?.invited) {
    try { await bindInvitedDevice({ asId: id }); } catch { stage.value = 'gone'; return; }
  }
  stage.value = 'patient';
};
const open = (id: string) => { window.location.replace(`/c/${id}`); };
const visits = computed(() => me.value.patients.filter((p) => p.visit));
const others = computed(() => me.value.patients.filter((p) => !p.visit));
/** The list during a visit is left again after this long untouched. */
const BACK_MS = 60 * 1000;
const asked = new URLSearchParams(window.location.search).has('list');
let touchedAt = Date.now();
let checkedAt = Date.now();
const touch = () => { touchedAt = Date.now(); };
const look = async () => {
  if (stage.value !== 'list' || busy.value || document.visibilityState === 'hidden') return;
  if (Date.now() - checkedAt > 15000) {
    checkedAt = Date.now();
    await loadMe();
    if (!me.value.signedIn) { stage.value = 'signin'; return; }
  }
  if (visits.value.length === 1 && Date.now() - touchedAt > BACK_MS) open(visits.value[0].asId);
};
/** The phone was put away on the list: back on screen, it is the visit's again. */
const wake = () => { if (document.visibilityState === 'visible') { checkedAt = 0; void look(); } };
let timer: ReturnType<typeof setInterval> | undefined;
const route = async () => {
  await loadMe();
  // A doctor the patient let in (no passkey yet): the device they asked from signs them in again.
  if (!me.value.signedIn && asId && await claimLetInDevice(asId).catch(() => null)) await loadMe();
  if (!me.value.signedIn) { stage.value = 'signin'; return; }
  if (asId) { await show(asId); return; }
  if (!asked && visits.value.length === 1) { open(visits.value[0].asId); return; }
  stage.value = 'list';
};
const login = async () => {
  busy.value = true;
  error.value = '';
  try {
    const o = await post('/gnap/clinician/passkey/login-options');
    if (!o.ok) throw new Error("The passkey couldn't be started.");
    const response = await startAuthentication({ optionsJSON: o.d.options });
    const v = await post('/gnap/clinician/passkey/login-verify', { challengeId: o.d.challengeId, response });
    if (!v.ok) throw new Error(v.d.error === 'NOT_A_CLINICIAN_PASSKEY' ? "That passkey isn't a MAIA clinician passkey on this site." : "Signing in didn't work. Try again.");
    await route();
  } catch (e) {
    const n = (e as { name?: string })?.name;
    error.value = n === 'NotAllowedError' || n === 'AbortError' ? 'The passkey was cancelled.' : (e instanceof Error ? e.message : "Signing in didn't work.");
  } finally { busy.value = false; }
};
const signOut = async () => {
  noteGuestSignedOut();
  await post('/gnap/clinician/logout').catch(() => null);
  me.value = { signedIn: false, patients: [] };
  left.value = true;
  stage.value = 'signin';
};

onMounted(() => {
  void route();
  timer = setInterval(() => { void look(); }, 2000);
  window.addEventListener('pointerdown', touch, true);
  document.addEventListener('visibilitychange', wake);
});
onUnmounted(() => {
  clearInterval(timer);
  window.removeEventListener('pointerdown', touch, true);
  document.removeEventListener('visibilitychange', wake);
});
</script>

<style scoped>
.cp { min-height: 100dvh; background: #eef2f7; }
.cp__center { display: flex; justify-content: center; padding: 48px; }
.cp__page { display: flex; justify-content: center; padding: max(24px, env(safe-area-inset-top)) 16px 24px; }
.cp__card { width: 100%; max-width: 440px; background: #fff; border-radius: 16px; padding: 22px 20px; box-shadow: 0 2px 12px rgba(0, 0, 0, 0.06); display: flex; flex-direction: column; gap: 12px; }
.cp__brand { font-weight: 700; letter-spacing: 0.08em; color: #1565c0; font-size: 14px; }
.cp__row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cp__title { font-size: 21px; line-height: 1.25; font-weight: 600; margin: 0; }
.cp__text { margin: 0; font-size: 16px; line-height: 1.45; }
.cp__muted { margin: 0; font-size: 14px; color: #5f6368; line-height: 1.45; }
.cp__patient { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; border: 1px solid #e0e3e8; background: #fff; border-radius: 12px; padding: 12px; cursor: pointer; font: inherit; }
.cp__patient:hover { background: #f6f8fb; }
.cp__patient--visit, .cp__patient--visit:hover { background: #1565c0; border-color: #1565c0; color: #fff; padding: 16px 12px; }
.cp__patient:focus-visible { outline: 3px solid #90caf9; outline-offset: 2px; }
.cp__pname { flex: 1; font-size: 17px; font-weight: 500; }
.cp__since { font-size: 13px; color: #6b6b72; }
.cp__error { color: #b3261e; font-size: 14px; }
</style>
