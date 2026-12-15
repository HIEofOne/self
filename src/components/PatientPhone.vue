<template>
  <div v-if="state === 'loading'" class="pp-wait"><q-spinner size="2em" color="primary" /></div>
  <PhoneRecords v-else-if="state === 'setup'" :user-id="userId" @verified="state = 'ready'" @full-app="emit('full-app')" />
  <MobilePreview v-else :user-id="userId" patient-phone @full-app="emit('full-app')" />
</template>

<script setup lang="ts">
/**
 * The patient's own phone in an encounter (Blinded_Notary_Spec.md §3.2.3, step 4): on a phone, a MAIA with a Patient Summary opens to the patient's side of its conversations at full screen, and one without opens to the records setup (Phone_First_Setup.md, phase B); the app bar's Full MAIA button opens the rest of the app.
 */
import { ref, onMounted } from 'vue';
import MobilePreview from './MobilePreview.vue';
import PhoneRecords from './setup/PhoneRecords.vue';

const props = defineProps<{ userId: string }>();
const emit = defineEmits<{ 'full-app': [] }>();
const state = ref<'loading' | 'setup' | 'ready'>('loading');

onMounted(async () => {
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
