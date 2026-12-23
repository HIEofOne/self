/**
 * The invited physician's own record of a patient (Documentation/Phone_First_Setup.md §6.7, as built in v0.14): every conversation their phone shows with that patient, as a PDF made on their phone, with the record pages MAIA cited to them appended, to save in Files.
 *
 * Nothing here goes to MAIA's server: the text is what the phone already
 * shows, and the pages are the ones the physician can already open. jsPDF's
 * built-in fonts cover Latin-1 only, so text goes through toPdfText.
 */
import { jsPDF } from 'jspdf';
import { toPdfText, summaryLines } from './folderPdfs';

/** One line of a conversation: who, when, what. `note` is a status line ("The patient declined this request."). */
export interface RecordEntry {
  at: string | null;
  who: string;
  tag?: string;
  text: string;
  caption?: string;
  ai?: boolean;
  note?: boolean;
}
export interface RecordConversation { startedAt: string | null; entries: RecordEntry[] }
export interface RecordPage { n: number; pdf: ArrayBuffer }
export interface RecordSpec {
  patient: string;
  physician: string;
  host: string;
  savedAt: string;
  conversations: RecordConversation[];
  pages: RecordPage[];
  /** Answers the phone showed once but no longer has (MAIA keeps an answer for an hour). */
  missing: number;
}

const MARGIN = 18;

const when = (iso: string | null | undefined, withDate = true): string => {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const time = d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  return withDate ? `${d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}, ${time}` : time;
};

/** A file name Files accepts: "MAIA record - Pat Doe - 2026-12-15.pdf". */
export const recordFileName = (patient: string, savedAt: string): string => {
  const who = String(patient || 'patient').replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60) || 'patient';
  return `MAIA record - ${who} - ${String(savedAt).slice(0, 10)}.pdf`;
};

/** The conversations as text pages. */
const textPart = (spec: RecordSpec): jsPDF => {
  const doc = new jsPDF({ unit: 'mm', format: 'letter' });
  doc.setProperties({ title: toPdfText(`MAIA record: ${spec.patient}`), creator: 'MAIA', subject: 'A physician\'s record of what they saw in MAIA' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const maxW = pageW - MARGIN * 2;
  const bottom = pageH - 20;
  let y = 22;
  const room = (h: number) => { if (y + h > bottom) { doc.addPage(); y = 22; } };
  const para = (text: string, x: number, width: number, size: number, step: number) => {
    doc.setFontSize(size);
    for (const part of doc.splitTextToSize(toPdfText(text), width) as string[]) {
      room(step);
      doc.text(part, x, y);
      y += step;
    }
  };
  const gray = (on: boolean) => doc.setTextColor(on ? 95 : 0, on ? 95 : 0, on ? 95 : 0);

  doc.setFont('helvetica', 'bold');
  para(`MAIA record: ${spec.patient}`, MARGIN, maxW, 16, 8);
  doc.setFont('helvetica', 'normal');
  gray(true);
  para(`Kept by ${spec.physician}. Saved from ${spec.host} on ${when(spec.savedAt)}.`, MARGIN, maxW, 10, 5);
  y += 1;
  // Three questions to ask (Phone_First_Setup.md §6.11): only the sets their phone showed; one their kept screen dropped is not here.
  const suggested = spec.conversations.some((c) => c.entries.some((e) => e.tag?.startsWith('3 questions to ask')));
  para(`What ${spec.physician} saw in MAIA with ${spec.patient}: what was said aloud, typed, asked and answered, as their phone showed it`
    + (suggested ? ', and each set of 3 questions to ask that their phone showed them. ' : '. ')
    + 'Answers marked "written by AI" were written by a model from the patient\'s records; check them against the records. '
    + (spec.pages.length ? `The record pages MAIA cited follow the conversations (${spec.pages.length}).` : 'No record pages were cited with real names.'),
  MARGIN, maxW, 9, 4.5);
  if (spec.missing) {
    y += 1;
    para(`${spec.missing === 1 ? 'One answer' : `${spec.missing} answers`} shown earlier ${spec.missing === 1 ? 'is' : 'are'} not in this record: MAIA keeps an answer for an hour, and this phone no longer had ${spec.missing === 1 ? 'it' : 'them'}.`, MARGIN, maxW, 9, 4.5);
  }
  gray(false);
  y += 3;
  doc.setDrawColor(200, 200, 200);
  doc.line(MARGIN, y, pageW - MARGIN, y);
  y += 7;

  spec.conversations.forEach((c, i) => {
    room(14);
    doc.setFont('helvetica', 'bold');
    para(`Conversation ${i + 1}${c.startedAt ? ` · ${when(c.startedAt)}` : ''}`, MARGIN, maxW, 12, 6);
    doc.setFont('helvetica', 'normal');
    y += 1;
    for (const e of c.entries) {
      if (e.note) {
        gray(true);
        para(e.text, MARGIN + 4, maxW - 4, 9, 4.5);
        gray(false);
        y += 1.5;
        continue;
      }
      room(10);
      doc.setFont('helvetica', 'bold');
      para(`${e.who}${e.tag ? ` · ${e.tag}` : ''}${e.at ? ` · ${when(e.at, false)}` : ''}`, MARGIN, maxW, 9.5, 4.8);
      doc.setFont('helvetica', 'normal');
      for (const l of summaryLines(e.text)) {
        if (l.kind === 'blank') { y += 1.5; continue; }
        if (l.kind === 'heading') { doc.setFont('helvetica', 'bold'); para(l.text, MARGIN + 4, maxW - 4, 10, 5); doc.setFont('helvetica', 'normal'); continue; }
        if (l.kind === 'bullet') {
          const x = MARGIN + 6 + (l.indent || 0) * 5;
          room(5);
          doc.setFontSize(10);
          doc.text('-', x, y);
          para(l.text, x + 4, maxW - (x + 4 - MARGIN), 10, 5);
          continue;
        }
        para(l.text, MARGIN + 4, maxW - 4, 10, 5);
      }
      if (e.caption) { gray(true); para(e.caption, MARGIN + 4, maxW - 4, 8.5, 4.2); gray(false); }
      y += 3;
    }
    y += 3;
  });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFontSize(8);
    doc.setTextColor(130, 130, 130);
    doc.text(toPdfText(`MAIA record: ${spec.patient} · kept by ${spec.physician} · saved ${String(spec.savedAt).slice(0, 10)}`), MARGIN, pageH - 10);
    doc.text(`Page ${i} of ${pages}`, pageW - MARGIN, pageH - 10, { align: 'right' });
  }
  doc.setTextColor(0, 0, 0);
  return doc;
};

/**
 * The record as one PDF: the conversations, then each cited page with a
 * line over it saying which page of the patient's records it is.
 */
export async function recordPdf(spec: RecordSpec): Promise<Blob> {
  const text = textPart(spec).output('arraybuffer');
  if (!spec.pages.length) return new Blob([text], { type: 'application/pdf' });
  const { PDFDocument, StandardFonts, rgb } = await import('pdf-lib');
  const out = await PDFDocument.load(text);
  const font = await out.embedFont(StandardFonts.Helvetica);
  for (const p of spec.pages) {
    try {
      const src = await PDFDocument.load(p.pdf);
      const [page] = await out.copyPages(src, [0]);
      const { height } = page.getSize();
      page.drawText(toPdfText(`Cited page ${p.n} of ${spec.patient}'s records, as MAIA showed it to ${spec.physician}`), {
        x: 24, y: height - 14, size: 8, font, color: rgb(0.35, 0.35, 0.35)
      });
      out.addPage(page);
    } catch { /* a page that won't load is left out */ }
  }
  const bytes = await out.save();
  return new Blob([bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer], { type: 'application/pdf' });
}
