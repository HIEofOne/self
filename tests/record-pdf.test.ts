/**
 * The invited physician's record of a patient as a PDF (src/utils/recordPdf.ts): the conversations as their phone showed them, the cited pages appended after, and a file name Files accepts.
 */
import { describe, it, expect } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { recordPdf, recordFileName, type RecordSpec } from '../src/utils/recordPdf';

const onePage = async (label: string) => {
  const d = await PDFDocument.create();
  d.addPage([612, 792]).drawText(label, { x: 50, y: 700, size: 12 });
  const bytes = await d.save();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
};

const spec = (over: Partial<RecordSpec> = {}): RecordSpec => ({
  patient: 'Robin Sample',
  physician: 'Dr. Lee Park',
  host: 'maia.example',
  savedAt: '2026-12-15T18:00:00.000Z',
  conversations: [{
    startedAt: '2026-12-15T17:00:00.000Z',
    entries: [
      { at: '2026-12-15T17:00:00.000Z', who: 'Dr. Lee Park', tag: 'physician, said aloud to MAIA', text: 'What else should I be asking about?' },
      { at: '2026-12-15T17:00:20.000Z', who: 'MAIA', tag: 'written by AI', text: '## Worth asking\n- Thyroid follow-up (p. 2)\n- Blood pressure at home', caption: 'Real names', ai: true },
      { at: null, who: '', text: 'The patient shared this answer.', note: true }
    ]
  }],
  pages: [],
  missing: 0,
  ...over
});

describe('the physician\'s record', () => {
  it('is a PDF of the conversations, titled for the patient', async () => {
    const blob = await recordPdf(spec());
    expect(blob.type).toBe('application/pdf');
    const doc = await PDFDocument.load(await blob.arrayBuffer());
    expect(doc.getPageCount()).toBe(1);
    expect(doc.getTitle()).toBe('MAIA record: Robin Sample');
  });

  it('has the cited pages after the conversations, one each, and leaves out a page that will not load', async () => {
    const pages = [{ n: 2, pdf: await onePage('page 2') }, { n: 9, pdf: new ArrayBuffer(8) }, { n: 12, pdf: await onePage('page 12') }];
    const blob = await recordPdf(spec({ pages, missing: 2 }));
    const doc = await PDFDocument.load(await blob.arrayBuffer());
    expect(doc.getPageCount()).toBe(3);
    expect(doc.getPage(1).getSize()).toEqual({ width: 612, height: 792 });
  });

  it('runs onto more pages when the conversations are long', async () => {
    const entries = Array.from({ length: 80 }, (_, i) => ({ at: null, who: 'MAIA', text: `Answer ${i}: ${'words '.repeat(40)}` }));
    const doc = await PDFDocument.load(await (await recordPdf(spec({ conversations: [{ startedAt: null, entries }] }))).arrayBuffer());
    expect(doc.getPageCount()).toBeGreaterThan(3);
  });

  it('is named so Files takes it', () => {
    expect(recordFileName('Robin Sample', '2026-12-15T18:00:00.000Z')).toBe('MAIA record - Robin Sample - 2026-12-15.pdf');
    expect(recordFileName('A/B: "C"?', '2026-12-15')).toBe('MAIA record - A B C - 2026-12-15.pdf');
    expect(recordFileName('', '2026-12-15')).toBe('MAIA record - patient - 2026-12-15.pdf');
  });
});
