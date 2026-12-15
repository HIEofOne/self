/**
 * Saving the patient's QR code as an image (src/utils/qrImage.ts): named with the patient's name and MAIA ID, the share sheet where it takes files, else a download; the tap is never made to wait.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { dataUrlToFile, saveImage, onAppleMobile, qrLabelLines, labelledQr } from '../src/utils/qrImage';

const PNG = 'data:image/png;base64,iVBORw0KGgo='; // the PNG signature's first bytes

/** A document with just what a download needs, recording the link it clicked. */
const fakeDocument = () => {
  const clicked: { href: string; download: string }[] = [];
  vi.stubGlobal('document', {
    body: { appendChild: () => {} },
    createElement: () => {
      const a = { href: '', download: '', rel: '', click() { clicked.push({ href: a.href, download: a.download }); }, remove() {} };
      return a;
    }
  });
  return clicked;
};

afterEach(() => vi.unstubAllGlobals());

describe('the QR code as an image', () => {
  it('becomes a file at once, with its type and bytes', async () => {
    const f = dataUrlToFile(PNG, 'MAIA QR code.png');
    expect(f.name).toBe('MAIA QR code.png');
    expect(f.type).toBe('image/png');
    expect([...new Uint8Array(await f.arrayBuffer())].slice(0, 4)).toEqual([0x89, 0x50, 0x4e, 0x47]);
    expect(() => dataUrlToFile('https://example.com/x.png', 'x.png')).toThrow();
  });

  it('opens the share sheet where it takes files (an iPhone: Save Image)', async () => {
    const shared: File[][] = [];
    vi.stubGlobal('navigator', { userAgent: 'iPhone', canShare: () => true, share: async (d: { files: File[] }) => { shared.push(d.files); } });
    const clicked = fakeDocument();
    expect(await saveImage(PNG, 'MAIA QR code.png')).toBe('shared');
    expect(shared[0][0].name).toBe('MAIA QR code.png');
    expect(clicked).toHaveLength(0);
  });

  it('closing the sheet saves nothing; a sheet that fails, or none, downloads it', async () => {
    const clicked = fakeDocument();
    vi.stubGlobal('navigator', { userAgent: 'iPhone', canShare: () => true, share: async () => { throw Object.assign(new Error('closed'), { name: 'AbortError' }); } });
    expect(await saveImage(PNG, 'q.png')).toBe('cancelled');
    vi.stubGlobal('navigator', { userAgent: 'iPhone', canShare: () => true, share: async () => { throw new Error('NotAllowedError'); } });
    expect(await saveImage(PNG, 'q.png')).toBe('downloaded');
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (X11; Linux x86_64)' });
    expect(await saveImage(PNG, 'q.png')).toBe('downloaded');
    expect(clicked).toEqual([{ href: PNG, download: 'q.png' }, { href: PNG, download: 'q.png' }]);
  });

  it('is named: the patient as the summary names them, and their MAIA ID', () => {
    expect(qrLabelLines({ name: 'Pat Doe', id: 'robin42' })).toEqual(['Pat Doe', 'MAIA ID: robin42']);
    // No name in the summary yet: still whose MAIA it is.
    expect(qrLabelLines({ name: '', id: 'robin42' })).toEqual(['MAIA', 'MAIA ID: robin42']);
    expect(qrLabelLines({ name: null, id: 'robin42' })).toEqual(['MAIA', 'MAIA ID: robin42']);
  });

  it('is never saved without a MAIA ID to name it', async () => {
    expect(await labelledQr(PNG, { name: 'Pat Doe', id: '' })).toBe('');
    expect(await labelledQr(PNG, { name: 'Pat Doe', id: null })).toBe('');
  });

  it('knows an iPhone or iPad, which says it is a Mac but has touch', () => {
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 27_0 like Mac OS X)', maxTouchPoints: 5 });
    expect(onAppleMobile()).toBe(true);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 5 });
    expect(onAppleMobile()).toBe(true);
    vi.stubGlobal('navigator', { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', maxTouchPoints: 0 });
    expect(onAppleMobile()).toBe(false);
  });
});
