/**
 * Cache-Control policy for files served out of dist/.
 *
 * Only /assets/* filenames are content-hashed by Vite, so only they may be
 * cached long-term. Everything else in dist/ is copied verbatim from
 * public/ under a NEVER-CHANGING name (about.html, faq.html,
 * pdf.worker.min.js, the posted PDFs, welcome-video.mp4, wizard slides…).
 * The old blanket 1-year TTL let browsers and the Cloudflare edge serve
 * year-old copies of those after a deploy — a version-mismatched
 * pdf.worker.min.js paired with an upgraded pdfjs-dist being the worst
 * case (silently broken PDF parsing).
 *
 *   /assets/*       → 1 year, immutable (content-hashed names can't go stale)
 *   *.html          → no-cache (documents must track the deploy; index.html
 *                     references hashed chunk names that change every build)
 *   everything else → 5 minutes + must-revalidate (bounded staleness for
 *                     unhashed media/PDFs/workers, still cache-friendly)
 */
export function staticCacheControl(filePath) {
  const p = String(filePath).replace(/\\/g, '/');
  if (p.includes('/assets/')) return 'public, max-age=31536000, immutable';
  if (p.endsWith('.html')) return 'no-cache';
  return 'public, max-age=300, must-revalidate';
}

// When this server started, to the second. A deploy always starts later
// than the build it replaces.
const STARTED_MS = Math.floor(Date.now() / 1000) * 1000;

/**
 * Validators for an unhashed dist/ file (index.html above all).
 *
 * Every DigitalOcean build stamps the files with the same date (1980), and
 * the edge drops ETags, so a browser revalidating index.html with
 * If-Modified-Since got 304 Not Modified after every deploy and kept the old
 * page, with its old bundle from the cache. Reload brought the same page
 * back. Express's own ETag (size and date) didn't help either: each build's
 * index.html names hashes of the same length, so its size doesn't change.
 *
 * So these files carry the later of their date and this server's start as
 * Last-Modified, and an ETag that includes it. A restart with the same
 * files costs one full fetch; a deploy can no longer look unchanged.
 */
export function revalidationHeaders(stat, startedMs = STARTED_MS) {
  const fileMs = Math.floor((stat.mtimeMs ?? stat.mtime.getTime()) / 1000) * 1000;
  const ms = Math.max(fileMs, startedMs);
  return {
    'Last-Modified': new Date(ms).toUTCString(),
    ETag: `W/"${stat.size.toString(16)}-${ms.toString(16)}"`,
  };
}

/** True for a file whose name changes with its content (Vite's /assets/). */
export function isContentHashed(filePath) {
  return String(filePath).replace(/\\/g, '/').includes('/assets/');
}
