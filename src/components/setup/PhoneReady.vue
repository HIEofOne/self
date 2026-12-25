<template>
  <div class="pw">
    <header class="pw-head"><div class="pw-mark">MAIA</div></header>
    <main class="pw-body">
      <h1 class="pw-title">Your MAIA is ready</h1>
      <p class="pw-text">
        When convenient, we recommend creating a MAIA Patient Folder using Chrome by signing in with your passkey on
        your personal computer. Use the link in your welcome email. You will be able to add more health records and
        index them into a comprehensive knowledge base for your private MAIA.
      </p>
      <button class="pw-button" type="button" @click="emit('got-it')">Got it</button>
      <button class="pw-button pw-button--second" type="button" @click="doItNow">Let's do it now</button>
    </main>
    <div v-if="needChrome" class="prd-scrim" @click.self="needChrome = false">
      <div class="prd-card" role="dialog" aria-modal="true" aria-labelledby="prd-chrome-title">
        <h2 id="prd-chrome-title" class="prd-title">Folders need Chrome on a computer</h2>
        <p class="pw-text">
          The MAIA Patient Folder works only in Chrome and related browsers, such as Edge or Brave, on a computer.
          Open the link in your welcome email there, and sign in with your passkey.
        </p>
        <button class="pw-button" type="button" @click="needChrome = false">OK</button>
      </div>
    </div>
  </div>
</template>

<script setup lang="ts">
/**
 * After Verify (Documentation/Phone_First_Setup.md §6.12), on a phone or a computer: the twin is ready, and a MAIA Patient Folder is suggested for later; Got it opens the chat, and Let's do it now chooses the folder where this browser can keep one (Chrome on a computer), or says why not.
 */
import { ref } from 'vue';

// folderHere: this browser can keep a folder (Chrome and related browsers on a computer).
const props = defineProps<{ folderHere?: boolean }>();
const emit = defineEmits<{ 'got-it': []; 'folder-now': [] }>();
const needChrome = ref(false);

// The folder picker opens inside this tap (the browser requires one), so the event is sent at once.
const doItNow = () => {
  if (props.folderHere) emit('folder-now');
  else needChrome.value = true;
};
</script>

<style src="./phone-screens.css"></style>

<style scoped>
.prd-scrim {
  position: fixed; inset: 0; z-index: 30; background: rgba(0, 0, 0, 0.35);
  display: flex; align-items: center; justify-content: center; padding: 20px;
}
.prd-card { width: 100%; max-width: 400px; background: #fff; border-radius: 16px; padding: 22px 20px 18px; box-shadow: 0 10px 40px rgba(0, 0, 0, 0.2); }
/* Quasar gives an h2 a 60px line and its own letter spacing: this is a card's title. */
.prd-title { font-size: 20px; line-height: 1.3; letter-spacing: normal; font-weight: 600; margin: 0 0 10px; color: #111; }
.prd-card .pw-button { margin-top: 18px; }
</style>
