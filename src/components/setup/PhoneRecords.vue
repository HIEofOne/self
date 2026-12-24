<template>
  <div class="pw" :class="{ 'pr-long': screen === 'summary' }">
    <header class="pw-head"><div class="pw-mark">MAIA</div></header>

    <main class="pw-body">
      <div v-if="!progress && !loadError" class="pr-center"><q-spinner size="2em" color="grey-8" /></div>
      <template v-else-if="!progress">
        <p class="pw-error">{{ loadError }}</p>
        <button class="pw-button" type="button" @click="load">Try again</button>
      </template>

      <!-- S4 One file (§6.12): the same on a phone and a computer -->
      <template v-else-if="screen === 'upload'">
        <h1 class="pw-title">Add your health records</h1>
        <p class="pw-text">
          One PDF file is enough to start. Your Apple Health records work best, or the same from another health
          app or your patient portal. Or make a short PDF with your name, age and current medications.
        </p>
        <button v-if="hasVideo" class="pr-watch" type="button" @click="showVideo = true">
          <span class="pr-play" aria-hidden="true">▶</span>
          <span>How to save your Apple Health records <span class="pr-dim">(35 seconds)</span></span>
        </button>
        <p class="pw-note pr-steps">
          In the Health app:
          <template v-for="(step, i) in HEALTH_EXPORT_STEPS" :key="step">
            <strong class="pw-nowrap">{{ step }}</strong><span v-if="i < HEALTH_EXPORT_STEPS.length - 1"> › </span>
          </template>.
        </p>
        <input ref="fileInput" class="pr-file" type="file" accept="application/pdf,.pdf" @change="onFile" />
        <button class="pw-button pr-upload" type="button" :disabled="uploading" :style="uploadStyle" @click="fileInput?.click()">
          {{ uploading ? `Uploading ${percent}%` : 'Choose the file' }}
        </button>
        <a v-if="onIos" class="pw-link" href="x-apple-health://">Open Health</a>
        <p v-if="uploadError" class="pw-error">{{ uploadError }}</p>
        <div v-if="showVideo" class="pr-video" role="dialog" aria-label="How to save your Apple Health records" @click.self="showVideo = false">
          <video class="pr-video-player" :src="APPLE_HEALTH_VIDEO" controls autoplay playsinline />
          <button class="pr-video-close" type="button" @click="showVideo = false">Close</button>
        </div>
      </template>

      <!-- S6 Setting up -->
      <template v-else-if="screen === 'setting-up'">
        <h1 class="pw-title">Setting up your MAIA</h1>
        <p class="pw-text">You can lock your phone. MAIA keeps working and opens here when it's ready.</p>
        <div v-if="total" class="pr-clock" role="timer" aria-label="Time since the upload">{{ total }}</div>
        <ul class="pr-stages">
          <li v-for="row in rows" :key="row.key" class="pr-stage">
            <span class="pr-mark" :class="`pr-mark--${row.status}`" aria-hidden="true">
              <q-spinner v-if="row.status === 'running'" size="18px" color="grey-8" />
              <template v-else-if="row.status === 'done'">✓</template>
              <template v-else-if="row.status === 'error'">!</template>
            </span>
            <span class="pr-stage-text">
              <span class="pr-stage-name">{{ row.name }}</span>
              <Transition name="pr-step" mode="out-in">
                <span v-if="row.line" :key="row.line" class="pr-stage-line">{{ row.line }}</span>
              </Transition>
            </span>
            <span v-if="row.time" class="pr-stage-time">{{ row.time }}</span>
          </li>
        </ul>
        <p v-if="stale" class="pw-note pr-stale">Reconnecting to MAIA…</p>
        <button v-if="failed" class="pw-button" type="button" :disabled="retrying" @click="retry">
          {{ retrying ? 'Starting…' : 'Try again' }}
        </button>
      </template>

      <!-- S7 Summary -->
      <template v-else-if="screen === 'summary'">
        <h1 class="pw-title">Your Patient Summary</h1>
        <p v-if="readyIn" class="pr-ready">Ready in {{ readyIn }} from the upload</p>
        <p class="pw-text">Check your current medications first, then the rest.</p>
        <!-- eslint-disable vue/no-v-html -- markdown-it with html off -->
        <article class="pr-summary" @click="onPageLink">
          <div v-html="summaryHtml.before" />
          <section v-if="summaryHtml.meds" ref="medsRef" class="pr-meds" v-html="summaryHtml.meds" />
          <div v-html="summaryHtml.after" />
        </article>
        <!-- eslint-enable vue/no-v-html -->
        <PdfViewerModal v-model="pdf.show" :file="pdf.file || undefined" :initial-page="pdf.page" />
        <div class="pr-actions">
          <button class="pw-button" type="button" :disabled="verifying" @click="verify">
            {{ verifying ? 'Verifying…' : 'Verify' }}
          </button>
          <p v-if="verifyError" class="pw-error">{{ verifyError }}</p>
          <button class="pw-link" type="button" @click="wrong = !wrong">Something's wrong</button>
          <p v-if="wrong" class="pw-note">
            Changing the summary from your phone comes later. You can verify it now and fix it later in the full
            MAIA, or <button class="pr-inline" type="button" @click="emit('full-app')">open the full MAIA</button> now.
          </p>
        </div>
      </template>
    </main>
  </div>
</template>

<script setup lang="ts">
/**
 * The records setup, S4–S7 (Documentation/Phone_First_Setup.md, phase B and §6.12), the same on a phone and a computer: one PDF (Apple Health's, with a short video of how, or one the patient made), the server's stages while they run, and the drafted Patient Summary opened at Current Medications with one Verify.
 */
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import MarkdownIt from 'markdown-it';
import PdfViewerModal from '../PdfViewerModal.vue';
import { splitMedsSection } from '../../utils/summaryMeds';
import { noteFolderCatchUp } from '../../utils/folderCatchUp';
import {
  APPLE_HEALTH_VIDEO, HEALTH_EXPORT_STEPS, screenFor, setupRows, span, summaryPartHtml, uploadProblem, uploadRecords, type RecordsProgress
} from '../../utils/phoneRecords';

const props = defineProps<{ userId: string }>();
const emit = defineEmits<{ verified: []; 'full-app': [] }>();

const progress = ref<RecordsProgress | null>(null);
const loadError = ref('');
const showVideo = ref(false);
// Offered only where the host serves the video (a missing file falls through to the app's page).
const hasVideo = ref(false);
void fetch(APPLE_HEALTH_VIDEO, { method: 'HEAD' })
  .then((r) => { hasVideo.value = r.ok && (r.headers.get('content-type') || '').startsWith('video/'); })
  .catch(() => { hasVideo.value = false; });
const screen = computed(() => (progress.value ? screenFor(progress.value) : null));
const onIos = /iPhone|iPad|iPod/.test(navigator.userAgent);
// The phone's clock, set against the server's (the steps' times come from the server).
const now = ref(Date.now());
let skew = 0;
const tick = () => { now.value = Date.now() + skew; };

/**
 * Ask for the progress. One request at a time, given up after 10 s: a
 * request a phone left hanging (asleep, or after a change of network)
 * otherwise held S6 until the page was reloaded.
 */
let inFlight: AbortController | null = null;
let lastOk = 0;
const LOAD_MS = 10_000;
const load = async () => {
  if (inFlight) return;
  const ctl = new AbortController();
  inFlight = ctl;
  const giveUp = setTimeout(() => ctl.abort(), LOAD_MS);
  loadError.value = '';
  try {
    const res = await fetch('/api/phone-setup/records', { credentials: 'include', cache: 'no-store', signal: ctl.signal });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) throw new Error();
    const p = d as RecordsProgress;
    const server = p.serverNow ? Date.parse(p.serverNow) : NaN;
    if (Number.isFinite(server)) skew = server - Date.now();
    progress.value = p;
    lastOk = Date.now();
    tick();
  } catch {
    if (!progress.value) loadError.value = "MAIA couldn't be reached. Check your connection.";
  } finally {
    clearTimeout(giveUp);
    if (inFlight === ctl) inFlight = null;
  }
};

// S6 asks again every 3 s and its clock ticks every second; S7 follows when the draft is ready.
// Coming back to the page (unlocked, switched back, online again) asks at once.
const POLL_MS = 3000;
let poll: ReturnType<typeof setTimeout> | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;
const schedule = () => {
  if (poll) clearTimeout(poll);
  poll = setTimeout(async () => {
    poll = null;
    if (screen.value !== 'setting-up') return;
    await load();
    schedule();
  }, POLL_MS);
};
const stale = computed(() => screen.value === 'setting-up' && lastOk > 0 && now.value - skew - lastOk > 15_000);
const wake = () => {
  if (document.visibilityState === 'hidden' || screen.value !== 'setting-up') return;
  void load();
  schedule();
};
watch(screen, (s) => {
  if (s === 'setting-up') {
    schedule();
    if (!ticker) ticker = setInterval(tick, 1000);
  } else {
    if (poll) { clearTimeout(poll); poll = null; }
    if (ticker) { clearInterval(ticker); ticker = null; }
  }
  if (s === 'verified') emit('verified');
  if (s === 'summary') void nextTick(() => medsRef.value?.scrollIntoView({ block: 'start' }));
}, { immediate: true });
onMounted(() => {
  void load();
  document.addEventListener('visibilitychange', wake);
  window.addEventListener('pageshow', wake);
  window.addEventListener('focus', wake);
  window.addEventListener('online', wake);
});
onUnmounted(() => {
  if (poll) clearTimeout(poll);
  if (ticker) clearInterval(ticker);
  inFlight?.abort();
  document.removeEventListener('visibilitychange', wake);
  window.removeEventListener('pageshow', wake);
  window.removeEventListener('focus', wake);
  window.removeEventListener('online', wake);
});

// ── S5 ──
const fileInput = ref<HTMLInputElement | null>(null);
const uploading = ref(false);
const percent = ref(0);
const uploadError = ref('');
const uploadStyle = computed(() => (uploading.value
  ? { background: `linear-gradient(90deg, #111 ${percent.value}%, #6d6d6d ${percent.value}%)` }
  : {}));
const onFile = async (e: Event) => {
  const input = e.target as HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  uploadError.value = uploadProblem(file) || '';
  if (uploadError.value) return;
  uploading.value = true;
  percent.value = 0;
  try {
    progress.value = await uploadRecords(file, (f) => { percent.value = Math.round(f * 100); });
    lastOk = Date.now();
    tick();
  } catch (err) {
    uploadError.value = err instanceof Error ? err.message : 'The upload failed. Try again.';
  } finally {
    uploading.value = false;
  }
};

// ── S6 ──
const rows = computed(() => (progress.value ? setupRows(progress.value, now.value) : []));
/** Since the upload, until the summary is on screen. */
const total = computed(() => span(progress.value?.startedAt, now.value));
const readyIn = computed(() => span(progress.value?.startedAt, progress.value?.readyAt));
const failed = computed(() => rows.value.some((r) => r.status === 'error'));
const retrying = ref(false);
const retry = async () => {
  retrying.value = true;
  try {
    const res = await fetch('/api/phone-setup/records/retry', { method: 'POST', credentials: 'include' });
    const d = await res.json().catch(() => ({}));
    if (res.ok && d.success) progress.value = d as RecordsProgress;
  } finally {
    retrying.value = false;
  }
};

// ── S7 ──
const md = new MarkdownIt({ html: false, linkify: false, breaks: true });
const render = (text: string) => summaryPartHtml((m) => md.render(m), text);
const medsRef = ref<HTMLElement | null>(null);
const summaryHtml = computed(() => {
  const text = progress.value?.draft || '';
  const parts = splitMedsSection(text);
  if (!parts.found) return { before: render(text), meds: '', after: '' };
  const body = parts.rows.length ? parts.rows.map((r) => `- ${r}`).join('\n') : (parts.note || 'None');
  return { before: render(parts.before), meds: render(`${parts.heading}\n\n${body}`), after: render(parts.after) };
});
// A cited page ("p. 96") opens in the PDF viewer: the summary cites the
// uploaded file as File 1.
const pdf = ref<{ show: boolean; file: { bucketKey: string; name: string } | null; page: number }>({ show: false, file: null, page: 1 });
const onPageLink = (e: MouseEvent) => {
  const a = (e.target as HTMLElement).closest<HTMLElement>('a[data-page]');
  if (!a) return;
  e.preventDefault();
  const f = progress.value?.files?.[0];
  if (!f?.bucketKey) return;
  pdf.value = { show: true, file: { bucketKey: f.bucketKey, name: f.fileName }, page: Number(a.dataset.page) || 1 };
};
const wrong = ref(false);
const verifying = ref(false);
const verifyError = ref('');
/** Sharing on, through the same switch as the full MAIA's (POST /api/as-state, audited); a failure leaves it off and says nothing. */
const turnSharingOn = async () => {
  for (let i = 0; i < 2; i += 1) {
    try {
      const r = await fetch(`/api/as-state?userId=${encodeURIComponent(props.userId)}`, {
        method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: props.userId, state: 'active' })
      });
      if (r.ok) return;
    } catch { /* tried once more */ }
  }
};
const verify = async () => {
  const summary = progress.value?.draft;
  if (!summary) return;
  verifying.value = true;
  verifyError.value = '';
  try {
    // A verified save: it also verifies the medications in it and makes the
    // privacy-filtered copy requesters read (server/index.js).
    const res = await fetch('/api/patient-summary', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: props.userId, summary, verified: true })
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.success) throw new Error();
    // Verify turns sharing on (Phone_First_Setup.md §6.5, D14): the rules the
    // patient makes from the phone then decide requests without a tap. A new
    // MAIA has no rules yet, so nothing is shared until they make one.
    await turnSharingOn();
    // The folder's summary PDFs catch up when a computer has the folder.
    await noteFolderCatchUp(props.userId, 'summary', 'no-folder');
    emit('verified');
  } catch {
    verifyError.value = "Your summary couldn't be saved. Try again.";
  } finally {
    verifying.value = false;
  }
};
</script>

<style src="./phone-screens.css"></style>

<style scoped>
.pr-center { display: flex; justify-content: center; padding-top: 20vh; }
.pr-file { display: none; }
.pr-watch {
  display: flex; align-items: center; gap: 12px; width: 100%; margin: 4px 0 10px; padding: 12px 14px;
  border: 1px solid #d6d6d6; border-radius: 12px; background: #fafafa; color: #111; font: inherit; font-size: 16px;
  text-align: left; cursor: pointer;
}
.pr-play {
  flex: 0 0 32px; height: 32px; border-radius: 50%; background: #111; color: #fff;
  display: flex; align-items: center; justify-content: center; font-size: 13px; padding-left: 2px;
}
.pr-dim { color: #666; }
.pr-steps { margin: 0 0 18px; text-align: left; }
.pr-video {
  position: fixed; inset: 0; z-index: 30; background: rgba(0, 0, 0, 0.88);
  display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 14px; padding: 16px;
}
.pr-video-player { max-width: 100%; max-height: calc(100dvh - 110px); border-radius: 10px; background: #000; }
.pr-video-close {
  border: 0; border-radius: 22px; padding: 10px 26px; background: #fff; color: #111; font-size: 16px; cursor: pointer;
}
.pr-upload { transition: background 0.2s; }
.pr-stages { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 16px; }
.pr-stage { display: flex; gap: 14px; align-items: flex-start; }
.pr-mark {
  flex: 0 0 26px; height: 26px; border-radius: 50%; border: 2px solid #c8c8c8;
  display: flex; align-items: center; justify-content: center; font-size: 15px; font-weight: 700; color: #fff;
}
.pr-mark--running { border-color: transparent; }
.pr-mark--done { background: #111; border-color: #111; }
.pr-mark--error { background: #b00020; border-color: #b00020; }
.pr-mark--skipped { border-style: dashed; }
.pr-stage-text { flex: 1; min-width: 0; display: flex; flex-direction: column; padding-top: 2px; }
.pr-stage-time { flex: 0 0 auto; padding-top: 3px; font-size: 15px; color: #666; font-variant-numeric: tabular-nums; }
.pr-clock { font-size: 44px; font-weight: 300; letter-spacing: 0.5px; color: #111; font-variant-numeric: tabular-nums; margin: 4px 0 18px; }
.pr-ready { margin: -4px 0 10px; font-size: 14px; color: #666; font-variant-numeric: tabular-nums; }
.pr-stale { margin-top: 18px; }
.pr-step-enter-active, .pr-step-leave-active { transition: opacity 0.25s; }
.pr-step-enter-from, .pr-step-leave-to { opacity: 0; }
.pr-stage-name { font-size: 17px; color: #111; }
.pr-stage-line { font-size: 14px; color: #666; overflow-wrap: anywhere; }
.pr-long .pw-body { padding-top: 2vh; }
.pr-summary { font-size: 16px; line-height: 1.45; color: #222; overflow-wrap: anywhere; }
.pr-summary :deep(p) { margin: 0 0 10px; }
.pr-summary :deep(ul) { margin: 0 0 10px; padding-left: 20px; }
.pr-summary :deep(.pr-pg) { color: #1565c0; text-decoration: underline; white-space: nowrap; }
.pr-meds { background: #fff6cc; border-radius: 12px; padding: 12px 14px 2px; margin: 4px -6px 12px; scroll-margin-top: 16px; }
.pr-actions {
  position: sticky; bottom: 0; background: #fff; display: flex; flex-direction: column; gap: 6px;
  padding: 12px 0 max(8px, env(safe-area-inset-bottom));
}
.pr-inline { border: 0; background: none; padding: 0; font: inherit; color: inherit; text-decoration: underline; cursor: pointer; }
</style>
