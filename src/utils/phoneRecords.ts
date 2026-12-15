/**
 * The phone's records setup (Documentation/Phone_First_Setup.md, phase B): which screen to show from the server's progress, the upload with its progress, and the words for each stage.
 */

export type StageStatus = 'pending' | 'running' | 'waiting' | 'done' | 'skipped' | 'error';

export interface Stage { status: StageStatus; at: string | null; error: string | null }

/** GET /api/phone-setup/records (server/phone-records.js). */
export interface RecordsProgress {
  files: { fileName: string; fileSize: number }[];
  stages: { lists: Stage; indexed?: Stage; summary: Stage };
  appleHealth: boolean;
  agent: 'ready' | 'deploying';
  draft: string | null;
  verified: boolean;
  running: boolean;
}

export type RecordsScreen = 'records' | 'upload' | 'setting-up' | 'summary' | 'verified';

/** S4 Records → S5 Upload (after Continue) → S6 Setting up → S7 Summary. */
export function screenFor(p: RecordsProgress, continued: boolean): RecordsScreen {
  if (p.verified) return 'verified';
  if (p.draft) return 'summary';
  if (p.files.length) return 'setting-up';
  return continued ? 'upload' : 'records';
}

// The Health app's menus, in one place: their names change between iOS versions.
export const HEALTH_EXPORT_STEPS = ['Health Records', 'All Records', 'Export PDF', 'Save to Files'];

// The same limit as /api/files/upload.
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/** Why this file can't be uploaded, or null. */
export function uploadProblem(file: { name: string; type: string; size: number }): string | null {
  const pdf = file.type === 'application/pdf' || /\.pdf$/i.test(file.name);
  if (!pdf) return 'Choose the PDF you saved from the Health app.';
  if (file.size > MAX_UPLOAD_BYTES) return 'This file is over 50 MB, more than MAIA takes for now.';
  return null;
}

/** "under a minute", "1 min", "4 min" since an ISO time. */
export function elapsed(at: string | null, now = Date.now()): string {
  const t = at ? Date.parse(at) : NaN;
  if (!Number.isFinite(t)) return '';
  const min = Math.floor(Math.max(0, now - t) / 60000);
  return min < 1 ? 'under a minute' : `${min} min`;
}

/** The line under a stage on S6. */
export function stageLine(key: 'lists' | 'indexed' | 'summary', s: Stage, p: Pick<RecordsProgress, 'appleHealth'>, now = Date.now()): string {
  const time = elapsed(s.at, now);
  if (s.status === 'error') {
    if (key === 'lists') return "MAIA couldn't read this file.";
    if (s.error === 'AGENT_NOT_READY') return "Your private AI isn't ready yet.";
    if (s.error === 'AGENT_NOT_CONFIGURED') return "Your private AI couldn't start.";
    return "It didn't finish.";
  }
  if (s.status === 'waiting') return `Waiting for your private AI${time ? `, ${time}` : ''}`;
  if (s.status === 'running') return time ? `Working, ${time}` : 'Working';
  if (s.status === 'done' && key === 'lists' && !p.appleHealth) return 'Not an Apple Health export, so no Lists';
  return '';
}

/**
 * Upload one file to /api/files/upload, reporting progress (0–1), then
 * name it to /api/phone-setup/records, which starts the server's stages.
 */
export function uploadRecords(file: File, onProgress: (fraction: number) => void): Promise<RecordsProgress> {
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
          body: JSON.stringify({ bucketKey: body.fileInfo.bucketKey, fileName: body.fileInfo.fileName, fileSize: body.fileInfo.size })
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
