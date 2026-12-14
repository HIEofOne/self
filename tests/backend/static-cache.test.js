/**
 * Cache policy for dist/ files: only content-hashed /assets/ may cache
 * long-term. Unhashed public/ files (never-changing names) previously
 * shipped with a 1-year TTL and could be served a year stale by browsers
 * and the CDN edge after a deploy. Their validators also change with each
 * deploy, or a browser revalidating index.html keeps the old page.
 */
import { describe, it, expect } from 'vitest';
import { staticCacheControl, revalidationHeaders, isContentHashed } from '../../server/utils/static-cache.js';

describe('staticCacheControl', () => {
  it('content-hashed assets cache for a year, immutable', () => {
    expect(staticCacheControl('/app/dist/assets/index-CCu4khzt.js'))
      .toBe('public, max-age=31536000, immutable');
    expect(staticCacheControl('/app/dist/assets/index-D7zu5ZVe.css'))
      .toBe('public, max-age=31536000, immutable');
  });

  it('every .html revalidates (index.html references per-build chunk hashes)', () => {
    expect(staticCacheControl('/app/dist/index.html')).toBe('no-cache');
    expect(staticCacheControl('/app/dist/page.html')).toBe('no-cache');
    expect(staticCacheControl('/app/dist/User_Guide.html')).toBe('no-cache');
  });

  it('unhashed public/ files get a short, revalidating TTL', () => {
    expect(staticCacheControl('/app/dist/pdf.worker.min.js'))
      .toBe('public, max-age=300, must-revalidate');
    expect(staticCacheControl('/app/dist/MAIA_Request_Security_Privacy_Design.pdf'))
      .toBe('public, max-age=300, must-revalidate');
    expect(staticCacheControl('/app/dist/welcome-video.mp4'))
      .toBe('public, max-age=300, must-revalidate');
    expect(staticCacheControl('/app/dist/favicon.ico'))
      .toBe('public, max-age=300, must-revalidate');
  });

  it('handles Windows-style separators', () => {
    expect(staticCacheControl('C:\\app\\dist\\assets\\index-abc.js'))
      .toBe('public, max-age=31536000, immutable');
    expect(staticCacheControl('C:\\app\\dist\\about.html')).toBe('no-cache');
  });
});

describe('revalidationHeaders', () => {
  // DigitalOcean stamps every build's files with this date.
  const STAMP_1980 = new Date('1980-01-01T00:00:01Z');
  const started = Date.parse('2026-12-14T18:00:00Z');

  it('a file dated 1980 carries the server start, not 1980', () => {
    const h = revalidationHeaders({ mtime: STAMP_1980, mtimeMs: STAMP_1980.getTime(), size: 414 }, started);
    expect(h['Last-Modified']).toBe('Mon, 14 Dec 2026 18:00:00 GMT');
    expect(h.ETag).toBe(`W/"19e-${started.toString(16)}"`);
  });

  it('a later deploy of a same-size index.html looks modified', () => {
    const file = { mtime: STAMP_1980, mtimeMs: STAMP_1980.getTime(), size: 414 };
    const before = revalidationHeaders(file, started);
    const after = revalidationHeaders(file, started + 3_600_000);
    expect(Date.parse(after['Last-Modified'])).toBeGreaterThan(Date.parse(before['Last-Modified']));
    expect(after.ETag).not.toBe(before.ETag);
  });

  it('a file newer than the start keeps its own date', () => {
    const later = new Date(started + 5_500);
    const h = revalidationHeaders({ mtime: later, mtimeMs: later.getTime(), size: 10 }, started);
    expect(h['Last-Modified']).toBe('Mon, 14 Dec 2026 18:00:05 GMT');
  });
});

describe('isContentHashed', () => {
  it('only /assets/ names change with their content', () => {
    expect(isContentHashed('/app/dist/assets/index-B6s7VXqj.js')).toBe(true);
    expect(isContentHashed('C:\\app\\dist\\assets\\index-abc.css')).toBe(true);
    expect(isContentHashed('/app/dist/index.html')).toBe(false);
    expect(isContentHashed('/app/dist/pdf.worker.min.js')).toBe(false);
  });
});
