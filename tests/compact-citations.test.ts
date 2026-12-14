// The phones show the summary's citations to File 1 ("[File 1 p.96]") as page links ("(p. 96)").
import { describe, it, expect } from 'vitest';
import { compactCitations } from '../src/gnap/requestForm';

describe('compactCitations', () => {
  it('turns citations to File 1 into page numbers the phones link', () => {
    expect(compactCitations('TSH 6.13 [File 1 p.96]')).toBe('TSH 6.13 (p. 96)');
    expect(compactCitations('Levothyroxine [File 1 p.12, p.14]')).toBe('Levothyroxine (p. 12, p. 14)');
    expect(compactCitations('Seen in April [File 1 p. 7].')).toBe('Seen in April (p. 7).');
  });

  it('leaves other files, citations without a page, and plain text alone', () => {
    expect(compactCitations('From a letter [File 2 p.3]')).toBe('From a letter [File 2 p.3]');
    expect(compactCitations('Both [File 1 p.3; File 2 p.4]')).toBe('Both [File 1 p.3; File 2 p.4]');
    expect(compactCitations('No page [File 1]')).toBe('No page [File 1]');
    expect(compactCitations('Reference range (ref 70-110)')).toBe('Reference range (ref 70-110)');
    expect(compactCitations('')).toBe('');
  });
});
