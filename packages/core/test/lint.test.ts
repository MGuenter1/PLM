import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AttributeDef, PartClass } from '@plm/contracts';
import { compareSnapshots, completeSnapshot, exportConfig, importConfig, lintSnapshot, mergeConfig, readSnapshot, resolveClasses, type Snapshot } from '@plm/core';
import type { DbHandle } from '@plm/db';
import { openTemplate } from '@plm/db/testing';

let db: DbHandle, live: Snapshot;
beforeAll(async () => { db = await openTemplate('demo'); live = await readSnapshot(db); });
afterAll(() => db?.close());

type Rule = PartClass['attributes'][number];
const attr = (key: string, set: Partial<AttributeDef>) => (s: Snapshot): Snapshot => ({ ...s, attributes: s.attributes.map(a => a.key === key ? { ...a, ...set } : a) });
const add = (def: Partial<AttributeDef> & { key: string }) => (s: Snapshot): Snapshot => ({ ...s, attributes: [...s.attributes, { ...live.attributes.find(a => a.key === 'laenge')!, unit: undefined, decimals: undefined, minValue: undefined, ...def } as AttributeDef] });
const cls = (key: string, set: Partial<PartClass>) => (s: Snapshot): Snapshot => ({ ...s, classes: resolveClasses(s.classes.map(c => c.key === key ? { ...c, ...set } : c)) });
const rule = (key: string, attributeKey: string, set: Partial<Rule>) => (s: Snapshot): Snapshot => ({ ...s, classes: resolveClasses(s.classes.map(c => c.key === key ? { ...c, attributes: [...c.attributes.filter(a => a.attributeKey !== attributeKey), { attributeKey, sort: 1, ...set }] } : c)) });
const codes = (...edits: ((s: Snapshot) => Snapshot)[]) => lintSnapshot(edits.reduce((s, edit) => edit(s), live), { live, roles: ['reader', 'designer'] }).map(f => `${f.severity === 'error' ? '' : '? '}${f.code}`);

describe('Prüfung des Entwurfs', () => {
  it('hat am Startkatalog nichts auszusetzen', () => expect(codes(s => ({ ...s, attributes: [...s.attributes] }))).toEqual([]));
  it.each<[string, (s: Snapshot) => Snapshot, string[]]>([
    ['Schlüssel mit Großbuchstaben', add({ key: 'Farbe' }), ['key']], ['Schlüssel aus der Formelsprache', add({ key: 'max' }), ['key']], ['doppelter Schlüssel', add({ key: 'masse' }), ['duplicate_key']], ['leerer Name', attr('masse', { label: { de: ' ' } }), ['label']],
    ['Liste ohne Liste', add({ key: 'farbe', dataType: 'list' }), ['list']], ['Einheit an Text', attr('bestellnummer', { unit: 'mm' }), ['unit']], ['unbekannte Einheit', attr('masse', { unit: 'xy' }), ['unit']], ['Grenzen vertauscht', attr('masse', { minValue: 5, maxValue: 1 }), ['limits']], ['Verweis ohne Ziel', add({ key: 'ersatz', dataType: 'reference' }), ['target']],
    ['ungültiges Muster', attr('bestellnummer', { pattern: '(' }), ['pattern']], ['gefährliches Muster', attr('bestellnummer', { pattern: '(a+)+b' }), ['pattern']], ['Bauteil und Revision zugleich', attr('masse', { scope: ['part', 'revision'] }), ['scope']],
    ['Formel mit Tippfehler', attr('teilkreis', { formula: 'zaehnezal * modul' }), ['expression']], ['Formel rechnet mit Text', attr('teilkreis', { formula: 'werkstoff * 2' }), ['expression']], ['Formel fehlt', attr('teilkreis', { formula: undefined }), ['formula']], ['Formeln im Kreis', s => attr('teilkreis', { formula: 'masse_berechnet + 1' })(attr('masse_berechnet', { formula: 'teilkreis * 2' })(s)), ['formula_cycle', '? input_missing']],
    ['Formel am Bauteil liest die Revision', attr('teilkreis', { scope: ['part'] }), ['formula_scope']], ['Bedingung ist keine Bedingung', attr('schichtdicke', { visibleIf: 'laenge + 1' }), ['expression', '? input_missing']], ['Bedingung hängt an sich selbst', attr('schichtdicke', { visibleIf: 'schichtdicke > 1' }), ['visible_self']],
    ['Tippfehler im Listeneintrag', attr('schichtdicke', { visibleIf: "oberflaeche != 'blnk'" }), ['unknown_entry']], ['Attribut einer Formel stillgelegt', attr('modul', { state: 'retired' }), ['expression', 'name_rule']], ['Rolle fehlt hier', attr('masse', { readRoles: ['einkauf'] }), ['? role']],
    ['Klasse ohne gültige Oberklasse', cls('mutter', { parentKey: 'fehlt' }), ['parent']], ['Klassen im Kreis', s => cls('normteil', { parentKey: 'mutter' })(s), ['class_cycle', 'class_cycle', 'class_cycle', 'class_cycle', 'class_cycle', 'class_cycle', 'class_cycle', 'class_cycle']], ['Benennung mit fremdem Attribut', cls('mutter', { nameRule: 'concat($class, zaehnezahl)' }), ['name_rule']], ['unbekannter Nummernkreis', cls('mutter', { numberScheme: 'fehlt' }), ['number_scheme']],
    ['Attribut gibt es nicht', rule('mutter', 'fehlt', {}), ['attribute']], ['Auswahl mit unbekanntem Eintrag', rule('mutter', 'gewinde', { allowed: ['m7'] }), ['allowed']], ['Vorgabewert passt nicht', rule('mutter', 'hoehe', { defaultValue: -1 }), ['default']], ['Klassengrenze außerhalb', rule('mutter', 'blechdicke', { minValue: 60 }), ['limits']], ['Pflicht ab Ablösung', rule('mutter', 'hoehe', { requiredFrom: 'superseded' }), ['required_from']],
    ['Angabe einer Formel fehlt in der Klasse', rule('mutter', 'teilkreis', {}), ['? input_missing', '? input_missing']], ['Umrechnung geändert', s => ({ ...s, units: s.units.map(u => u.code === 'cm' ? { ...u, factor: .02 } : u) }), ['unit_changed']], ['Nummernkreis ohne Zähler', s => ({ ...s, numberSchemes: s.numberSchemes.map(n => n.key === 'part' ? { ...n, pattern: 'T-' } : n) }), ['number_pattern']], ['Liste soll eindeutig sein', attr('werkstoff', { isUnique: true }), ['unique']],
    ['Freigegebenes wieder öffnen', s => ({ ...s, transitions: [...s.transitions, { ...s.transitions[0]!, from: 'released', to: 'in_work' }] }), ['unlock']], ['Schutz der Freigabe abschalten', s => ({ ...s, states: s.states.map(x => x.key === 'released' ? { ...x, released: false } : x) }), ['state']], ['Freigeben nicht mehr möglich', s => ({ ...s, transitions: s.transitions.filter(t => t.to !== 'released') }), ['transition']],
  ])('erkennt: %s', (_, edit, expected) => expect(codes(edit).sort()).toEqual([...expected].sort()));
  it('nennt Stelle und Ursache in ganzen Sätzen', () => expect(lintSnapshot(attr('teilkreis', { formula: 'zaehnezahl * ' })(live), { live })[0]!.message).toEqual({ de: 'Teilkreisdurchmesser, Formel: Hier fehlt ein Wert (Stelle 14).', en: 'Pitch diameter, formula: Missing a value (position 14).' }));
});

describe('Vergleich und Vervollständigung', () => {
  it('erkennt Neues, Geändertes und Stillgelegtes, ohne geerbte Angaben mehrfach zu zählen', () => {
    const next = [add({ key: 'farbe', dataType: 'text' }), rule('normteil', 'farbe', {}), attr('masse', { maxValue: 100 }), (s: Snapshot) => ({ ...s, attributes: s.attributes.filter(a => a.key !== 'datenblatt') })].reduce((s, edit) => edit(s), live);
    expect(compareSnapshots(live, completeSnapshot(next, live)).map(c => `${c.action} ${c.kind} ${c.key}`)).toEqual(['changed attribute masse', 'added attribute farbe', 'retired attribute datenblatt', 'changed class normteil']);
    expect(compareSnapshots(live, completeSnapshot({ ...live, numberSchemes: live.numberSchemes.map(n => ({ ...n, nextValue: 1 })) }, live))).toEqual([]);
  });
  it('behält Listeneinträge, die im Entwurf fehlen, als stillgelegt', () => {
    const next = completeSnapshot({ ...live, lists: live.lists.map(l => l.key === 'gewinde' ? { ...l, items: l.items.slice(1) } : l) }, live), list = next.lists.find(l => l.key === 'gewinde')!;
    expect(list.items).toHaveLength(13);
    expect(list.items.find(i => i.key === 'm3')?.active).toBe(false);
  });
});

describe('Konfiguration als Datei', () => {
  it('kommt unverändert wieder heraus', () => {
    const file = importConfig(exportConfig(live, 7, new Date('2027-01-02T03:04:05Z')));
    expect(file).toEqual({ snapshot: live, release: 7, exportedAt: '2027-01-02T03:04:05.000Z' });
  });
  it.each([['{kaputt', 'beschädigt'], ['{"a":1}', 'keine Konfiguration dieses Systems'], ['{"format":"plm-konfiguration","version":9}', 'neueren Fassung'], ['{"format":"plm-konfiguration","version":1,"snapshot":{"units":[]}}', 'fehlt ein Teil'], ['null', 'keine Konfiguration']])('lehnt %s verständlich ab', (text, part) => expect(() => importConfig(text)).toThrow(part));
  it('ergänzt einen Stand, ohne anderes zu verlieren', () => {
    const only = { ...live, attributes: [{ ...live.attributes[0]!, label: { de: 'Material' } }], classes: [], lists: [{ ...live.lists.find(l => l.key === 'gewinde')!, items: [{ key: 'm42', label: { de: 'M42' }, sort: 99, active: true }] }] };
    const out = mergeConfig(live, only);
    expect(out.attributes).toHaveLength(live.attributes.length);
    expect(out.attributes[0]!.label.de).toBe('Material');
    expect(out.lists.find(l => l.key === 'gewinde')!.items).toHaveLength(14);
    expect(out.classes).toEqual(live.classes);
  });
});
