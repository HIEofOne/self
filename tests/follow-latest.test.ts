/**
 * followLatest: a conversation on a phone follows to its latest words, shows an answer from its start, and holds still for a reader.
 */
import { beforeEach, afterEach, describe, expect, it } from 'vitest';
import { followLatest, READING_MS, type Below } from '../src/utils/followLatest';

const VIEW = 500;

/** A page of messages with the sizes a browser would give them; `read` marks one this phone's person has to read. */
class FakePage {
  clientHeight = VIEW;
  messages: { offsetTop: number; tall: number; dataset: { read?: string }; isConnected: boolean }[] = [];
  extra = 0;
  top = 0;
  listeners = new Map<string, () => void>();
  get scrollHeight() { return Math.max(this.clientHeight, this.messages.reduce((n, m) => n + m.tall, 0) + this.extra); }
  get end() { return this.scrollHeight - this.clientHeight; }
  get scrollTop() { return Math.min(this.top, this.end); }
  scrollTo(o: { top: number }) { this.top = Math.max(0, Math.min(o.top, this.end)); this.emit('scroll'); }
  addEventListener(name: string, fn: () => void) { this.listeners.set(name, fn); }
  removeEventListener(name: string) { this.listeners.delete(name); }
  emit(name: string) { this.listeners.get(name)?.(); }
  querySelectorAll(sel: string) { return sel === '.mp__msg' ? [...this.messages] : this.messages.filter((m) => m.dataset.read); }
  lay() { let y = 0; for (const m of this.messages) { m.offsetTop = y; y += m.tall; } }
}

let clock = 0;
let resized: () => void;
const realObserver = globalThis.ResizeObserver;
beforeEach(() => {
  clock = Date.parse('2026-12-20T10:00:00Z');
  globalThis.ResizeObserver = class { constructor(fn: () => void) { resized = fn; } observe() {} unobserve() {} disconnect() {} } as unknown as typeof ResizeObserver;
});
afterEach(() => { globalThis.ResizeObserver = realObserver; });

const open = (...tall: number[]) => {
  const page = new FakePage();
  let below: Below = '';
  const add = (height: number, read = false, at = page.messages.length) => {
    page.messages.splice(at, 0, { offsetTop: 0, tall: height, dataset: read ? { read: new Date(clock).toISOString() } : {}, isConnected: true });
    page.lay();
    resized?.();
  };
  resized = () => {};
  for (const h of tall) add(h);
  const f = followLatest(page as unknown as HTMLElement, { content: {} as HTMLElement, onBelow: (b) => { below = b; }, now: () => clock });
  resized();
  clock += 10_000;
  /** A finger moves the page. */
  const drag = (top: number) => { page.emit('touchmove'); page.top = top; page.emit('scroll'); clock += 1000; };
  const wait = (ms: number, catchUp = true) => { for (let t = 0; t < ms; t += 1000) { clock += 1000; f.tick(catchUp); } };
  return { page, f, add, drag, wait, grow: (h: number) => { page.extra += h; resized(); }, view: (h: number) => { page.clientHeight = h; resized(); }, below: () => below };
};

describe('following', () => {
  it('opens at the latest words and goes with what is said', () => {
    const p = open(400, 400);
    expect(p.page.scrollTop).toBe(300);
    p.add(100);
    expect(p.page.scrollTop).toBe(p.page.end);
    expect(p.below()).toBe('');
  });

  it('brings a button that comes later into view, and stays at the end when the entry area takes room', () => {
    const p = open(400, 400);
    p.grow(90);
    expect(p.page.scrollTop).toBe(p.page.end);
    p.view(330);
    expect(p.page.scrollTop).toBe(p.page.end);
    p.view(VIEW);
    expect(p.page.scrollTop).toBe(p.page.end);
  });

  it('goes on where something stopped it on the way', () => {
    const p = open(400, 400);
    p.add(300);
    p.page.top = 350; // cut short, by nobody
    p.wait(3000);
    expect(p.page.scrollTop).toBe(p.page.end);
  });
});

describe('something to read', () => {
  it('is shown from its start, and stays there while it is the last thing', () => {
    const p = open(400, 400);
    p.add(900, true);
    expect(p.page.scrollTop).toBe(800 - 12);
    expect(p.below()).toBe('more');
    p.view(470);
    p.wait(2 * READING_MS);
    expect(p.page.scrollTop).toBe(800 - 12);
  });

  it('is not pushed away at once by what is said next, then the page follows again', () => {
    const p = open(400, 400);
    p.add(900, true);
    p.add(80);
    expect(p.page.scrollTop).toBe(800 - 12);
    expect(p.below()).toBe('new');
    p.wait(READING_MS + 1000);
    expect(p.page.scrollTop).toBe(p.page.end);
    expect(p.below()).toBe('');
  });

  it('that lands under an earlier question is brought up, then the page follows again', () => {
    const p = open(400, 400, 300, 300, 300);
    p.add(250, true, 1);
    expect(p.page.scrollTop).toBe(400 - 12);
    p.wait(READING_MS + 1000);
    expect(p.page.scrollTop).toBe(p.page.end);
  });

  it('is not news when it loads with an old conversation', () => {
    const p = open(400, 400, 300);
    p.page.messages.splice(1, 0, { offsetTop: 0, tall: 250, dataset: { read: new Date(clock - 3600_000).toISOString() }, isConnected: true });
    p.page.lay();
    resized();
    expect(p.page.scrollTop).toBe(p.page.end);
  });
});

describe('a person reading further up', () => {
  it('is left there, told of what came, and brought back in a visit once nobody touches the page', () => {
    const p = open(400, 400, 400);
    p.drag(100);
    expect(p.below()).toBe('more');
    p.add(80);
    expect(p.page.scrollTop).toBe(100);
    expect(p.below()).toBe('new');
    p.wait(READING_MS - 5000);
    expect(p.page.scrollTop).toBe(100);
    p.wait(6000);
    expect(p.page.scrollTop).toBe(p.page.end);
  });

  it('stays there when nothing came, or outside a visit', () => {
    const p = open(400, 400, 400);
    p.drag(100);
    p.wait(2 * READING_MS);
    expect(p.page.scrollTop).toBe(100);
    p.add(80);
    p.wait(2 * READING_MS, false);
    expect(p.page.scrollTop).toBe(100);
  });

  it('follows again from the end, reached by hand or with the arrow', () => {
    const p = open(400, 400, 400);
    p.drag(100);
    p.drag(p.page.end);
    p.add(80);
    expect(p.page.scrollTop).toBe(p.page.end);
    p.drag(100);
    p.f.resume(true);
    expect(p.page.scrollTop).toBe(p.page.end);
    p.add(80);
    expect(p.page.scrollTop).toBe(p.page.end);
  });

  it('a screen reader scrolls without a finger: that is a person too', () => {
    const p = open(400, 400, 400);
    p.page.top = 100;
    p.page.emit('scroll');
    p.add(80);
    expect(p.page.scrollTop).toBe(100);
  });

  it('reading on through a long answer is not taken back to its start', () => {
    const p = open(400);
    p.add(1200, true);
    p.drag(700);
    p.view(470);
    p.wait(3000);
    expect(p.page.scrollTop).toBe(700);
  });
});
