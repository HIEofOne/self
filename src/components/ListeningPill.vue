<template>
  <div v-if="show" class="lp" role="status">
    <span class="lp__dot" :class="{ 'lp__dot--off': !hear.session }"></span>
    <span class="lp__text">
      <template v-if="hear.session">Listening to your visit{{ hear.who ? ` with ${hear.who}` : '' }}</template>
      <template v-else-if="hear.needsTap">Listening is paused. Tap anywhere to go on.</template>
      <template v-else>Listening is paused, starting again…</template>
    </span>
    <button type="button" class="lp__stop" data-listen-stop @click.stop="stopListening">Stop</button>
  </div>
</template>

<script setup lang="ts">
/**
 * "Listening to your visit" on any page of the app that doesn't show the visit itself: listening goes on when the patient turns to the chat or another Workbook tab (src/speech/visitListening.ts), so it always says so and can be stopped; and after a reload it goes on from here, wherever the app opened.
 */
import { computed, onMounted, watch } from 'vue';
import { hear, stopListening, followVisit } from '../speech/visitListening';
import { visitScreens } from '../composables/useVisitScreens';

const props = defineProps<{ userId: string }>();
const show = computed(() => hear.userId === props.userId && (!!hear.session || hear.paused) && visitScreens.value === 0);
/** Was this device listening when the page went? The visit says so, and it goes on. */
const look = async () => {
  if (!props.userId) return;
  try {
    const r = await fetch(`/api/user-groups/encounters?userId=${encodeURIComponent(props.userId)}`, { credentials: 'include', cache: 'no-store' });
    if (!r.ok) return;
    const d = await r.json();
    if (d?.success) followVisit(props.userId, d.visit || null);
  } catch { /* the visit's own screen looks again */ }
};
onMounted(look);
watch(() => props.userId, look);
</script>

<style scoped>
.lp { position: fixed; left: 50%; top: max(12px, env(safe-area-inset-top)); transform: translateX(-50%); z-index: 7000; display: flex; align-items: center; gap: 10px; max-width: calc(100vw - 32px); padding: 10px 14px; border-radius: 24px; background: #fff; color: #202124; font-size: 15px; box-shadow: 0 2px 14px rgba(0, 0, 0, 0.25); border: 1.5px solid #c62828; }
.lp__dot { flex: none; width: 10px; height: 10px; border-radius: 50%; background: #c62828; }
.lp__dot--off { background: #b26a00; }
.lp__text { line-height: 1.3; }
.lp__stop { flex: none; border: 0; background: none; padding: 4px; font: inherit; font-weight: 600; color: #1565c0; cursor: pointer; }
.lp__stop:focus-visible { outline: 3px solid #90caf9; border-radius: 6px; }
</style>
