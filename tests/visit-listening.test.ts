/**
 * Listening to the visit on one device (src/speech/visitListening.ts): it goes on by itself after an interruption, never after a stop, only in the visit's conversation, and a tap on Stop always wins.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

type Events = { ended?: (r: string) => void; statements?: (i: unknown[]) => void; alive?: () => void };
const mics: FakeMic[] = [];
let openFails: unknown = null;
let running = true;
class FakeMic {
  events: Events = {}; canceled = false; url = '';
  constructor() { mics.push(this); }
  get running() { return running; }
  async open() { if (openFails) throw openFails; }
  on(e: Events) { this.events = e; }
  async start(url: string) { this.url = url; }
  stop() { this.events.ended?.('stopped'); }
  lose() { this.events.ended?.('lost'); }
  cancel() { this.canceled = true; }
}
vi.mock('../src/speech/listener', () => ({ Listener: FakeMic }));

const calls: { op: string; thread: string; body: Record<string, unknown> }[] = [];
let answer: (op: string) => { status: number; body: unknown };
const g = globalThis as unknown as Record<string, unknown>;
let mod: typeof import('../src/speech/visitListening');
let n = 0;

const T = { userId: 'pat01', thread: 'visit-thread-1', who: 'Dr. Ana Ruiz' };
const visit = (over = {}) => ({ thread: T.thread, physicianName: T.who, openedAt: '2026-12-13T15:00:00.000Z', listening: 'on' as const, device: mod.DEVICE, ...over });
const ops = () => calls.map((c) => c.op);
const of = (op: string) => calls.filter((c) => c.op === op);
const ms = (t: number) => vi.advanceTimersByTimeAsync(t);

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  mics.length = 0; calls.length = 0; openFails = null; running = true; n = 0;
  answer = (op) => ({ status: 200, body: op === 'listen' ? { success: true, session: `s${++n}`, url: 'wss://speech', beatMs: 20000 } : { success: true } });
  const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } }; };
  g.localStorage = store(); g.sessionStorage = store();
  g.fetch = vi.fn(async (url: string, init: { body: string }) => {
    const [, thread, op] = /encounters\/([^/]+)\/([a-z]+)\?/.exec(url)!;
    calls.push({ op, thread, body: JSON.parse(init.body) });
    const a = answer(op);
    return { ok: a.status < 400, status: a.status, json: async () => a.body };
  });
  mod = await import('../src/speech/visitListening');
});
afterEach(() => { vi.useRealTimers(); for (const k of ['fetch', 'localStorage', 'sessionStorage']) delete g[k]; });

const listens = () => mod.startListening({ ...T }, mod.openMic());

describe('interrupted', () => {
  it('goes on by itself in the same conversation, naming this device and its own last session', async () => {
    expect(await listens()).toBe(true);
    mics[0].events.ended!('lost');
    expect(mod.hear).toMatchObject({ session: '', paused: true, thread: T.thread });
    await ms(1000);
    expect(of('stop')[0].body).toMatchObject({ session: 's1', reason: 'lost' });
    expect(of('listen')[1]).toMatchObject({ thread: T.thread, body: { resume: true, device: mod.DEVICE, was: 's1' } });
    expect(mod.hear).toMatchObject({ session: 's2', paused: false });
  });

  it('keeps trying while the connection or the microphone is gone', async () => {
    await listens();
    openFails = new DOMException('busy', 'NotReadableError');
    mics[0].events.ended!('error');
    await ms(9000);
    expect(mod.hear).toMatchObject({ session: '', paused: true, needsTap: false });
    openFails = null;
    await ms(20000);
    expect(mod.hear.session).toBe('s2');
  });

  it('asks for a tap only when the browser wants one; the next tap starts it', async () => {
    await listens();
    running = false;
    mics[0].events.ended!('lost');
    await ms(1000);
    expect(mod.hear).toMatchObject({ paused: true, needsTap: true });
    expect(of('listen')).toHaveLength(1); // no session was made for a microphone that couldn't start
    running = true;
    mod.goOnNow();
    await ms(10);
    expect(mod.hear).toMatchObject({ session: 's2', paused: false, needsTap: false });
  });

  it('gives up when MAIA says the visit no longer wants it, or another device is listening', async () => {
    await listens();
    answer = (op) => (op === 'listen' ? { status: 409, body: { success: false, error: 'NOT_WANTED' } } : { status: 200, body: { success: true } });
    mics[0].events.ended!('lost');
    await ms(1000);
    expect(mod.hear).toMatchObject({ session: '', paused: false });
    expect(mod.hear.error).toContain('Listening stopped');
    const before = of('listen').length;
    await ms(60000);
    expect(of('listen')).toHaveLength(before);
  });
});

describe('stopped', () => {
  it('never goes on by itself, and MAIA hears it was a stop', async () => {
    await listens();
    await mod.stopListening();
    await ms(60000);
    expect(of('stop').every((c) => c.body.reason === 'stopped')).toBe(true);
    expect(of('listen')).toHaveLength(1);
    expect(mod.hear).toMatchObject({ session: '', paused: false });
  });

  it('a visit that ends just after listening started is asked about again, and the microphone goes off', async () => {
    let now: ReturnType<typeof visit> | null = visit();
    const off = mod.onListeningChange(() => mod.followVisit('pat01', now));
    await listens();
    await ms(3000);
    now = null; // the guest signed out
    mod.followVisit('pat01', now);
    expect(mod.hear.session).toBe('s1'); // it could be from before
    await ms(7200);
    expect(mod.hear).toMatchObject({ session: '', paused: false });
    expect(mod.hear.error).toContain('ended');
    off();
  });

  it('wins over a start that is still under way', async () => {
    await listens();
    mics[0].events.ended!('lost');
    await ms(250);
    let release: () => void = () => {};
    const held = new Promise<void>((r) => { release = r; });
    const real = g.fetch as (u: string, i: { body: string }) => Promise<unknown>;
    g.fetch = async (u: string, i: { body: string }) => { if (u.includes('/listen?')) await held; return real(u, i); };
    await ms(200);
    expect(mod.hear.starting).toBe(true);
    const stopped = mod.stopListening();
    release();
    await ms(50);
    await stopped;
    expect(mod.hear).toMatchObject({ session: '', paused: false, starting: false });
    expect(mics[1].canceled).toBe(true);
    // The session MAIA made meanwhile is closed again.
    expect(of('stop').some((c) => c.body.session === 's2' && c.body.reason === 'stopped')).toBe(true);
  });
});

describe('following the visit', () => {
  it('goes on after a reload on the device that was listening, and on no other', async () => {
    mod.followVisit('pat01', visit({ listening: 'paused', device: 'someone-elses' }));
    await ms(1000);
    expect(ops()).toEqual([]);
    (g.sessionStorage as { setItem: (k: string, v: string) => void }).setItem('maia_listen_session', 'before-the-reload');
    mod.followVisit('pat01', visit({ listening: 'paused' }));
    await ms(1000);
    expect(of('listen')[0].body.was).toBe('before-the-reload');
    expect(of('listen')[0]).toMatchObject({ thread: T.thread, body: { resume: true } });
    expect(mod.hear.session).toBe('s1');
  });

  it('leaves it to the tab that was listening; another tab goes on only when that one doesn\'t come back', async () => {
    mod.followVisit('pat01', visit({ listening: 'paused' }));
    await ms(5000);
    mod.followVisit('pat01', visit()); // it came back
    await ms(60000);
    expect(ops()).toEqual([]);
    mod.followVisit('pat01', visit({ listening: 'paused' }));
    await ms(16000);
    expect(mod.hear.session).toBe('s1');
  });

  it('goes along to the visit\'s fresh page', async () => {
    await listens();
    await ms(11000);
    mod.followVisit('pat01', visit({ thread: 'visit-thread-2' }));
    mics[0].events.statements!([{ text: 'Next.', voice: 'A' }]);
    await ms(10);
    expect(of('said')[0]).toMatchObject({ thread: 'visit-thread-2', body: { session: 's1' } });
    expect(mod.hear.thread).toBe('visit-thread-2');
  });

  it('stops when the visit ended or someone stopped it on another phone', async () => {
    await listens();
    await ms(11000);
    mod.followVisit('pat01', null);
    await ms(10);
    expect(mod.hear).toMatchObject({ session: '', paused: false });
    expect(mod.hear.error).toContain('Dr. Ana Ruiz');
  });

  it('says it is still listening as the audio goes out, and goes on when MAIA lost track of it', async () => {
    await listens();
    mics[0].events.alive!();
    expect(of('beat')).toHaveLength(0);
    await ms(21000);
    answer = (op) => (op === 'beat' ? { status: 409, body: { error: 'NOT_LISTENING', elsewhere: false, wanted: true } }
      : { status: 200, body: op === 'listen' ? { success: true, session: `s${++n}`, url: 'wss://speech' } : { success: true } });
    mics[0].events.alive!();
    await ms(1000);
    expect(of('beat')).toHaveLength(1);
    expect(mod.hear.session).toBe('s2');
  });
});
