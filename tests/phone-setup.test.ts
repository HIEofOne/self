/**
 * The phone welcome's small helpers (src/utils/phoneSetup.ts): the masked
 * email S2 shows, the code field, the MAIA ID this device remembers, and the
 * server's answer about a verified email.
 */
import { describe, it, expect } from 'vitest';
import { cleanCode, forgetUserId, isEmail, maskEmail, readEmailNext, rememberUserId, rememberedUserId } from '../src/utils/phoneSetup';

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

  it('reads what a verified email opens', () => {
    expect(readEmailNext({ success: true, next: 'new' })).toEqual({ next: 'new' });
    expect(readEmailNext({ success: true, next: 'sign-in', userId: 'ann01' })).toEqual({ next: 'sign-in', userId: 'ann01' });
    expect(readEmailNext({ success: true, next: 'passkey', user: { userId: 'cy03' } })).toEqual({ next: 'passkey', userId: 'cy03', displayName: 'cy03' });
    expect(readEmailNext({ success: false, next: 'new' })).toBeNull();
    expect(readEmailNext({ success: true, next: 'sign-in', userId: '../x' })).toBeNull();
    expect(readEmailNext(null)).toBeNull();
  });
});
