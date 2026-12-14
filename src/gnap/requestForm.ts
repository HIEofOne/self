/**
 * What the request pages share: the form's choices (a subset of the policy
 * vocabulary, §10.3) and how an answer is shown.
 */
import { RECORD_CATEGORIES, VERIFIED_DOCUMENTS } from '../utils/policyCards';

export const WHAT = [
  { value: 'patient-summary', label: 'Their Patient Summary' },
  { value: 'meds-allergies', label: 'Their current medications and allergies' },
  { value: 'notification-only', label: "Just let them know I'd like to be in touch" }
];
export const WHY = [
  { value: 'clinical', label: 'Clinical care' },
  { value: 'peer-support', label: 'Peer support' },
  { value: 'research', label: 'Research' },
  { value: 'public-health', label: 'Public health' }
];
export const whatLabel = (v: string) => ({
  'patient-summary': 'their Patient Summary', 'meds-allergies': 'their current medications and allergies',
  'notification-only': 'a note that you would like to be in touch'
} as Record<string, string>)[v] || v;

/** What a request that names record categories can ask for, in the order sentences list them (the vocabulary's twin in policyCards.ts). */
export const DATATYPES = [...RECORD_CATEGORIES, ...VERIFIED_DOCUMENTS].map(({ key, label }) => ({ value: key, label }));
const listWords = (words: string[]) => (words.length <= 1 ? (words[0] || '') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);
/** 'an answer from Lab Results since 2025-01-01', as the server words it (requestWords). */
export const draftWords = (d: { action: string; datatypes: string[]; period?: { start?: string; end?: string } }) => {
  const names = DATATYPES.filter((x) => d.datatypes.includes(x.value)).map((x) => x.label);
  const p = d.period;
  const period = !p || (!p.start && !p.end) ? '' : p.start && p.end ? ` from ${p.start} to ${p.end}` : p.start ? ` since ${p.start}` : ` up to ${p.end}`;
  return `${d.action === 'ask' ? 'an answer from ' : ''}${listWords(names)}${period}`;
};

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

/**
 * The summary's citations of the source file ("[File 1 p.96]", or several pages
 * in one bracket) as the phones show them: "(p. 96)", a page they can open.
 * Another file's citations stay as written: the phones open File 1 only.
 */
export const compactCitations = (text: string) => (text || '').replace(/\s*\[(File 1\b[^\]]*)\]/g, (m, inner: string) => {
  const pages = [...inner.matchAll(/\bp\.\s?(\d{1,5})\b/g)].map((x) => x[1]);
  if (!pages.length || /File\s+(?!1\b)\d+/.test(inner)) return m;
  return ` (${pages.map((n) => `p. ${n}`).join(', ')})`;
});

/** The summary is Markdown-ish text. Escape everything first, then allow
 *  bold and headings only: nothing from an answer is ever markup. */
export const answerToHtml = (text: string) => escapeHtml(text || '')
  .replace(/^#{1,4}\s+(.+)$/gm, '<strong>$1</strong>')
  .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');

/** Adding a document (§10.12, D15): what it is, and the files accepted. */
export const DOCUMENT_KINDS = [
  { value: 'radiology-report', label: 'Radiology report' },
  { value: 'lab-report', label: 'Lab report' },
  { value: 'visit-note', label: 'Visit note' },
  { value: 'discharge-summary', label: 'Discharge summary' },
  { value: 'imaging', label: 'Image' },
  { value: 'other', label: 'Other document' }
];
export const DOCUMENT_TYPES: Record<string, string> = {
  'application/pdf': 'PDF', 'image/jpeg': 'JPEG image', 'image/png': 'PNG image', 'text/plain': 'text file'
};
export const DOCUMENT_ACCEPT = '.pdf,.jpg,.jpeg,.png,.txt,application/pdf,image/jpeg,image/png,text/plain';
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
