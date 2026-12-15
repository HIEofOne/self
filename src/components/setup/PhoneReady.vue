<template>
  <div class="pw">
    <header class="pw-head"><div class="pw-mark">MAIA</div></header>
    <main class="pw-body">
      <h1 class="pw-title">Your MAIA is ready</h1>
      <p class="pw-text">Show your doctor your QR code, so they can ask your MAIA.</p>
      <button class="pw-button" type="button" @click="emit('invite')">Invite a doctor</button>
      <button class="pw-link" type="button" @click="emit('later')">Later</button>
    </main>
  </div>
</template>

<script setup lang="ts">
/**
 * S8 of the phone-first setup (Documentation/Phone_First_Setup.md §4, §6.6): after Verify, the twin is ready and the one thing to do is show a doctor the QR code; Later opens the patient's phone screen.
 */
const emit = defineEmits<{ invite: []; later: [] }>();
</script>

<style src="./phone-screens.css"></style>
