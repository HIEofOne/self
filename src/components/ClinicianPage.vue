<template>
  <div class="cp">
    <div v-if="stage === 'loading'" class="cp__center"><q-spinner size="28px" color="primary" /></div>

    <!-- One patient: the physician's phone, full screen -->
    <MobilePreview v-else-if="stage === 'patient'" :clinician-as-id="asId" @sign-out="signOut" @closed="closed" />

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
            <q-btn flat dense no-caps color="primary" label="Sign out" @click="askSignOut" />
          </div>
          <p class="cp__muted">Signed in as {{ me.name }}.</p>
          <div v-if="!me.patients.length && !stoppedBy.length" class="cp__text">No patient has invited you yet.</div>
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
          <!-- Patients who stopped them: each opens what they can still do (ask to restart) -->
          <button v-for="p in stoppedBy" :key="`s${p.asId}`" type="button" class="cp__patient" :disabled="busy" @click="open(p.asId)">
            <q-icon name="person_off" size="24px" color="grey-6" />
            <span class="cp__pname">{{ p.patientName }}<span class="cp__note">{{ p.restart && !p.restart.answer ? 'You asked to restart' : `Stopped your access on ${dayOf(p.stoppedAt)}` }}</span></span>
            <q-icon name="chevron_right" size="22px" color="grey-6" />
          </button>
        </template>

        <!-- One patient they can't open: what is known of it, and what they can still do (Phone_First_Setup.md §6.10) -->
        <template v-else-if="stage === 'gone'">
          <template v-if="stopped">
            <h1 class="cp__title">{{ stopped.removed ? `${stopped.patientName} took you off their list of guests` : `${stopped.patientName} stopped your access` }}</h1>
            <p class="cp__text">On {{ whenOf(stopped.stoppedAt) }}. MAIA no longer answers you for them{{ stopped.removed ? '.' : ', unless they let you back in.' }}</p>
            <template v-if="!stopped.removed">
              <p v-if="restart && !restart.answer" class="cp__text">
                You asked to restart at {{ timeOf(restart.askedAt) }}. {{ stopped.patientName }}'s phone shows it; when they let you in, your conversation opens here.
              </p>
              <p v-else-if="restart?.answer === 'no'" class="cp__text">
                {{ stopped.patientName }} said not now.{{ againAt > now ? ` You can ask again at ${timeOf(new Date(againAt).toISOString())}.` : '' }}
              </p>
              <q-btn v-if="!restart || restart.answer === 'no'" unelevated no-caps color="primary" label="Ask to Restart" :disable="againAt > now" :loading="busy" @click="askRestart" />
            </template>
          </template>
          <template v-else>
            <h1 class="cp__title">Not available</h1>
            <p class="cp__text">You weren't invited to this patient's MAIA, or not as the person signed in here ({{ me.name || 'this passkey' }}).</p>
          </template>
          <div class="cp__row cp__row--end">
            <q-btn v-if="me.patients.length" flat no-caps color="primary" label="Your patients" href="/c?list" />
            <q-btn flat no-caps color="primary" label="Sign out" @click="askSignOut" />
          </div>
        </template>

        <!-- Signing out with no passkey: offered one first (Phone_First_Setup.md §6.10) -->
        <div v-if="leaving && (stage === 'list' || stage === 'gone')" class="cp__leave" role="alertdialog" aria-label="Sign out?">
          <template v-if="me.hasPasskey">
            <p class="cp__text">Passkey saved. Sign in with it to come back, on this phone or another.</p>
          </template>
          <template v-else>
            <p class="cp__text">You haven't saved a passkey. Without one, you won't see what your patients write after you leave, and you may need a new invitation to come back.</p>
            <q-btn unelevated no-caps color="primary" label="Save a passkey" :loading="saving" @click="savePasskey" />
          </template>
          <div class="cp__row cp__row--end">
            <q-btn flat no-caps color="primary" label="Not now" @click="leaving = false" />
            <q-btn flat no-caps color="primary" :label="me.hasPasskey ? 'Sign out' : 'Sign out anyway'" @click="signOut" />
          </div>
        </div>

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
import { saveClinicianPasskey } from '../utils/clinicianPasskey';
import { bindInvitedDevice, claimLetInDevice, loadInstance } from '../gnap/client';
import { noteGuestSignedOut } from '../composables/useVisitScreens';

type Stage = 'loading' | 'signin' | 'list' | 'patient' | 'gone';
interface Restart { askedAt: string; answer: 'yes' | 'no' | null; answeredAt: string | null }
/** A patient who stopped them: when, whether they also took them off their list, and their ask to restart. */
interface Stopped { asId: string; patientName: string; stoppedAt: string; removed: boolean; restart?: Restart }
interface Me { signedIn: boolean; name?: string; hasPasskey?: boolean; patients: { asId: string; patientName: string; since: string; visit?: boolean }[]; past: Stopped[] }

const asId = (window.location.pathname.match(/^\/c\/([0-9a-f]{32})\/?$/) || [])[1] || '';
const stage = ref<Stage>('loading');
const me = ref<Me>({ signedIn: false, patients: [], past: [] });
const busy = ref(false);
const error = ref('');
/** They just signed out here. */
const left = ref(false);

const dayOf = (iso: string) => { try { return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }); } catch { return ''; } };
const timeOf = (iso: string) => { try { return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }); } catch { return ''; } };
const whenOf = (iso: string) => `${dayOf(iso)} at ${timeOf(iso)}`;
const now = ref(Date.now());
const post = async (url: string, body: unknown = {}) => {
  const res = await fetch(url, { method: 'POST', credentials: 'include', cache: 'no-store', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { ok: res.ok, d: await res.json().catch(() => ({})) };
};
const loadMe = async () => {
  const d = await fetch('/gnap/clinician/me', { credentials: 'include', cache: 'no-store' }).then((r) => r.json()).catch(() => ({ signedIn: false }));
  me.value = { signedIn: !!d.signedIn, name: d.name, hasPasskey: !!d.hasPasskey, patients: Array.isArray(d.patients) ? d.patients : [], past: Array.isArray(d.past) ? d.past : [] };
};
/** This patient stopped them; their ask to restart, and when they may ask again after a "Not now" (as the server allows). */
const stopped = computed(() => (asId ? me.value.past.find((p) => p.asId === asId) || null : null));
const restart = computed(() => stopped.value?.restart || null);
const AGAIN_MS = 10 * 60 * 1000;
const againAt = computed(() => (restart.value?.answer === 'no' ? Date.parse(restart.value.answeredAt || '') + AGAIN_MS : 0));
const askRestart = async () => {
  busy.value = true;
  error.value = '';
  try {
    const r = await post(`/gnap/clinician/patients/${asId}/restart`);
    if (!r.ok && r.d.error !== 'TOO_SOON') error.value = "Your ask didn't go through. Try again.";
    await loadMe();
  } finally { busy.value = false; }
};
/** Close Conversation on their phone: stopped, this page says what they can still do; otherwise, their patients. */
const closed = async (kind: string) => {
  if (kind !== 'stopped') { window.location.replace('/c?list'); return; }
  await loadMe();
  stage.value = me.value.signedIn ? 'gone' : 'signin';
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
const stoppedBy = computed(() => me.value.past.filter((p) => !p.removed));
const others = computed(() => me.value.patients.filter((p) => !p.visit));
/** The list during a visit is left again after this long untouched. */
const BACK_MS = 60 * 1000;
const asked = new URLSearchParams(window.location.search).has('list');
let touchedAt = Date.now();
let checkedAt = Date.now();
const touch = () => { touchedAt = Date.now(); };
const look = async () => {
  now.value = Date.now();
  // Asked to restart: the patient's yes opens their conversation.
  if (stage.value === 'gone' && restart.value && !restart.value.answer && !busy.value && Date.now() - checkedAt > 3000) {
    checkedAt = Date.now();
    await loadMe();
    if (me.value.patients.some((p) => p.asId === asId)) open(asId);
    return;
  }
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
/** Sign out asks first only when they have no passkey: without one, they may not get back in. */
const leaving = ref(false);
const saving = ref(false);
const askSignOut = () => { error.value = ''; if (me.value.signedIn && !me.value.hasPasskey) leaving.value = true; else void signOut(); };
const savePasskey = async () => {
  saving.value = true;
  error.value = '';
  try {
    await saveClinicianPasskey();
    me.value = { ...me.value, hasPasskey: true };
  } catch (e) {
    error.value = e instanceof Error ? e.message : "The passkey couldn't be saved. Try again.";
  } finally { saving.value = false; }
};
const signOut = async () => {
  leaving.value = false;
  noteGuestSignedOut();
  await post('/gnap/clinician/logout').catch(() => null);
  me.value = { signedIn: false, patients: [], past: [] };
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
.cp__leave { margin-top: 16px; padding-top: 12px; border-top: 1px solid #e0e3ea; display: flex; flex-direction: column; gap: 8px; align-items: flex-start; }
.cp__center { display: flex; justify-content: center; padding: 48px; }
.cp__page { display: flex; justify-content: center; padding: max(24px, env(safe-area-inset-top)) 16px 24px; }
.cp__card { width: 100%; max-width: 440px; background: #fff; border-radius: 16px; padding: 22px 20px; box-shadow: 0 2px 12px rgba(0, 0, 0, 0.06); display: flex; flex-direction: column; gap: 12px; }
.cp__brand { font-weight: 700; letter-spacing: 0.08em; color: #1565c0; font-size: 14px; }
.cp__row { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.cp__row--end { justify-content: flex-end; }
.cp__title { font-size: 21px; line-height: 1.25; font-weight: 600; margin: 0; }
.cp__text { margin: 0; font-size: 16px; line-height: 1.45; }
.cp__muted { margin: 0; font-size: 14px; color: #5f6368; line-height: 1.45; }
.cp__patient { display: flex; align-items: center; gap: 12px; width: 100%; text-align: left; border: 1px solid #e0e3e8; background: #fff; border-radius: 12px; padding: 12px; cursor: pointer; font: inherit; }
.cp__patient:hover { background: #f6f8fb; }
.cp__patient--visit, .cp__patient--visit:hover { background: #1565c0; border-color: #1565c0; color: #fff; padding: 16px 12px; }
.cp__patient:focus-visible { outline: 3px solid #90caf9; outline-offset: 2px; }
.cp__pname { flex: 1; font-size: 17px; font-weight: 500; }
.cp__since { font-size: 13px; color: #6b6b72; }
.cp__note { display: block; font-size: 13px; font-weight: 400; color: #6b6b72; margin-top: 2px; }
.cp__error { color: #b3261e; font-size: 14px; }
</style>
