<template>
  <div class="wa">
    <!-- One button: Get Started, Continue setting up, or Sign in to the MAIA that signed in here last -->
    <q-btn
      v-if="primary.kind === 'get-started'"
      unelevated no-caps color="dark" size="lg" class="wa-main" label="Get Started"
      @click="emit('get-started')"
    />
    <template v-else-if="primary.kind === 'continue-setup'">
      <q-btn
        unelevated no-caps color="dark" size="lg" class="wa-main" :label="`Continue setting up ${primary.userId}`"
        @click="emit('continue-setup', primary.userId)"
      />
      <div class="wa-sub">Your email is verified. Your passkey is next.</div>
    </template>
    <template v-else>
      <q-btn
        unelevated no-caps color="dark" size="lg" class="wa-main"
        :label="mainLabel(primary.maia)" :loading="busyId === primary.maia.userId"
        :disable="isChecking(primary.maia) || !!deleting[primary.maia.userId]"
        @click="signInTo(primary.maia)"
      />
      <div class="wa-sub">
        <span v-if="primary.maia.displayName.toLowerCase() !== primary.maia.userId.toLowerCase()">{{ primary.maia.displayName }} · </span>
        <span v-if="activityOf[primary.maia.userId]?.total" class="wa-new">New: {{ activityOf[primary.maia.userId]?.text }} · </span>
        <span v-if="deleting[primary.maia.userId]" class="text-negative">Deleting…</span>
        <a v-else href="#" class="wa-link wa-link--quiet" @click.prevent="askDelete(primary.maia)">Delete account</a>
      </div>
    </template>

    <p v-if="error" class="wa-error" role="alert">{{ error }}</p>

    <!-- Deleting a MAIA that signed in here (no folder on this device): its passkey is the proof -->
    <div v-if="confirming" class="wa-confirm" role="alertdialog" aria-labelledby="wa-confirm-title">
      <div id="wa-confirm-title" class="text-body2 text-weight-medium">Delete {{ confirming.userId }} for good?</div>
      <div class="text-caption text-grey-8 q-mt-xs">
        Its records, Patient Summary, private AI and conversations on this host are deleted. This can't be undone.
        Your passkey confirms it.
      </div>
      <div class="row q-gutter-sm q-mt-sm justify-end">
        <q-btn flat dense no-caps label="Cancel" :disable="busyId === confirming.userId" @click="confirming = null" />
        <q-btn unelevated dense no-caps color="negative" label="Delete" :loading="busyId === confirming.userId" @click="deleteWithPasskey(confirming)" />
      </div>
    </div>

    <!-- This device's other MAIAs -->
    <div v-if="others.length" class="wa-others">
      <div v-for="m in others" :key="m.userId" class="wa-badge">
        <q-icon :name="m.folder && statusOf[m.userId] === 'restore' ? 'warning' : 'account_circle'" :color="m.folder && statusOf[m.userId] === 'restore' ? 'orange' : 'grey-7'" size="22px" />
        <div class="wa-badge__name">
          <strong>{{ m.displayName }}</strong>
          <span v-if="m.displayName.toLowerCase() !== m.userId.toLowerCase()" class="text-grey-7"> ({{ m.userId }})</span>
          <div v-if="activityOf[m.userId]?.total" class="wa-new text-caption">New: {{ activityOf[m.userId]?.text }}</div>
          <div v-else-if="m.folder && statusOf[m.userId] === 'restore'" class="text-caption text-orange-9">Needs restoring</div>
        </div>
        <span v-if="deleting[m.userId]" class="text-caption text-negative">Deleting…</span>
        <template v-else>
          <q-spinner v-if="busyId === m.userId" size="16px" />
          <a v-else-if="!isChecking(m)" href="#" class="wa-link" @click.prevent="signInTo(m)">{{ m.folder && statusOf[m.userId] === 'restore' ? 'Restore' : 'Sign in' }}</a>
          <span class="wa-dot" aria-hidden="true">·</span>
          <a href="#" class="wa-link wa-link--quiet" @click.prevent="askDelete(m)">Delete account</a>
        </template>
      </div>
    </div>

    <div class="wa-links">
      <a href="#" class="wa-link" @click.prevent="emit('sign-in-with-id')">Sign in with your MAIA ID</a>
      <span class="wa-dot" aria-hidden="true">·</span>
      <a v-if="primary.kind === 'get-started'" href="#" class="wa-link" @click.prevent="emit('sign-in-any')">Sign in with a passkey</a>
      <a v-else href="#" class="wa-link" @click.prevent="emit('new-account')">Start a new MAIA account</a>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * The account part of the welcome page, at its top (Documentation/Phone_First_Setup.md §6.12): one button (Get Started, Continue setting up a MAIA that has no passkey yet, or Sign in to the MAIA that signed in here last), this device's other MAIAs with Sign in and Delete account, and links to sign in with a MAIA ID or start a new MAIA. A MAIA that signed in here (no folder on this device) signs in and is deleted with its passkey right here, the passkey sheet opening inside the tap as Safari requires; one in a folder on this computer goes through the welcome page's folder flows.
 */
import { onMounted, ref, watch } from 'vue';
import { startAuthentication, type PublicKeyCredentialRequestOptionsJSON } from '@simplewebauthn/browser';
import { forgetMaia, type KnownMaia, type WelcomePrimary } from '../utils/phoneSetup';
import { hasPrfSecret, rememberPrfSecret, syncFolderKeyWithPasskey, takePrfSecret, withPrf } from '../utils/passkeyFolderKey';

const props = withDefaults(defineProps<{
  primary: WelcomePrimary;
  others: KnownMaia[];
  /** A folder MAIA's account check: 'loading', 'ready', or 'restore'. */
  statusOf?: Record<string, string>;
  /** What's new for a MAIA, as the welcome page's activity shows it. */
  activityOf?: Record<string, { total?: number; text?: string } | undefined>;
  /** MAIAs being deleted (the welcome page's folder delete). */
  deleting?: Record<string, unknown>;
}>(), { statusOf: () => ({}), activityOf: () => ({}), deleting: () => ({}) });

const emit = defineEmits<{
  'get-started': [];
  'continue-setup': [userId: string];
  /** A MAIA in a folder on this computer: the welcome page's Continue (or Restore). */
  'folder-sign-in': [userId: string];
  'folder-restore': [userId: string];
  /** A MAIA in a folder on this computer: the welcome page's delete, which also cleans the folder. */
  'folder-delete': [userId: string];
  'sign-in-with-id': [];
  'sign-in-any': [];
  'new-account': [];
  authenticated: [user: Record<string, unknown>];
  /** A MAIA that signed in here was deleted with its passkey. */
  deleted: [userId: string];
}>();

const busyId = ref<string | null>(null);
const error = ref('');
const confirming = ref<KnownMaia | null>(null);

const isChecking = (m: KnownMaia) => m.folder && props.statusOf[m.userId] === 'loading';
const mainLabel = (m: KnownMaia) => (m.folder && props.statusOf[m.userId] === 'restore' ? `Restore ${m.userId}` : `Sign in to ${m.userId}`);

// ── A MAIA that signed in here: its passkey options, fetched ahead ──────
// Safari opens the passkey sheet only straight from a tap, so the options
// are ready before it. The server keeps a named MAIA's challenge until a
// sign-in uses it, so they stay good however long the page waits.
const prepared = new Map<string, PublicKeyCredentialRequestOptionsJSON>();
const preparing = new Map<string, Promise<void>>();
const post = async (url: string, body: unknown) => {
  const r = await fetch(url, { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  return { r, d: await r.json().catch(() => ({})) };
};
const prepare = (userId: string): Promise<void> => {
  if (prepared.has(userId)) return Promise.resolve();
  const running = preparing.get(userId);
  if (running) return running;
  const p = (async () => {
    try {
      const { r, d } = await post('/api/passkey/authenticate', { userId });
      if (r.ok && d?.challenge) prepared.set(userId, d);
    } catch { /* fetched again on the tap */ }
  })().finally(() => preparing.delete(userId));
  preparing.set(userId, p);
  return p;
};
const deviceIds = () => [
  ...(props.primary.kind === 'sign-in' && !props.primary.maia.folder ? [props.primary.maia.userId] : []),
  ...props.others.filter((m) => !m.folder).map((m) => m.userId)
].slice(0, 5);
onMounted(() => { for (const id of deviceIds()) void prepare(id); });
watch(() => deviceIds().join(','), () => { for (const id of deviceIds()) void prepare(id); });

/** The passkey's answer, from options fetched ahead when there are any. */
const assert = async (userId: string) => {
  if (!prepared.has(userId)) await prepare(userId);
  const options = prepared.get(userId);
  prepared.delete(userId);
  if (!options) throw new Error(`MAIA couldn't find ${userId}. It may have been deleted.`);
  return startAuthentication({ optionsJSON: withPrf(options) });
};

const signInTo = async (m: KnownMaia) => {
  error.value = '';
  confirming.value = null;
  if (m.folder) {
    if (props.statusOf[m.userId] === 'restore') emit('folder-restore', m.userId);
    else emit('folder-sign-in', m.userId);
    return;
  }
  busyId.value = m.userId;
  try {
    const assertion = await assert(m.userId);
    const secret = takePrfSecret(assertion as unknown as { clientExtensionResults?: Record<string, unknown> });
    const { r, d } = await post('/api/passkey/authenticate-verify', { userId: m.userId, response: assertion });
    if (!r.ok || !d.success) throw new Error(d.error || 'Sign-in failed. Try again.');
    rememberPrfSecret(m.userId, assertion.id, secret);
    if (hasPrfSecret(m.userId)) await syncFolderKeyWithPasskey(m.userId).catch(() => null);
    emit('authenticated', d.user || { userId: m.userId });
  } catch (e: unknown) {
    const err = e as { name?: string; message?: string };
    error.value = err?.name === 'NotAllowedError'
      ? `No passkey was chosen. If ${m.userId}'s passkey isn't on this device, choose "use a passkey from another device" when asked, or sign in with your MAIA ID.`
      : (err?.message || 'Sign-in failed. Try again.');
    void prepare(m.userId);
  } finally {
    busyId.value = null;
  }
};

const askDelete = (m: KnownMaia) => {
  error.value = '';
  if (m.folder) { emit('folder-delete', m.userId); return; }
  confirming.value = m;
};

const deleteWithPasskey = async (m: KnownMaia) => {
  error.value = '';
  busyId.value = m.userId;
  try {
    let assertion;
    try {
      assertion = await assert(m.userId);
    } catch (e: unknown) {
      if ((e as { name?: string })?.name === 'NotAllowedError') { error.value = 'Nothing was deleted.'; void prepare(m.userId); return; }
      throw e;
    }
    const { r, d } = await post('/api/local/delete', { userId: m.userId, passkeyResponse: assertion });
    if (!r.ok || !d.success) throw new Error(`${m.userId} was not deleted: your passkey couldn't be checked. Try again.`);
    forgetMaia(m.userId);
    await post('/api/auth/clear-temp-cookie', { userId: m.userId }).catch(() => null);
    confirming.value = null;
    emit('deleted', m.userId);
  } catch (e: unknown) {
    error.value = (e as { message?: string })?.message || 'Nothing was deleted. Try again.';
    void prepare(m.userId);
  } finally {
    busyId.value = null;
  }
};
</script>

<style scoped>
.wa { max-width: 460px; margin: 4px auto 20px; display: flex; flex-direction: column; align-items: stretch; gap: 8px; text-align: center; }
.wa-main { width: 100%; border-radius: 12px; }
.wa-sub { font-size: 13px; color: #555; }
.wa-new { color: #e65100; }
.wa-error { font-size: 14px; color: #b00020; margin: 4px 0 0; }
.wa-confirm { text-align: left; border: 1px solid #ef9a9a; background: #fff5f5; border-radius: 10px; padding: 10px 12px; }
.wa-others { display: flex; flex-direction: column; gap: 6px; margin-top: 6px; }
.wa-badge {
  display: flex; align-items: center; gap: 10px; padding: 8px 12px; text-align: left;
  border: 1px solid #e0e0e0; border-radius: 10px; background: #fafafa; font-size: 14px;
}
.wa-badge__name { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.wa-links { display: flex; flex-wrap: wrap; justify-content: center; gap: 6px; margin-top: 6px; font-size: 14px; }
.wa-link { color: #1976d2; text-decoration: underline; cursor: pointer; white-space: nowrap; }
.wa-link--quiet { color: #757575; }
.wa-dot { color: #999; }
</style>
