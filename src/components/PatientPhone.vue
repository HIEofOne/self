<template>
  <div v-if="state === 'loading'" class="pp-wait"><q-spinner size="2em" color="primary" /></div>
  <PhoneRecords v-else-if="state === 'setup'" :user-id="userId" @verified="state = 'verified'" @full-app="emit('full-app')" />
  <!-- S8: just verified, a MAIA Patient Folder suggested for later (Phone_First_Setup.md §6.12) -->
  <PhoneReady v-else-if="state === 'verified'" :folder-here="folderHere" @got-it="gotIt" @folder-now="emit('folder-now')" />
  <MobilePreview v-else-if="!setupOnly" :user-id="userId" patient-phone @full-app="emit('full-app')" @sign-out="emit('sign-out')" />
</template>

<script setup lang="ts">
/**
 * The patient's own phone in an encounter (Blinded_Notary_Spec.md §3.2.3, step 4), and the setup screens on any device (Phone_First_Setup.md §6.12): a MAIA with a Patient Summary opens to the patient's side of its conversations at full screen, and one without opens to the records setup (phase B), then, once verified, to "Your MAIA is ready" and the folder suggestion; Got it opens the chat. On a computer (`setupOnly`) only the setup screens show, then the full MAIA.
 */
import { ref, onMounted } from 'vue';
import MobilePreview from './MobilePreview.vue';
import PhoneRecords from './setup/PhoneRecords.vue';
import PhoneReady from './setup/PhoneReady.vue';
import { needsSetupScreens } from '../utils/phoneRecords';

// setupOnly: a computer, where the setup screens show until the summary is verified, then the full MAIA.
// folderHere: this browser can keep a folder (Chrome and related browsers on a computer).
const props = defineProps<{ userId: string; setupOnly?: boolean; folderHere?: boolean }>();
const emit = defineEmits<{
  'full-app': [];
  'sign-out': [];
  /** Setup screens over (setupOnly): not needed for this MAIA, or Got it after Verify. */
  'setup-done': [how: 'not-needed' | 'got-it'];
  /** Let's do it now, in a browser that keeps folders: choose it at once, inside the tap. */
  'folder-now': [];
}>();
const state = ref<'loading' | 'setup' | 'verified' | 'ready'>('loading');

const gotIt = () => {
  if (props.setupOnly) emit('setup-done', 'got-it');
  else state.value = 'ready';
};

onMounted(async () => {
  if (props.setupOnly) {
    // A computer: the setup screens for a MAIA whose summary isn't verified yet, unless its records came from a folder.
    try {
      const res = await fetch('/api/phone-setup/records?peek=1', { credentials: 'include', cache: 'no-store' });
      const d = await res.json().catch(() => ({}));
      if (res.ok && d?.success && needsSetupScreens(d)) { state.value = 'setup'; return; }
    } catch { /* the full MAIA, as before */ }
    emit('setup-done', 'not-needed');
    return;
  }
  try {
    const res = await fetch(`/api/user-groups/requests?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include' });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d?.success) { emit('full-app'); return; }
    // Not yet a twin (no Patient Summary): its records and summary first.
    state.value = d.hasPatientSummary ? 'ready' : 'setup';
  } catch {
    emit('full-app');
  }
});
</script>

<style scoped>
.pp-wait { display: flex; align-items: center; justify-content: center; height: 100dvh; }
</style>
