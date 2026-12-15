/**
 * The phone screen or the full MAIA on a phone (src/composables/usePhoneScreen.ts): the tab's choice survives a reload, and going back or signing in again clears it.
 */
import { describe, it, expect, beforeEach, afterAll, vi } from 'vitest';

// The tests run in Node: a tab's sessionStorage, kept across "reloads" (vi.resetModules).
const tab = new Map<string, string>();
vi.stubGlobal('sessionStorage', {
  getItem: (k: string) => (tab.has(k) ? tab.get(k)! : null),
  setItem: (k: string, v: string) => { tab.set(k, String(v)); },
  removeItem: (k: string) => { tab.delete(k); },
  clear: () => tab.clear()
});
afterAll(() => vi.unstubAllGlobals());

beforeEach(() => {
  tab.clear();
  vi.resetModules();
});

const load = async () => (await import('../src/composables/usePhoneScreen')).usePhoneScreen();

describe('usePhoneScreen', () => {
  it('starts on the phone screen', async () => {
    const { state } = await load();
    expect(state.fullAppChosen).toBe(false);
    expect(state.canReturn).toBe(false);
  });

  it('keeps the full MAIA for this tab across a reload', async () => {
    (await load()).chooseFullApp();
    vi.resetModules();
    const { state } = await load();
    expect(state.fullAppChosen).toBe(true);
  });

  it('goes back to the phone screen, also after a reload', async () => {
    const first = await load();
    first.chooseFullApp();
    first.backToPhone();
    expect(first.state.fullAppChosen).toBe(false);
    vi.resetModules();
    expect((await load()).state.fullAppChosen).toBe(false);
  });

  it('shares one state between the app and the Workbook', async () => {
    const a = await load();
    const b = await load();
    a.chooseFullApp();
    expect(b.state.fullAppChosen).toBe(true);
    b.backToPhone();
    expect(a.state.fullAppChosen).toBe(false);
  });
});
