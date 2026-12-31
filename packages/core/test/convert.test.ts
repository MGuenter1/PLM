import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttributeDef, AttrValue } from '@plm/contracts';
import { converterFor, convertUnit, parseNumber, readSnapshot, type Snapshot } from '@plm/core';
import type { DbHandle } from '@plm/db';
import { openTemplate } from '@plm/db/testing';

let db: DbHandle, config: Snapshot;
beforeAll(async () => { db = await openTemplate('demo'); config = await readSnapshot(db); });
afterAll(() => db?.close());

it.each<[string, number | null]>([
  ['12', 12], ['12,5', 12.5], ['12.5', 12.5], ['-3,25', -3.25], ['−40', -40], ['+7', 7], ['1.234,5', 1234.5], ['1,234.5', 1234.5], ['1 234 567', 1234567], ["1'234,5", 1234.5], ['1.234.567', 1234567], ['0.125', .125], [',5', .5], ['1e-3', .001], ['0', 0],
  // kann beides heißen, deshalb nicht raten
  ['1.234', null], ['12.500', null],
  ['', null], ['-', null], ['ca. 30', null], ['12 13', null], ['1,2,3', null], ['1.2.3', null], ['3/4', null],
])('liest „%s“ als Zahl', (text, value) => expect(parseNumber(text)).toBe(value));

describe('Umwandeln vorhandener Werte', () => {
  const base = (more: Partial<AttributeDef>): AttributeDef => ({ key: 'probe', label: { de: 'Probe' }, sort: 1, scope: ['revision'], dataType: 'text', isUnique: false, filterable: true, facet: false, editableAfterRelease: false, origin: 'manual', state: 'active', ...more });
  const run = (from: Partial<AttributeDef>, to: Partial<AttributeDef>, value: AttrValue) => { const c = converterFor({ config, def: base(from) }, { config, def: base(to) }); return c ? c(value)?.value ?? null : 'unverändert'; };
  const mm = { dataType: 'number', unit: 'mm', decimals: 3 } as const, list = { dataType: 'list', listKey: 'oberflaechen' } as const;

  it.each<[string, Partial<AttributeDef>, Partial<AttributeDef>, AttrValue, AttrValue | null | 'unverändert']>([
    ['Text zu Zahl', {}, mm, '12,5', 12.5], ['Text mit Einheit', {}, mm, '12,5 mm', 12.5], ['Text mit anderer Einheit', {}, mm, '1,2 cm', 12], ['Text mit Einheit als Wort', {}, mm, '2 Zentimeter', 20], ['falsche Messgröße', {}, mm, '3 kg', null], ['ungenauer Text', {}, mm, 'ca. 30', null], ['mehrdeutiger Text', {}, mm, '1.234', null],
    ['Hochzahl in der Einheit', {}, { dataType: 'number', unit: 'cm³' }, '5 cm³', 5], ['Text zu ganzer Zahl', {}, { dataType: 'integer' }, '2,5', null],
    ['Text zu Ja/Nein', {}, { dataType: 'boolean' }, 'Ja', true], ['Text zu Ja/Nein, unklar', {}, { dataType: 'boolean' }, 'vielleicht', null], ['Text zu Datum', {}, { dataType: 'date' }, '1.3.2027', '2027-03-01'], ['ungültiges Datum', {}, { dataType: 'date' }, '30.02.2027', null],
    ['Text zu Liste über den Namen', {}, list, ' Verzinkt ', 'verzinkt'], ['Text zu Liste auf Englisch', {}, list, 'zinc plated', 'verzinkt'], ['Text zu Liste, unbekannt', {}, list, 'vergoldet', null], ['Text zu Mehrfachauswahl', {}, { dataType: 'multilist', listKey: 'nachweise' }, 'ATEX, UL', ['atex', 'ul']], ['Text zu Mehrfachauswahl, ein Eintrag fehlt', {}, { dataType: 'multilist', listKey: 'nachweise' }, 'ATEX, XY', null],
    ['Text zu Bereich', {}, { dataType: 'range', unit: '°C' }, '-20 bis 80 °C', { min: -20, max: 80 }], ['Bereich mit Bindestrich', {}, { dataType: 'range', unit: 'mm' }, '10-20 cm', { min: 100, max: 200 }], ['offener Bereich', {}, { dataType: 'range' }, '≤ 80', { max: 80 }], ['verdrehter Bereich', {}, { dataType: 'range' }, '80 … 20', null],
    ['Text zu Adresse', {}, { dataType: 'link' }, 'javascript:alert(1)', null], ['mehrzeiliger Text zu Text', { dataType: 'longtext' }, {}, 'a\nb', null], ['Text zu langem Text', {}, { dataType: 'longtext' }, 'a', 'unverändert'],
    ['Zahl zu Text', mm, {}, 12.5, '12,5'], ['Zahl zu ganzer Zahl', mm, { dataType: 'integer', unit: 'mm' }, 12, 12], ['Zahl zu ganzer Zahl mit Rest', mm, { dataType: 'integer', unit: 'mm' }, 12.5, null], ['ganze Zahl zu Zahl', { dataType: 'integer' }, { dataType: 'number' }, 3, 'unverändert'], ['Zahl zu Bereich', mm, { dataType: 'range', unit: 'mm' }, 5, { min: 5, max: 5 }], ['Zahl zu Datum', mm, { dataType: 'date' }, 5, null],
    ['Millimeter zu Zentimeter', mm, { ...mm, unit: 'cm' }, 25, 2.5], ['Zentimeter zu Metern ohne Rechenrest', { ...mm, unit: 'cm' }, { dataType: 'number', unit: 'm' }, 3, .03], ['Celsius zu Kelvin', { dataType: 'range', unit: '°C' }, { dataType: 'range', unit: 'K' }, { min: -20 }, { min: 253.15 }], ['Einheit weg', mm, { dataType: 'number' }, 5, 'unverändert'],
    ['Bereich zu Zahl', { dataType: 'range' }, { dataType: 'number' }, { min: 5, max: 5 }, 5], ['echter Bereich zu Zahl', { dataType: 'range' }, { dataType: 'number' }, { min: 5, max: 6 }, null], ['Bereich zu Text', { dataType: 'range' }, {}, { min: -20, max: 80 }, '-20 … 80'],
    ['Liste zu Text', list, {}, 'verzinkt', 'verzinkt'], ['Liste zu Mehrfachauswahl', list, { dataType: 'multilist', listKey: 'oberflaechen' }, 'verzinkt', ['verzinkt']], ['Mehrfachauswahl zu Liste', { dataType: 'multilist', listKey: 'nachweise' }, { dataType: 'list', listKey: 'nachweise' }, ['atex', 'ul'], null], ['andere Liste ohne den Eintrag', list, { dataType: 'list', listKey: 'gewinde' }, 'verzinkt', null],
    ['Ja/Nein zu Text', { dataType: 'boolean' }, {}, true, 'ja'], ['Verweis zu Text', { dataType: 'reference', refTarget: 'part' }, {}, 7, null], ['zu Berechnet', mm, { dataType: 'computed', formula: '1' }, 5, 'unverändert'],
  ])('%s', (_, from, to, value, result) => expect(run(from, to, value)).toEqual(result));

  it('meldet Runden beim Umrechnen', () => {
    const c = converterFor({ config, def: base(mm) }, { config, def: base({ dataType: 'number', unit: 'in', decimals: 2 }) })!;
    expect(c(25.4)).toEqual({ value: 1 });
    expect(c(30)).toEqual({ value: 1.18, rounded: true });
    expect(convertUnit(1, config.units.find(u => u.code === 'kg')!, config.units.find(u => u.code === 'mm')!)).toBeNull();
  });
});
