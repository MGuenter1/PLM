// Was Menschen in die Suche tippen, und Namen mit fehlenden Maßen
import { describe, expect, it } from 'vitest';
import type { Snapshot } from '@plm/core';
import { buildName, guessClass } from '../src/config/naming.ts';
import { fold, searchWords } from '../src/index-store/fold.ts';

const finds = (text: string, name: string) => searchWords(text).every(words => words.some(w => fold(name).includes(w)));
describe('Suchwörter', () => {
  it.each([
    ['M8 x 35', 'Zylinderschraube ISO 4762 M8×35 – 8.8', true], ['M8 x 35', 'Scheibe ISO 7089 8 – 35', false], ['m8x3', 'Zylinderschraube M8×35', true], ['50 × 70 × 8', 'Ring 50×70×8', true],
    ['DIN 912', 'Zylinderschraube ISO 4762 M8×35 – 8.8', true], ['din912 m8', 'Zylinderschraube ISO 4762 M8×35', true], ['DIN 912', 'Mutter ISO 4032 M8', false], ['ISO 4762', 'Zylinderschraube DIN 912 M8', true], ['DIN EN ISO 4762', 'Zylinderschraube ISO 4762 M8', true],
    ['DIN 625', 'Rillenkugellager DIN 625 6004', true], ['ISO 47', 'Zylinderschraube ISO 4762 M8', true], ['xylophon', 'Xylophon', true], ['gehaeuse', 'Gehäuse', true],
  ])('„%s“ und „%s“: %s', (text, name, hit) => { expect(finds(text, name)).toBe(hit); });
});

const cls = (key: string, label: string, parentKey: string | undefined, more: object = {}) => ({ key, label: { de: label }, ...(parentKey && { parentKey }), kind: 'component', active: true, selectable: true, sort: 1, ...more });
const config = (nameRule: string) => ({ attributes: ['a', 'b', 'c', 'd'].map(key => ({ key, label: { de: key }, dataType: 'number', scope: ['revision'] })), lists: [], classAttributes: [], states: [], classes: [cls('teil', 'Teil', undefined, { nameRule })] }) as unknown as Snapshot;
describe('Namen', () => {
  it('zeigt ein fehlendes Maß in der Mitte und lässt am Ende nichts Loses stehen', () => {
    const c = config("concat($class, ' ', a, '×', b, '×', c, ' – ', d)");
    expect([buildName(c, 'teil', { a: 50, c: 132, d: 1 }), buildName(c, 'teil', { a: 16, b: 90, d: 1 }), buildName(c, 'teil', { a: 16, b: 90, c: 5 }), buildName(c, 'teil', { a: 16 })]).toEqual(['Teil 50×?×132 – 1', 'Teil 16×90 – 1', 'Teil 16×90×5', 'Teil 16']);
  });
  it('rät die Klasse nur aus ganzen Wörtern', () => {
    const c = { attributes: [], lists: [], states: [], classAttributes: [], classes: [cls('fertigungsteil', 'Fertigungsteil', 'bauteil', { sort: 1 }), cls('normteil', 'Normteil', 'bauteil', { sort: 2 }), cls('zylinderschraube', 'Zylinderschraube', 'normteil', { sort: 3 }), cls('lager', 'Lager', 'normteil', { sort: 4 }), cls('baugruppe', 'Baugruppe', 'bauteil', { kind: 'assembly' })] } as unknown as Snapshot;
    expect(['Zylinderschraube ISO 4762 M5x16', 'Rillenkugellager_6004', 'Lagerbock', 'Passfeder DIN 6885', 'Welle'].map(n => guessClass(c, n, 'part'))).toEqual(['zylinderschraube', 'lager', 'fertigungsteil', 'normteil', 'fertigungsteil']);
    expect(guessClass(c, 'Lager komplett', 'assembly')).toBe('baugruppe');
  });
});
