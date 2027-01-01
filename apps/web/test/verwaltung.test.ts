// Rechnen der Verwaltung ohne Oberfläche: Entwurf bearbeiten, Bedingungen, Benennung, Einlesen, gleichzeitiges Arbeiten
import { deflateRawSync } from 'node:zlib';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { Config } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { compareSnapshots, lintSnapshot, mergeSnapshots, type Snapshot } from '@plm/core/config-draft';
import { startSystem } from '@plm/testdata/testing';
import { ClientError } from '../src/client/error.ts';
import { readCondition, writeCondition } from '../src/features/admin/condition.ts';
import { DraftStore } from '../src/features/admin/draft.ts';
import { applyItems, readItems } from '../src/features/admin/items.ts';
import * as m from '../src/features/admin/model.ts';
import { readText, readXlsx } from '../src/features/admin/sheet.ts';
import { readTemplate, writeTemplate } from '../src/features/admin/template.ts';

let live: Config;
beforeAll(async () => { const system = await startSystem(); live = await system.app.call('configGet', { body: {} }, { userId: system.user['dev:alle'] }); await system.stop(); });
const names = (s: Snapshot, key: string) => entriesOf(s, key).map(e => e.def.key);

describe('Entwurf bearbeiten', () => {
  it('legt Attribut, Liste, Pflicht und Bedingung an, ohne dass die Prüfung etwas beanstandet', () => {
    let s: Snapshot = { ...live, attributes: [...live.attributes, m.newAttribute(live, 'Härteverfahren', 'list')] };
    const list = m.addList(s, 'Härteverfahren');
    s = m.setList(list.snapshot, list.key, l => m.addItems(l, ['Einsatzgehärtet', 'Nitriert', 'Einsatzgehärtet']));
    s = m.setAttribute(s, 'haerteverfahren', { listKey: list.key, visibleIf: "werkstoff = '16mncr5'" });
    s = m.setRule(m.addToClass(s, 'bauteil', 'haerteverfahren'), 'bauteil', 'haerteverfahren', { requiredFrom: 'released' });
    expect(s.lists.find(l => l.key === list.key)!.items.map(i => i.key)).toEqual(['einsatzgehaertet', 'nitriert']);
    expect(names(s, 'zahnrad')).toContain('haerteverfahren');
    expect(lintSnapshot(s, { live, roles: live.roles.map(r => r.key) }).filter(f => f.severity === 'error')).toEqual([]);
    expect(compareSnapshots(live, s).map(c => `${c.kind} ${c.action}`).sort()).toEqual(['attribute added', 'class changed', 'list added']);
  });
  it('macht eine geerbte Regel zur eigenen und wieder zurück', () => {
    const entry = entriesOf(live, 'zahnrad').find(e => e.rule.inheritedFrom)!, key = entry.def.key, own = m.setRule(live, 'zahnrad', key, { requiredFrom: 'in_work' });
    expect(entriesOf(own, 'zahnrad').find(e => e.def.key === key)!.rule).toMatchObject({ requiredFrom: 'in_work' });
    expect(entriesOf(own, entry.rule.inheritedFrom!).find(e => e.def.key === key)!.rule).toEqual(entriesOf(live, entry.rule.inheritedFrom!).find(e => e.def.key === key)!.rule);
    expect(compareSnapshots(live, m.removeFromClass(own, 'zahnrad', key))).toEqual([]);
  });
  it('entfernt beim Wechsel der Art, was nicht mehr passt', () => {
    const number = live.attributes.find(a => a.dataType === 'number' && a.unit)!, s = m.setType(live, number.key, 'text'), def = s.attributes.find(a => a.key === number.key)!;
    expect(def).toMatchObject({ dataType: 'text', facet: false });
    expect([def.unit, def.minValue, def.maxValue, def.decimals]).toEqual([undefined, undefined, undefined, undefined]);
  });
  it('legt Vorhandenes still und löscht nur, was es noch nirgends gibt', () => {
    const key = live.attributes[0]!.key, fresh = { ...live, attributes: [...live.attributes, m.newAttribute(live, 'Neu', 'text')] };
    expect(m.dropAttribute(fresh, live, key).attributes.find(a => a.key === key)!.state).toBe('retired');
    expect(m.dropAttribute(fresh, live, 'neu').attributes.some(a => a.key === 'neu')).toBe(false);
    expect(compareSnapshots(live, m.resetAttribute(m.dropAttribute(live, live, key), live, key))).toEqual([]);
  });
  it('nennt Klassen, deren Benennung sich ändert, auch die erbenden', () => {
    expect(m.renamedClasses(live, live)).toEqual([]);
    expect(m.renamedClasses(live, m.setClass(live, 'zahnrad', { nameRule: "concat($class, ' X')" })).map(c => c.key)).toContain('zahnrad');
  });
});

describe('Bedingungen', () => {
  it.each(["a = 'x'", "a = 'x' or a = 'y'", "(a = 'x' or a = 'y') and b > 3", 'a != null and b = null', "a != null and a != 'x' and a != 'y'", 'a = true or b <= -2'])('%s lässt sich als Auswahl zeigen und zurückschreiben', text => {
    const read = readCondition(text);
    expect(read).not.toBeNull();
    expect(writeCondition(read!)).toBe(text);
  });
  it.each(["a != 'x'", 'not a', 'a + b > 3', "lower(a) = 'x'", "a = 'x' and (b = 1 or c = 2)", 'a = '])('%s bleibt eine Formel', text => expect(readCondition(text)).toBeNull());
  it('lässt unfertige Zeilen weg und schützt Anführungszeichen', () => {
    expect(writeCondition({ join: 'and', tests: [{ key: 'a', op: 'in', values: [] }, { key: 'b', op: 'in', values: ["O'Neil"] }] })).toBe("b = 'O\\'Neil'");
    expect(readCondition("b = 'O\\'Neil'")?.tests[0]!.values).toEqual(["O'Neil"]);
  });
  it('liest alle Bedingungen der Beispieldaten', () => { for (const a of live.attributes) if (a.visibleIf) expect(readCondition(a.visibleIf), a.visibleIf).not.toBeNull(); });
});

describe('Benennung als Text', () => {
  it('ist hin und zurück gleich', () => { const text = "{klasse} {norm} – d'{laenge}"; expect(readTemplate(writeTemplate(text)!)).toBe(text); });
  it('erkennt offene Klammern und Rechenregeln', () => { expect(writeTemplate('{klasse')).toBeNull(); expect(writeTemplate('{}')).toBeNull(); expect(writeTemplate('')).toBe(''); expect(readTemplate('concat($class, a + 1)')).toBeNull(); });
});

/** Kleinste gültige Excel-Datei, gepackt wie von Excel */
function xlsx(files: Record<string, string>): Uint8Array {
  const parts: Buffer[] = [], list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text), data = deflateRawSync(raw), head = Buffer.alloc(30), dir = Buffer.alloc(46), file = Buffer.from(name);
    head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(8, 8); head.writeUInt32LE(data.length, 18); head.writeUInt32LE(raw.length, 22); head.writeUInt16LE(file.length, 26);
    dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(8, 10); dir.writeUInt32LE(data.length, 20); dir.writeUInt32LE(raw.length, 24); dir.writeUInt16LE(file.length, 28); dir.writeUInt32LE(at, 42);
    parts.push(head, file, data); list.push(dir, file); at += head.length + file.length + data.length;
  }
  const dir = Buffer.concat(list), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(list.length / 2, 8); end.writeUInt16LE(list.length / 2, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, dir, end]);
}
describe('Tabellen einlesen', () => {
  const book = { 'xl/workbook.xml': '<workbook><sheets><sheet name="A" sheetId="1" r:id="rId7"/></sheets></workbook>', 'xl/_rels/workbook.xml.rels': '<Relationships><Relationship Id="rId7" Target="worksheets/erste.xml"/></Relationships>' };
  it('liest Excel mit gemeinsamen Texten, Lücken und Zahlen', async () => {
    const bytes = xlsx({ ...book, 'xl/sharedStrings.xml': '<sst><si><t>Bezeichnung</t></si><si><r><t>Ver</t></r><r><t xml:space="preserve">zinkt &amp; blau</t></r></si></sst>', 'xl/worksheets/erste.xml': '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1" t="inlineStr"><is><t>Englisch</t></is></c></row><row r="2"><c r="A2" t="s"><v>1</v></c><c r="C2"><v>12.5</v></c></row></sheetData></worksheet>' });
    expect(await readXlsx(bytes)).toEqual([['Bezeichnung', '', 'Englisch'], ['Verzinkt & blau', '', '12.5']]);
  });
  it('lehnt anderes ab', async () => { await expect(readXlsx(new Uint8Array(100))).rejects.toThrow('zip'); await expect(readXlsx(xlsx({ 'a.txt': 'x' }))).rejects.toThrow('sheet'); });
  it('liest CSV und Zwischenablage', () => {
    expect(readText('Name;Englisch\r\n"Blau; matt";"a ""b"""')).toEqual([['Name', 'Englisch'], ['Blau; matt', 'a "b"']]);
    expect(readText('Rot\tred\nBlau, matt\tblue')).toEqual([['Rot', 'red'], ['Blau, matt', 'blue']]);
  });
  it('erkennt Neues, Geändertes, Doppeltes und Leeres', () => {
    const list: m.List = { key: 'farbe', label: { de: 'Farbe' }, active: true, items: [{ key: 'rot', label: { de: 'Rot' }, sort: 10, active: true }, { key: 'alt', label: { de: 'Alt' }, sort: 20, active: true }] };
    const rows = readItems([['Bezeichnung', 'Schlüssel', 'Englisch'], ['Rot', '', 'red'], ['Blau', 'b1', ''], ['blau', '', ''], ['', '', 'x']], list);
    expect(rows.map(r => r.state)).toEqual(['changed', 'new', 'twice', 'empty']);
    const next = applyItems(list, rows, true);
    expect(next.items.map(i => [i.key, i.label.en, i.active])).toEqual([['rot', 'red', true], ['alt', undefined, false], ['b1', undefined, true]]);
    expect(applyItems(list, rows, false).items.find(i => i.key === 'alt')!.active).toBe(true);
  });
});

describe('Gleichzeitig arbeiten', () => {
  const rename = (key: string, de: string) => (s: Snapshot) => m.setAttribute(s, key, { label: { de } });
  it('führt Änderungen an verschiedenen Stellen zusammen und meldet dieselbe Stelle', () => {
    const [a, b] = live.attributes.map(x => x.key) as [string, string], both = mergeSnapshots(live, rename(a, 'Meins')(live), rename(b, 'Deins')(live));
    expect(both.clashes).toEqual([]);
    expect(both.snapshot.attributes.slice(0, 2).map(x => x.label.de)).toEqual(['Meins', 'Deins']);
    const same = mergeSnapshots(live, rename(a, 'Meins')(live), rename(a, 'Deins')(live));
    expect(same.snapshot.attributes[0]!.label.de).toBe('Meins');
    expect(same.clashes[0]!.slice(0, 2)).toEqual(['attributes', a]);
  });
  it('speichert nach kurzer Pause, überträgt auf einen fremden Stand und nimmt nur die eigene Eingabe zurück', async () => {
    const [a, b] = live.attributes.map(x => x.key) as [string, string], other = rename(b, 'Fremd')(live), sent: { version: number; snapshot: Snapshot }[] = [];
    const call = vi.fn(async (name: string, input: { body: { version: number; snapshot: Snapshot } }) => {
      if (name !== 'draftPut') throw new Error(name);
      if (input.body.version !== 4) throw new ClientError({ code: 'conflict', status: 409, message: { de: 'Zu alt' }, requestId: 'x', current: { base: 1, version: 4, snapshot: other } });
      sent.push(input.body);
      return { version: 4 };
    });
    const store = new DraftStore({ call } as never, live, { base: 1, version: 3, snapshot: live }), undo = store.edit(rename(a, 'Meins'));
    expect(store.get().saving).toBe('waiting');
    expect(await store.flush()).toBe(true);
    expect(sent.at(-1)!.snapshot.attributes.slice(0, 2).map(x => x.label.de)).toEqual(['Meins', 'Fremd']);
    undo();
    expect(await store.flush()).toBe(true);
    expect(sent.at(-1)!.snapshot.attributes.slice(0, 2).map(x => x.label.de)).toEqual([live.attributes[0]!.label.de, 'Fremd']);
  });
  it('behält die Eingabe, wenn das Speichern scheitert', async () => {
    const store = new DraftStore({ call: async () => { throw new ClientError({ code: 'unavailable', status: 503, message: { de: 'Weg' }, requestId: 'x' }); } } as never, live, { base: 1, version: 0, snapshot: live });
    store.edit(rename(live.attributes[0]!.key, 'Meins'));
    expect(await store.flush()).toBe(false);
    expect(store.get()).toMatchObject({ saving: 'failed', problem: { code: 'unavailable' } });
    expect(store.get().snapshot.attributes[0]!.label.de).toBe('Meins');
  });
});
