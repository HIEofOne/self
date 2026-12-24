/**
 * The phone's records setup (Documentation/Phone_First_Setup.md, phase B): which screen to show from the server's progress, the upload with its progress, and the words for each stage.
 */
import { isAppleHealthExportFile } from './appleHealthFolder';
import { compactCitations } from '../gnap/requestForm';

export type StageStatus = 'pending' | 'running' | 'waiting' | 'done' | 'skipped' | 'error';

export interface Stage {
  status: StageStatus;
  at: string | null;
  error: string | null;
  /** When it finished, for its time on S6. */
  doneAt?: string | null;
  /** Its step now: the private AI creating, deploying, starting, ready; the summary reading, writing, done. */
  phase?: string | null;
  /** When the summary's own job started (its `at` is when the wait began). */
  startedAt?: string | null;
  pages?: number | null;
  categories?: number | null;
  model?: string | null;
}

/** GET /api/phone-setup/records (server/phone-records.js). */
export interface RecordsProgress {
  /** When the upload started the setup: the clock on S6 counts from here. */
  startedAt?: string | null;
  /** When the draft was ready, where the clock stops. */
  readyAt?: string | null;
  /** The server's clock when it answered, to set the phone's against. */
  serverNow?: string | null;
  /** The record PDFs in "File N" order, the order the summary cites them. */
  files: { fileName: string; bucketKey: string; fileSize: number }[];
  stages: { lists: Stage; indexed?: Stage; ai?: Stage; summary: Stage };
  appleHealth: boolean;
  agent: 'ready' | 'deploying';
  draft: string | null;
  verified: boolean;
  running: boolean;
  /** The records came through this setup, not from a folder. */
  fromSetup?: boolean;
}

export type RecordsScreen = 'upload' | 'setting-up' | 'summary' | 'verified';

/**
 * Does this MAIA set up through the setup screens (§6.12)? Until its Patient
 * Summary is verified, unless its records came from a folder (a MAIA set up
 * on a computer before, which finishes in the full MAIA).
 */
export function needsSetupScreens(p: Pick<RecordsProgress, 'verified' | 'files' | 'fromSetup'>): boolean {
  if (p.verified) return false;
  return !!p.fromSetup || !p.files.length;
}

/** S4 Records → S5 Upload (after Continue) → S6 Setting up → S7 Summary. */
export function screenFor(p: RecordsProgress): RecordsScreen {
  if (p.verified) return 'verified';
  if (p.draft) return 'summary';
  if (p.files.length) return 'setting-up';
  return 'upload';
}

// The Health app's menus, in one place: their names change between iOS versions
// (as in the video below, iOS 26).
export const HEALTH_EXPORT_STEPS = ['your picture', 'Health Records', 'Export Health Records to PDF', 'Share', 'Save to Files'];

/** The 35-second video of saving the Apple Health records as a PDF (public/). */
export const APPLE_HEALTH_VIDEO = '/apple-health-export.mp4';

// The same limit as /api/files/upload.
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Why this file can't be uploaded, or null. */
export function uploadProblem(file: { name: string; type: string; size: number }): string | null {
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!pdf) return 'Choose a PDF file: your Apple Health export, or a PDF you made.';
  if (file.size > MAX_UPLOAD_BYTES) return 'This file is over 50 MB, more than MAIA takes for now.';
  return null;
}

/** A running clock: "0:07", "4:15", "1:02:09". */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/** From one ISO time to another (or to now), as a clock; '' when either is missing. */
export function span(from: string | null | undefined, to: string | null | undefined | number): string {
  const a = from ? Date.parse(from) : NaN;
  const b = typeof to === 'number' ? to : to ? Date.parse(to) : NaN;
  return Number.isFinite(a) && Number.isFinite(b) ? clock(b - a) : '';
}

export interface SetupRow { key: string; name: string; status: StageStatus; line: string; time: string }

const ERRORS: Record<string, string> = {
  AGENT_NOT_READY: "Your private AI isn't ready yet.",
  AGENT_NOT_CONFIGURED: "Your private AI couldn't start."
};

/**
 * S6's steps: what was uploaded, the Lists, indexing where it is on, the
 * private AI, and the Patient Summary, each with the step it is on now and
 * its time (running: so far, done: how long it took). `now` is the phone's
 * clock set against the server's.
 */
export function setupRows(p: RecordsProgress, now = Date.now()): SetupRow[] {
  const rows: SetupRow[] = [{ key: 'uploaded', name: 'Uploaded', status: 'done', line: p.files.map((f) => f.fileName).join(', '), time: '' }];
  const timeOf = (s: Stage, status: StageStatus, from = s.at) => (status === 'running' ? span(from, now) : status === 'done' ? span(from, s.doneAt) : '');
  // While the server works through them, the first stage not yet started is the one it's on.
  let next = p.running;
  const order = (s: Stage | undefined): StageStatus | null => {
    if (!s) return null;
    const status: StageStatus = next && s.status === 'pending' ? 'running' : s.status;
    if (s.status !== 'done' && s.status !== 'skipped') next = false;
    return status;
  };

  const lists = p.stages.lists;
  const ls = order(lists) as StageStatus;
  rows.push({
    key: 'lists', name: 'Lists', status: ls, time: timeOf(lists, ls),
    line: ls === 'error' ? "MAIA couldn't read this file."
      : ls === 'running' ? 'Reading your records'
        : ls === 'done' && !p.appleHealth ? 'Not an Apple Health export, so no Lists'
          : ls === 'done' && lists.categories ? `${lists.categories} lists${lists.pages ? ` from ${lists.pages} pages` : ''}` : ''
  });

  const ix = p.stages.indexed;
  const xs = order(ix);
  if (ix && xs) {
    rows.push({
      key: 'indexed', name: 'Indexed', status: xs, time: timeOf(ix, xs),
      line: xs === 'error' ? "It didn't finish." : xs === 'running' ? 'Making your records searchable' : ''
    });
  }

  // The private AI deploys from sign-up on, whatever the other steps do.
  const ai = p.stages.ai;
  if (ai) {
    const model = ai.model || 'your private AI';
    rows.push({
      key: 'ai', name: 'Your private AI', status: ai.status, time: timeOf(ai, ai.status),
      line: ai.status === 'error' ? ERRORS.AGENT_NOT_CONFIGURED
        : ai.status === 'done' ? `${ai.model || 'Ready'}${ai.model ? ', ready' : ''}`
          : ai.phase === 'creating' ? 'Creating it on DigitalOcean'
            : ai.phase === 'starting' ? `Starting ${model}` : `Deploying ${model} on DigitalOcean`
    });
  }

  const sum = p.stages.summary;
  const ss = order(sum) as StageStatus;
  const aiWaits = ai ? ai.status !== 'done' : p.agent !== 'ready';
  const status: StageStatus = ss === 'running' && aiWaits && !sum.phase ? 'waiting' : ss;
  rows.push({
    key: 'summary', name: 'Patient Summary', status,
    time: status === 'waiting' ? '' : timeOf(sum, status, sum.startedAt || sum.at),
    line: status === 'error' ? (ERRORS[sum.error || ''] || "It didn't finish.")
      : status === 'waiting' ? 'Starts when your private AI is ready'
        : status === 'running'
          ? (sum.phase === 'writing' ? `${sum.model || 'Your private AI'} is writing it${sum.pages ? ` from ${sum.pages} pages` : ''}`
            : sum.phase === 'reading' ? 'Reading your records' : 'Starting')
          : status === 'done' ? 'Written' : ''
  });
  return rows;
}

// What compactCitations leaves for File 1: "(p. 96)" or "(p. 12, p. 14)".
const FILE1_PAGES_RE = /\((p\. \d{1,5}(?:, p\. \d{1,5})*)\)/g;

/**
 * A part of the summary as HTML, its citations of the uploaded file as page
 * links, as on the encounter screen: "[File 1 p.96]" shows as "(p. 96)", and
 * "p. 96" opens that page (data-page). Another file's citation stays as
 * written. `render` is markdown-it with html off, so nothing in the summary
 * becomes markup.
 */
export function summaryPartHtml(render: (markdown: string) => string, text: string): string {
  return render(compactCitations(text)).replace(FILE1_PAGES_RE, (_m, pages: string) =>
    `(${pages.replace(/p\. (\d+)/g, (_p, n) => `<a href="#" class="pr-pg" data-page="${n}">p.&nbsp;${n}</a>`)})`);
}

/**
 * Upload one file to /api/files/upload, reporting progress (0–1), then
 * name it to /api/phone-setup/records, which starts the server's stages.
 * The phone checks the file's first page for Apple's export sentence while
 * it uploads, as the computer's setup does, and says so with the file.
 */
export function uploadRecords(file: File, onProgress: (fraction: number) => void): Promise<RecordsProgress> {
  const appleHealth = isAppleHealthExportFile(file).catch(() => false);
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/files/upload');
    xhr.withCredentials = true;
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
    xhr.onerror = () => reject(new Error('The upload stopped. Check your connection and try again.'));
    xhr.onload = async () => {
      let body: { fileInfo?: { bucketKey: string; fileName: string; size: number }; message?: string; error?: string } = {};
      try { body = JSON.parse(xhr.responseText || '{}'); } catch { /* not JSON */ }
      if (xhr.status < 200 || xhr.status >= 300 || !body.fileInfo) {
        reject(new Error(body.message || body.error || 'The upload failed. Try again.'));
        return;
      }
      try {
        const res = await fetch('/api/phone-setup/records', {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            bucketKey: body.fileInfo.bucketKey, fileName: body.fileInfo.fileName, fileSize: body.fileInfo.size,
            isAppleHealth: await appleHealth
          })
        });
        const d = await res.json().catch(() => ({}));
        if (!res.ok || !d.success) throw new Error('MAIA got the file but couldn\'t start. Try again.');
        resolve(d as RecordsProgress);
      } catch (e) {
        reject(e instanceof Error ? e : new Error(String(e)));
      }
    };
    const form = new FormData();
    form.append('file', file);
    xhr.send(form);
  });
}
