import { describe, expect, test } from 'vitest';
import { readPasted, reorder } from '../src/features/structure/lines.ts';

describe('Positionen verschieben', () => {
  const lines = [{ uid: 'a', findNo: 10 }, { uid: 'b', findNo: 20 }, { uid: 'c', findNo: 30 }];
  test('nutzt freie Nummern', () => {
    expect(reorder(lines, 'c', 1)).toEqual([{ op: 'update', lineUid: 'c', findNo: 15 }]);
    expect(reorder(lines, 'a', 2)).toEqual([{ op: 'update', lineUid: 'a', findNo: 40 }]);
    expect(reorder(lines, 'b', 1)).toEqual([]);
  });
  test('rückt nur auf, was im Weg steht', () => expect(reorder([{ uid: 'a', findNo: 1 }, { uid: 'b', findNo: 2 }, { uid: 'c', findNo: 3 }, { uid: 'd', findNo: 9 }, { uid: 'e', findNo: 12 }], 'e', 1)).toEqual([
    { op: 'update', lineUid: 'e', findNo: 2 }, { op: 'update', lineUid: 'b', findNo: 3 }, { op: 'update', lineUid: 'c', findNo: 4 }]));
});

describe('Zeilen aus Excel', () => {
  test('mit Überschriften in beliebiger Reihenfolge und deutschem Komma', () => expect(readPasted('Pos.\tMenge\tEinheit\tBenennung\tTeilenummer\r\n10\t2,5\tl\tÖl\t100700\r\n20\t1.200,0\tStk\t"M5 ""lang"""\t100215\r\n')).toEqual([
    { row: 2, number: '100700', quantity: 2.5, asRequired: false, unit: 'l', findNo: 10 }, { row: 3, number: '100215', quantity: 1200, asRequired: false, unit: 'Stk', findNo: 20 }]));
  test('ohne Überschriften', () => {
    expect(readPasted('100215\t8\n100700\tn. B.\tl')).toEqual([{ row: 1, number: '100215', quantity: 8, asRequired: false }, { row: 2, number: '100700', quantity: null, asRequired: true, unit: 'l' }]);
    expect(readPasted('10;100215;8\n20;100311;2')).toMatchObject([{ number: '100215', quantity: 8, findNo: 10 }, { number: '100311', quantity: 2, findNo: 20 }]);
    expect(readPasted('100215')).toMatchObject([{ number: '100215', quantity: 1 }]);
  });
  test('Unlesbares wird genannt, nicht geraten', () => { expect(readPasted('100215\tviele')).toMatchObject([{ bad: 'quantity', quantity: null }]); expect(readPasted('100215\t0')).toMatchObject([{ bad: 'quantity' }]); expect(readPasted('\n \n')).toEqual([]); });
});
