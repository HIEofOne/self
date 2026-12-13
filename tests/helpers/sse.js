/**
 * Test helper: open a Server-Sent Events stream over HTTP and collect its events (heartbeats and retry lines left out).
 */
import http from 'http';

/** Open an event stream and collect its events; `until` waits for one that matches. */
export const openStream = (url, headers = {}) => new Promise((resolve, reject) => {
  const events = [];
  const req = http.get(url, { headers: { Accept: 'text/event-stream', ...headers } }, (res) => {
    let buf = '';
    const waiters = [];
    res.setEncoding('utf8');
    res.on('data', (chunk) => {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const block = buf.slice(0, i);
        buf = buf.slice(i + 2);
        const ev = { event: 'message', data: '' };
        for (const line of block.split('\n')) {
          if (line.startsWith('event: ')) ev.event = line.slice(7);
          else if (line.startsWith('data: ')) ev.data += line.slice(6);
        }
        if (block.split('\n').every((l) => l.startsWith(':') || l.startsWith('retry:'))) continue;
        events.push(ev);
        for (const w of [...waiters]) if (w.pred(ev)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(ev); }
      }
    });
    const until = (pred, ms = 2000) => {
      const found = events.find(pred);
      if (found) return Promise.resolve(found);
      return new Promise((res2, rej2) => {
        const w = { pred, resolve: (ev) => { clearTimeout(t); res2(ev); } };
        const t = setTimeout(() => { waiters.splice(waiters.indexOf(w), 1); rej2(new Error('no such event')); }, ms);
        waiters.push(w);
      });
    };
    resolve({ status: res.statusCode, headers: res.headers, events, until, close: () => req.destroy() });
  });
  req.on('error', (e) => { if (e.code !== 'ECONNRESET') reject(e); });
});
