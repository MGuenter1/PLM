import { describe, expect, it } from 'vitest';
import { readNumber, writeNumber } from '../src/number.ts';
import { windowAt } from '../src/window.ts';

describe('Zahlen lesen', () => {
  it.each([['2,25', 2.25], ['2.25', 2.25], ['2.125', 2.125], ['2,125', 2.125], ['1.234.567', 1234567], ['1,234,567', 1234567], ['1.234,5', 1234.5], ['1,234.5', 1234.5], ['1 234,5', 1234.5], [' −20 ', -20], ['30 mm', 30], ['30mm', 30], ['1e3', 1000], [',5', .5], ['', null], ['  ', null]])('„%s“', (text, value) => expect(readNumber(text, 'mm')).toBe(value));
  it.each(['abc', '1,2,3', '12.34.56', '1.23,4,5', '5 cm', '-', '1.2345,6', 'mm'])('„%s“ ist keine Zahl', text => expect(readNumber(text, 'mm')).toBeUndefined());
  it('liest jede ausgegebene Zahl unverändert wieder ein', () => { for (const n of [0, -20, 2.125, 1234567.891, .001]) for (const l of ['de', 'en'] as const) expect(readNumber(writeNumber(n, l))).toBe(n); });
});
describe('Sichtbarer Ausschnitt', () => {
  it('umfasst das Fenster und einige Zeilen davor und danach', () => { expect(windowAt(3800, 380, 50_000, 38, 6)).toEqual({ from: 94, to: 116, ratio: 1 }); expect(windowAt(0, 380, 3, 38, 6)).toEqual({ from: 0, to: 3, ratio: 1 }); });
  it('erreicht auch bei einer Million Zeilen Anfang und Ende', () => { const end = windowAt(15_000_000 - 380, 380, 1_000_000, 38, 0); expect(windowAt(0, 380, 1_000_000, 38, 0).from).toBe(0); expect(end.to).toBe(1_000_000); expect(end.ratio).toBeGreaterThan(2.5); });
});
