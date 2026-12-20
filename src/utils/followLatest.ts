/**
 * Keeps a conversation on a phone at its latest words as it proceeds, shows what has to be read (an answer, a request, a message) from its start, and holds still for someone reading further up (Phone_First_Setup.md §6.10).
 *
 * In a visit nobody tends a phone, so the page can't wait to be scrolled.
 * It isn't enough to scroll when a message is added: what comes later under
 * one (Ask MAIA, once the words are drafted), or takes room from the page (Who said this?,
 * the listening bar), would stay out of sight. So the page goes after every
 * change of its size or its content's, whatever made it.
 *
 * A message marked `data-read` (its time) has to be read by this phone's
 * person; one without it, they said themselves or heard. Only the
 * physician's phone marks any: the patient's, watching the visit, always
 * goes on to the latest.
 */

/** How long something to read, or a person reading further up, keeps the page still while newer things arrive. */
export const READING_MS = 30 * 1000;
/** An answer already older than this when it loads is history, not news. */
const NEWS_MS = 10 * 60 * 1000;
/** What loads this soon after a page opens was there before it. */
const SETTLE_MS = 4000;
/** This close to the end is at the end. */
const NEAR = 40;
/** Room above a message shown from its start. */
const MARGIN = 12;
/** The longest a smooth scroll takes. */
const SLIDE_MS = 1500;
/** After a finger or a wheel, scrolling within this is still theirs: each scroll event starts it again, so a fling counts to its end. */
const HAND_MS = 400;
/** Something a tap opened right there isn't news. */
const TAP_MS = 600;

/** What is below the part on screen: nothing, more of it, or something that came since. */
export type Below = '' | 'more' | 'new';

export interface Follower {
  /** Each second: goes on where something stopped it; with `catchUp` (a visit), also back to the latest once nobody has touched the page for a while. */
  tick(catchUp: boolean): void;
  /** Back to the latest, and following again; `end`: to the very end, not to the start of a long answer. */
  resume(end?: boolean): void;
  stop(): void;
}

export interface FollowOptions {
  /** The part that grows, inside the page that scrolls. */
  content: HTMLElement;
  onBelow: (below: Below) => void;
  smooth?: boolean;
  now?: () => number;
}

export function followLatest(page: HTMLElement, { content, onBelow, smooth = true, now = Date.now }: FollowOptions): Follower {
  let following = true;
  let isNew = false;
  let placedAt = 0;
  let height = 0;
  let view = 0;
  let lastTop = page.scrollTop;
  let slidingUntil = 0;
  let handUntil = 0;
  let touchedAt = 0;
  let below: Below = '';
  /** The last thing to read that came, and until when it stays on screen. */
  let held: { el: HTMLElement; until: number } | null = null;
  const seen = new WeakSet<Element>();

  const end = () => Math.max(0, page.scrollHeight - page.clientHeight);
  const atEnd = () => end() - page.scrollTop <= NEAR;
  const lastMessage = () => [...page.querySelectorAll<HTMLElement>('.mp__msg')].pop() || null;
  const holding = () => (held && held.until > now() && held.el.isConnected ? held.el : null);
  /** Where a page that follows belongs: at its end, but never past the start of what is being read. */
  const goal = () => {
    const last = lastMessage();
    const read = holding() || (last?.dataset.read ? last : null);
    return read ? Math.min(end(), Math.max(0, read.offsetTop - MARGIN)) : end();
  };
  const scroll = (top: number, how: ScrollBehavior) => {
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    slidingUntil = now() + SLIDE_MS;
    page.scrollTo({ top, behavior: smooth && !hidden ? how : 'auto' });
  };
  /** Follow: only ever down, so someone who read on isn't taken back; `up` when an answer came under an earlier question. */
  const go = (how: ScrollBehavior, up = false) => {
    const to = goal();
    const by = to - page.scrollTop;
    if (Math.abs(by) > 1 && (by > 0 || up)) scroll(to, how);
  };
  /** What came to be read since the last look: the newest of it. */
  const news = () => {
    let came: HTMLElement | null = null;
    for (const el of page.querySelectorAll<HTMLElement>('[data-read]')) {
      if (seen.has(el)) continue;
      seen.add(el);
      const at = Date.parse(el.dataset.read || '');
      if (now() - placedAt > SETTLE_MS && now() - at < NEWS_MS) came = el;
    }
    return came;
  };
  const report = () => {
    let next: Below = '';
    if (!atEnd()) {
      if (!following) next = isNew ? 'new' : 'more';
      else if (goal() < end() - NEAR) next = holding() && lastMessage() !== held?.el ? 'new' : 'more';
    }
    if (next !== below) { below = next; onBelow(next); }
  };

  /** The page's size or its content's changed: called before it is painted. */
  const changed = () => {
    if (!page.clientHeight) return; // not on screen
    const grew = page.scrollHeight > height + 1;
    const sameView = page.clientHeight === view;
    height = page.scrollHeight;
    view = page.clientHeight;
    if (!placedAt) {
      placedAt = now();
      news();
      go('auto');
    } else {
      const came = news();
      if (came) held = { el: came, until: now() + READING_MS };
      // Room taken by a bar or the entry area: at once, so the words stay where they are.
      if (following) go(sameView ? 'smooth' : 'auto', !!came);
      else if (grew && now() - touchedAt > TAP_MS) isNew = true;
    }
    report();
  };
  const scrolled = () => {
    if (!page.clientHeight || page.scrollTop === lastTop) return;
    lastTop = page.scrollTop;
    const hand = now() < handUntil;
    if (atEnd()) {
      following = true;
      isNew = false;
      if (hand) held = null;
    } else if (hand || (now() > slidingUntil && page.scrollHeight === height && page.clientHeight === view)) {
      // Theirs: a finger, a wheel, a key or a screen reader, not this page's own scrolling nor its size changing.
      following = false;
      touchedAt = now();
      if (hand) handUntil = now() + HAND_MS;
    }
    report();
  };
  const onHand = () => { handUntil = now() + HAND_MS; touchedAt = now(); };
  const onTouch = () => { touchedAt = now(); };

  const resume = (toEnd = false) => {
    following = true;
    isNew = false;
    held = null;
    if (page.clientHeight) { if (toEnd) scroll(end(), 'smooth'); else go('smooth'); }
    report();
  };
  const tick = (catchUp: boolean) => {
    if (!page.clientHeight || !placedAt) return;
    if (following) { if (now() > slidingUntil && now() > handUntil) go('smooth'); } else if (catchUp && isNew && now() - touchedAt > READING_MS) resume();
    report();
  };

  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(changed);
  sizes?.observe(page);
  sizes?.observe(content);
  const passive = { passive: true };
  page.addEventListener('scroll', scrolled, passive);
  page.addEventListener('touchmove', onHand, passive);
  page.addEventListener('wheel', onHand, passive);
  page.addEventListener('keydown', onHand, passive);
  page.addEventListener('pointerdown', onTouch, passive);
  const stop = () => {
    sizes?.disconnect();
    page.removeEventListener('scroll', scrolled);
    page.removeEventListener('touchmove', onHand);
    page.removeEventListener('wheel', onHand);
    page.removeEventListener('keydown', onHand);
    page.removeEventListener('pointerdown', onTouch);
  };
  return { tick, resume, stop };
}
