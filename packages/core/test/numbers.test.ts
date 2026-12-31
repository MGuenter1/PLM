import { expect, it } from 'vitest';
import { checkPattern, formatNumber, revisionCode } from '@plm/core';

const LETTERS = 'ABCDEFGHJKLMNPRTUVWY', at = new Date('2027-03-01T00:00:00Z');
it('prüft und füllt Muster', () => {
  for (const ok of ['{seq:6}', 'M-{seq:6}', '{yyyy}-{seq:4}', 'Ä{yy}{seq}']) expect(checkPattern(ok), ok).toBeNull();
  for (const bad of ['', 'M-', '{seq:6}{seq:2}', '{seq:0}', '{seq:13}', '{monat}{seq:3}', 'M {seq:3}', '{seq:6', 'M-}{seq:3}']) expect(checkPattern(bad)?.de, bad).toBeTruthy();
  expect(formatNumber('{yyyy}-{seq:4}', 17, at)).toBe('2027-0017');
  expect(formatNumber('Ä{yy}{seq}', 1234567, at)).toBe('Ä271234567');
});
it('zählt Revisionen mit Buchstaben und Ziffern', () => {
  expect([1, 2, 20, 21, 40, 41].map(n => revisionCode(LETTERS, n))).toEqual(['A', 'B', 'Y', 'AA', 'AY', 'BA']);
  expect([1, 9, 10, 11, 100].map(n => revisionCode('0123456789', n))).toEqual(['1', '9', '10', '11', '100']);
  expect(new Set(Array.from({ length: 2000 }, (_, i) => revisionCode(LETTERS, i + 1))).size).toBe(2000);
});
