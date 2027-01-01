import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Attrs } from '@plm/contracts';
import { applyPatch, buildName, checkPatch, entriesOf, missingFor, normalizeAttrs, readSnapshot, resolveClasses, validateAttrs, writeSnapshot, type Snapshot } from '@plm/core';
import type { DbHandle } from '@plm/db';
import { openTemplate } from '@plm/db/testing';

let db: DbHandle, config: Snapshot;
beforeAll(async () => { db = await openTemplate('demo'); config = await readSnapshot(db); });
afterAll(() => db?.close());
const codes = (cls: string, attrs: Attrs, stage: 'in_work' | 'released' = 'in_work', more = {}) => validateAttrs(config, cls, attrs, stage, more).map(e => `${e.path}:${e.code}`);
const screw: Attrs = { norm: 'iso_4762', gewinde: 'm8', laenge: 30, festigkeitsklasse: '8_8' };

describe('Startkatalog', () => {
  it('hat Klassen, Attribute und Beschriftungen in beiden Sprachen', () => {
    expect(config.classes.length).toBeGreaterThanOrEqual(16);
    expect(config.attributes.length).toBeGreaterThanOrEqual(45);
    expect([...config.classes, ...config.attributes, ...config.lists, ...config.groups, ...config.units].filter(x => !x.label.de || !x.label.en)).toEqual([]);
  });
  it('nutzt nur gültige Ausdrücke und Attribute', () => {
    for (const c of config.classes) for (const { def } of entriesOf(config, c.key)) expect(config.groups.some(g => g.key === def.groupKey), def.key).toBe(true);
    for (const c of config.classes) if (c.nameRule) expect(buildName(config, c.key, {}), c.key).not.toMatch(/[–×,]$/);
  });
  it('kommt unverändert wieder heraus, wenn man ihn schreibt und liest', async () => {
    await writeSnapshot(db, config);
    expect(await readSnapshot(db)).toEqual(config);
  });
});

describe('Vererbung', () => {
  it('erbt über mehrere Stufen und lässt eine eigene Angabe gewinnen', () => {
    const entry = (cls: string, key: string) => entriesOf(config, cls).find(e => e.def.key === key)?.rule;
    expect(entry('zylinderschraube', 'werkstoff')).toMatchObject({ inheritedFrom: 'bauteil' });
    expect(entry('zylinderschraube', 'oberflaeche')).toMatchObject({ inheritedFrom: 'normteil' });
    expect(entry('zylinderschraube', 'norm')).toEqual({ attributeKey: 'norm', requiredFrom: 'in_work', sort: entry('normteil', 'norm')!.sort });
    expect(entry('normteil', 'norm')).toMatchObject({ requiredFrom: 'released' });
  });
  it('übersteht einen Kreis in der Klassenhierarchie', () => {
    const a = config.classes.find(c => c.key === 'mutter')!, b = config.classes.find(c => c.key === 'scheibe')!;
    expect(resolveClasses([{ ...a, parentKey: 'scheibe' }, { ...b, parentKey: 'mutter' }])).toHaveLength(2);
  });
});

describe('Prüfung von Werten', () => {
  it('nimmt gültige Angaben an', () => expect(codes('zylinderschraube', screw, 'released')).toEqual([]));
  it('verlangt Pflichtangaben je Stufe', () => {
    expect(codes('zylinderschraube', {})).toEqual(['norm:required', 'gewinde:required', 'laenge:required']);
    expect(codes('zylinderschraube', { norm: 'iso_4762', gewinde: 'm8', laenge: 30 })).toEqual([]);
    expect(codes('zylinderschraube', { norm: 'iso_4762', gewinde: 'm8', laenge: 30 }, 'released')).toEqual(['festigkeitsklasse:required']);
  });
  it.each<[string, Attrs, string[]]>([
    ['Text statt Zahl', { ...screw, laenge: '30' }, ['laenge:type']], ['negative Länge', { ...screw, laenge: -1 }, ['laenge:min']], ['zu viele Nachkommastellen', { ...screw, laenge: 30.12345 }, ['laenge:decimals']],
    ['unbekannter Listeneintrag', { ...screw, gewinde: 'm7' }, ['gewinde:not_in_list']], ['fremdes Attribut', { ...screw, zaehnezahl: 20 }, ['zaehnezahl:unknown']], ['unbekanntes Attribut', { ...screw, farbe: 'rot' }, ['farbe:unknown']],
    ['ungültiges Datum', { ...screw, zertifikat_bis: '2027-02-30' }, ['zertifikat_bis:type']], ['gefährlicher Link', { ...screw, datenblatt: 'javascript:alert(1)' }, ['datenblatt:type']], ['doppelter Eintrag', { ...screw, nachweise: ['atex', 'atex'] }, ['nachweise:twice']],
    ['falsches Muster', { ...screw, sap_nummer: 'a b' }, ['sap_nummer:pattern']], ['halbe Tage', { ...screw, lieferzeit: 2.5 }, ['lieferzeit:type']],
  ])('erkennt: %s', (_, attrs, expected) => expect(codes('zylinderschraube', attrs)).toEqual(expected));
  it('prüft Bereiche', () => {
    expect(codes('baugruppe', { einsatztemperatur: { min: 80, max: -20 } })).toEqual(['einsatztemperatur:order']);
    expect(codes('baugruppe', { einsatztemperatur: { min: -300 } })).toEqual(['einsatztemperatur:min']);
    expect(codes('baugruppe', { einsatztemperatur: { max: 80 } })).toEqual([]);
  });
  it('trennt Angaben des Bauteils von denen der Revision', () => {
    expect(codes('zylinderschraube', { ...screw, lieferant: 'musterlieferant_01' }, 'in_work', { scope: 'revision' })).toEqual(['lieferant:wrong_scope']);
    expect(codes('zylinderschraube', { lieferant: 'musterlieferant_01' }, 'released', { scope: 'part' })).toEqual([]);
  });
  it('lässt stillgelegte Einträge stehen, aber nicht neu wählen', () => {
    const old: Snapshot = { ...config, attributes: [...config.attributes], lists: config.lists.map(l => l.key === 'gewinde' ? { ...l, items: l.items.map(i => i.key === 'm8' ? { ...i, active: false } : i) } : l) };
    expect(validateAttrs(old, 'zylinderschraube', screw, 'in_work').map(e => e.code)).toEqual(['inactive']);
    expect(validateAttrs(old, 'zylinderschraube', screw, 'in_work', { before: screw })).toEqual([]);
  });
  it('erklärt Fehler verständlich', () => expect(validateAttrs(config, 'zylinderschraube', { ...screw, laenge: -1 }, 'in_work')[0]!.message).toEqual({ de: 'Länge: mindestens 0 mm', en: 'Length: at least 0 mm' }));
  it('sperrt berechnete und fremde Werte für die Eingabe', () => {
    expect(checkPatch(config, { teilkreis: 5, volumen: 3, masse: 1 }, new Set(['designer'])).map(e => e.path)).toEqual(['teilkreis', 'volumen']);
    const limited: Snapshot = { ...config, attributes: config.attributes.map(a => a.key === 'masse' ? { ...a, writeRoles: ['admin'] } : a) };
    expect(checkPatch(limited, { masse: 1 }, new Set(['designer'])).map(e => e.code)).toEqual(['forbidden']);
    expect(checkPatch(limited, { masse: 1 }, new Set(['admin']))).toEqual([]);
  });
});

describe('Bedingte und berechnete Attribute', () => {
  const gear: Attrs = { werkstoff: '16mncr5', zaehnezahl: 54, modul: 2.25, breite: 30, masse: 2.26, verzahnungsqualitaet: 'din_7' };
  it('verlangt die Härte nur, wenn gehärtet wird', () => {
    const missing = (attrs: Attrs) => missingFor(config, { classKey: 'zahnrad', attrs }, 'released').map(m => m.attributeKey);
    expect(missing(gear)).toEqual([]);
    expect(missing({ ...gear, waermebehandlung: 'keine' })).toEqual([]);
    expect(missing({ ...gear, waermebehandlung: 'einsatzgehaertet' })).toEqual(['haerte', 'haertetiefe']);
    expect(missing({ ...gear, waermebehandlung: 'verguetet' })).toEqual(['haerte']);
  });
  it('rechnet, räumt leere und unsichtbare Werte weg', () => {
    const out = normalizeAttrs(config, 'zahnrad', { ...gear, bemerkung: '  ', nachweise: [], haertetiefe: .6, waermebehandlung: 'keine', volumen: 280, dichte: 7.85 });
    expect(out).toEqual({ ...gear, waermebehandlung: 'keine', volumen: 280, dichte: 7.85, teilkreis: 121.5, masse_berechnet: 2.198 });
  });
  it('rechnet neu und entfernt ein Ergebnis, wenn eine Angabe fehlt', () => {
    const first = normalizeAttrs(config, 'zahnrad', gear);
    expect(first.teilkreis).toBe(121.5);
    expect(normalizeAttrs(config, 'zahnrad', applyPatch(first, { modul: null })).teilkreis).toBeUndefined();
  });
  it('löst Formeln auf, die aufeinander aufbauen, und übersteht einen Kreis', () => {
    const formula = (key: string, text: string) => ({ ...config.attributes.find(a => a.key === 'teilkreis')!, key, formula: text });
    const rule = (attributeKey: string) => ({ attributeKey, sort: 1 });
    const own: Snapshot = { ...config, attributes: [...config.attributes, formula('x1', 'x2 + 1'), formula('x2', 'zaehnezahl * 2'), formula('k1', 'k2 + 1'), formula('k2', 'k1 + 1')], classes: config.classes.map(c => c.key === 'zahnrad' ? { ...c, attributes: [...c.attributes, ...['x1', 'x2', 'k1', 'k2'].map(rule)] } : c) };
    const out = normalizeAttrs(own, 'zahnrad', gear);
    expect([out.x1, out.x2, out.k1, out.k2]).toEqual([109, 108, undefined, undefined]);
  });
});

describe('Benennung', () => {
  it('setzt den Namen aus Attributen zusammen', () => {
    expect(buildName(config, 'zylinderschraube', screw)).toBe('Zylinderschraube ISO 4762 M8×30 – 8.8');
    expect(buildName(config, 'zylinderschraube', screw, 'en')).toBe('Socket head screw ISO 4762 M8×30 – 8.8');
    expect(buildName(config, 'dichtung', { innendurchmesser: 50, blechdicke: 132 })).not.toMatch(/××|× –|–\s*$/);
    expect(buildName(config, 'zahnrad', { zaehnezahl: 54, modul: 2.25, werkstoff: '16mncr5' })).toBe('Zahnrad z54 m2,25 – 16MnCr5');
  });
  it('lässt keine losen Trennzeichen stehen', () => {
    expect(buildName(config, 'zylinderschraube', { norm: 'iso_4762', gewinde: 'm8' })).toBe('Zylinderschraube ISO 4762 M8');
    expect(buildName(config, 'motor', {})).toBe('Motor kW 1/min');
    expect(buildName(config, 'baugruppe', {})).toBe('Baugruppe');
  });
});
