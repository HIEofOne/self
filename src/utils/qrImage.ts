/**
 * Saving the patient's QR code as an image (Phone_First_Setup.md §6.6, S9): on an iPhone the share sheet's Save Image puts it in Photos, where Wallet can make a pass of it; elsewhere it downloads.
 */

/** An iPhone, iPod or iPad (iPadOS says it is a Mac, but has touch). */
export const onAppleMobile = (): boolean => {
  if (typeof navigator === 'undefined') return false;
  if (/iPhone|iPad|iPod/.test(navigator.userAgent)) return true;
  return /Macintosh/.test(navigator.userAgent) && (navigator.maxTouchPoints || 0) > 1;
};

/** A `data:` URL as a File, without awaiting anything, so a tap's permission to share is kept. */
export function dataUrlToFile(dataUrl: string, name: string): File {
  const m = /^data:([^;,]+)(;base64)?,(.*)$/s.exec(dataUrl);
  if (!m) throw new Error('Not a data URL');
  const type = m[1];
  const raw = m[2] ? atob(m[3]) : decodeURIComponent(m[3]);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return new File([bytes], name, { type });
}

/**
 * Save the image from a tap: the share sheet where it takes files (an
 * iPhone's offers Save Image), else a download. Call it straight from the
 * click handler, with the image already made.
 */
export async function saveImage(dataUrl: string, name: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const file = dataUrlToFile(dataUrl, name);
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  if (nav && typeof nav.share === 'function' && typeof nav.canShare === 'function' && nav.canShare({ files: [file] })) {
    try {
      await nav.share({ files: [file] });
      return 'shared';
    } catch (e) {
      // Closing the sheet is not an error; anything else falls back to a download.
      if ((e as Error)?.name === 'AbortError') return 'cancelled';
    }
  }
  const a = document.createElement('a');
  a.href = dataUrl;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  return 'downloaded';
}

/** The two lines under the code: the patient's name (or "MAIA" without one) and their MAIA ID. */
export function qrLabelLines(label: { name?: string | null; id?: string | null }): string[] {
  const name = String(label.name || '').trim();
  const id = String(label.id || '').trim();
  return [name || 'MAIA', ...(id ? [`MAIA ID: ${id}`] : [])];
}

const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

/**
 * The QR code with "MAIA" over it and the patient's name and MAIA ID under
 * it, on white, so the photo says what and whose code it is, and Wallet has
 * a name to suggest (whether it uses the heading is untried: open issue 20). Returns ''
 * when it can't be labelled (or has no MAIA ID): an unlabelled code is never
 * saved. The one-time invitation link is not made this way and stays unnamed.
 */
export async function labelledQr(qrDataUrl: string, label: { name?: string | null; id?: string | null }): Promise<string> {
  if (!String(label.id || '').trim()) return '';
  try {
    const img = new Image();
    img.src = qrDataUrl;
    await img.decode();
    const pad = 48;
    // The heading's band above the code.
    const head = 120;
    const size = img.naturalWidth;
    const [first, second] = qrLabelLines(label);
    const canvas = document.createElement('canvas');
    canvas.width = size + pad * 2;
    canvas.height = head + size + pad * 2 + 120;
    const g = canvas.getContext('2d');
    if (!g) return '';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, canvas.width, canvas.height);
    g.drawImage(img, pad, head + pad);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillStyle = '#1565c0';
    g.font = `800 64px ${FONT}`;
    g.fillText('MAIA', canvas.width / 2, pad + 26);
    g.fillStyle = '#555';
    g.font = `400 28px ${FONT}`;
    g.fillText('Scan to ask my MAIA', canvas.width / 2, pad + 84);
    g.fillStyle = '#111';
    // Shrink a long name until it fits the width.
    const fit = (text: string, weight: number, px: number) => {
      for (; px > 16; px -= 2) {
        g.font = `${weight} ${px}px ${FONT}`;
        if (g.measureText(text).width <= canvas.width - pad * 2) return;
      }
    };
    fit(first, 700, 46);
    g.fillText(first, canvas.width / 2, head + size + pad + 40);
    g.fillStyle = '#444';
    fit(second, 400, 34);
    g.fillText(second, canvas.width / 2, head + size + pad + 96);
    return canvas.toDataURL('image/png');
  } catch {
    return '';
  }
}
