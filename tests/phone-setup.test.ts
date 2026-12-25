/**
 * The phone welcome's small helpers (src/utils/phoneSetup.ts): the masked
 * email S2 shows, the code field, the MAIA ID this device remembers, and the
 * server's answer about a verified email.
 */
import { describe, it, expect } from 'vitest';
import {
  cleanCode, forgetMaia, forgetUserId, isEmail, maskEmail, readEmailNext, readSignInParam, recentUserIds, rememberUserId, rememberedUserId,
  welcomeAccounts
} from '../src/utils/phoneSetup';

const memory = () => {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: string) => { m.set(k, v); },
    removeItem: (k: string) => { m.delete(k); }
  };
};

describe('the phone welcome helpers', () => {
  it('checks and masks an email', () => {
    expect(isEmail(' ann@example.com ')).toBe(true);
    expect(isEmail('ann@example')).toBe(false);
    expect(maskEmail('ann@example.com')).toBe('a…@example.com');
    expect(maskEmail('nope')).toBe('nope');
  });

  it('keeps six digits of a code', () => {
    expect(cleanCode('12 34-567')).toBe('123456');
    expect(cleanCode('abc')).toBe('');
  });

  it('remembers one MAIA ID, and only one that looks like one', () => {
    const s = memory();
    expect(rememberedUserId(s)).toBeNull();
    rememberUserId('robin42', s);
    expect(rememberedUserId(s)).toBe('robin42');
    rememberUserId('not an id!', s);
    expect(rememberedUserId(s)).toBe('robin42');
    forgetUserId(s);
    expect(rememberedUserId(s)).toBeNull();
    expect(rememberedUserId(null)).toBeNull();
  });

  it('keeps the MAIAs that signed in here, most recent first, a few at most', () => {
    const s = memory();
    expect(recentUserIds(s)).toEqual([]);
    rememberUserId('robin42', s);
    rememberUserId('pat07', s);
    rememberUserId('robin42', s);
    expect(recentUserIds(s)).toEqual(['robin42', 'pat07']);
    expect(rememberedUserId(s)).toBe('robin42');
    for (const id of ['a1', 'b2', 'c3', 'd4']) rememberUserId(id, s);
    expect(recentUserIds(s)).toEqual(['d4', 'c3', 'b2', 'a1', 'robin42']);
    forgetMaia('c3', s);
    expect(recentUserIds(s)).toEqual(['d4', 'b2', 'a1', 'robin42']);
    forgetUserId(s);
    expect(rememberedUserId(s)).toBeNull();
    expect(recentUserIds(s)).toEqual(['b2', 'a1', 'robin42']);
  });

  it('an older device that remembered only the last MAIA still lists it', () => {
    const s = memory();
    s.setItem('maia_last_user_id', 'robin42');
    expect(recentUserIds(s)).toEqual(['robin42']);
  });

  it("reads the welcome email's link", () => {
    expect(readSignInParam('?signin=robin42')).toBe('robin42');
    expect(readSignInParam('?x=1&signin=pat07')).toBe('pat07');
    expect(readSignInParam('?signin=../etc')).toBeNull();
    expect(readSignInParam('')).toBeNull();
  });

  it('reads what a verified email opens', () => {
    expect(readEmailNext({ success: true, next: 'new' })).toEqual({ next: 'new' });
    expect(readEmailNext({ success: true, next: 'sign-in', userId: 'ann01' })).toEqual({ next: 'sign-in', userId: 'ann01', others: [] });
    // Its other MAIAs: only well-formed IDs, not the one named, at most four.
    expect(readEmailNext({ success: true, next: 'sign-in', userId: 'ann01', others: ['ann02', 'ann01', '../x', 7, 'bo03', 'cy04', 'dee05', 'eve06'] }))
      .toEqual({ next: 'sign-in', userId: 'ann01', others: ['ann02', 'bo03', 'cy04', 'dee05'] });
    expect(readEmailNext({ success: true, next: 'passkey', user: { userId: 'cy03' } })).toEqual({ next: 'passkey', userId: 'cy03', displayName: 'cy03' });
    expect(readEmailNext({ success: false, next: 'new' })).toBeNull();
    expect(readEmailNext({ success: true, next: 'sign-in', userId: '../x' })).toBeNull();
    expect(readEmailNext(null)).toBeNull();
  });
});

describe('the welcome page top (§6.12)', () => {
  it('Get Started when this device knows no MAIA', () => {
    expect(welcomeAccounts({})).toEqual({ primary: { kind: 'get-started' }, others: [] });
  });

  it('Sign in to the most recent sign-in, the others as badges', () => {
    const m = welcomeAccounts({ recent: ['robin42', 'pat07'], lastUserId: 'robin42' });
    expect(m.primary).toEqual({ kind: 'sign-in', maia: { userId: 'robin42', displayName: 'robin42', folder: false } });
    expect(m.others.map((o) => o.userId)).toEqual(['pat07']);
  });

  it("the server's cookie stands in when this device's memory is gone", () => {
    const m = welcomeAccounts({ recent: [], lastUserId: 'robin42' });
    expect(m.primary).toMatchObject({ kind: 'sign-in', maia: { userId: 'robin42' } });
  });

  it('a MAIA in a folder here is one entry, with its name, whichever way it is known', () => {
    const m = welcomeAccounts({ recent: ['pat07'], folders: [{ userId: 'robin42', displayName: 'Robin Sample' }, { userId: 'pat07', displayName: 'pat07' }] });
    expect(m.primary).toEqual({ kind: 'sign-in', maia: { userId: 'pat07', displayName: 'pat07', folder: true } });
    expect(m.others).toEqual([{ userId: 'robin42', displayName: 'Robin Sample', folder: true }]);
  });

  it('a setup left before its passkey comes first, as Continue setting up', () => {
    const m = welcomeAccounts({ setupUserId: 'sam11', recent: ['robin42'] });
    expect(m.primary).toEqual({ kind: 'continue-setup', userId: 'sam11' });
    expect(m.others.map((o) => o.userId)).toEqual(['robin42']);
  });
});
