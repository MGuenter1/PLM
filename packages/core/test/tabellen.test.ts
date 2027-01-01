// Einlesen und Ausgeben am Beispielgetriebe: Rundreise, Prüflauf, Fehler je Zeile, Stücklisten über mehrere Ebenen
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ExportResult, Input, RouteName, StartExport, TableImportReport } from '@plm/contracts';
import { toProblem } from '@plm/core';
import { startSystem, until, type TestSystem } from '@plm/testdata/testing';
import type { Subject } from '../../testdata/src/people.ts';
import { readCsv } from '../src/io/csv.ts';
import { readXlsx } from '../src/io/xlsx.ts';

let s: TestSystem, area: Record<string, number>;
/** Ein Attribut von jeder Sorte an Drehteilen und zwei an Positionen */
const KINDS = ['text', 'longtext', 'number', 'integer', 'boolean', 'date', 'list', 'multilist', 'reference', 'link', 'range'] as const;
beforeAll(async () => {
  s = await startSystem({}, async db => {
    for (const k of KINDS) {
      await db.query(`insert into attribute_def (key, label, scope, data_type, list_key, ref_target, unit, decimals, state) values ($1, $2::jsonb, '{revision}', $3, $4, $5, $6, $7, 'active')`, [`x_${k}`, JSON.stringify({ de: /text/.test(k) ? 'Doppelt' : `X ${k}` }), k, /list/.test(k) ? 'werkstoffe' : null, k === 'reference' ? 'part' : null, k === 'number' || k === 'range' ? 'mm' : null, k === 'number' ? 3 : null]);
      await db.query(`insert into class_attribute (class_key, attribute_key, sort) values ('drehteil', $1, 900)`, [`x_${k}`]);
    }
    await db.query(`insert into attribute_def (key, label, scope, data_type, unit, decimals, state) values ('fuellmenge', '{"de":"Füllmenge"}', '{ebom_line}', 'number', 'l', 2, 'active'), ('einbau', '{"de":"Benennung"}', '{ebom_line}', 'text', null, null, 'active')`);
  }); area = Object.fromEntries((await s.db.query<{ key: string; id: number }>('select key, id from area')).map(a => [a.key, a.id])); });
afterAll(async () => { const errors = s?.errors ?? []; await s?.stop(); expect(errors).toEqual([]); });

const call = <N extends RouteName>(name: N, input: Input<N>, who: Subject = 'dev:alle') => s.app.call(name, input, { userId: s.user[who] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
async function upload(name: string, data: Uint8Array | string, who: Subject = 'dev:alle'): Promise<number> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data, start = await call('uploadStart', { body: { name, size: bytes.byteLength } }, who);
  if ('sha256' in start) return start.id;
  for (let nr = 0; nr * start.chunkSize < bytes.byteLength; nr++) await s.app.writeChunk(start.id, nr, bytes.slice(nr * start.chunkSize, (nr + 1) * start.chunkSize), { userId: s.user[who] });
  return (await call('uploadFinish', { upload: start.id, body: {} }, who)).id;
}
type Body = Omit<Input<'tableImport'>['body'], 'fileId' | 'dryRun'>;
const check = async (file: number | string, body: Body, who?: Subject) => call('tableImport', { body: { ...body, fileId: typeof file === 'number' ? file : await upload('liste.csv', file, who), dryRun: true } }, who);
/** Prüflauf und dann dasselbe wirklich */
async function run(file: number | string, body: Body, who?: Subject): Promise<TableImportReport> { const fileId = typeof file === 'number' ? file : await upload('liste.csv', file, who), { token } = await check(fileId, body, who); return call('tableImport', { body: { ...body, fileId, dryRun: false, token } }, who); }
async function exported(body: StartExport, who?: Subject): Promise<ExportResult & { bytes: Uint8Array }> {
  const { id } = await call('exportStart', { body }, who);
  await until(async () => { const j = await call('jobGet', { id, body: {} }, who); if (j.state === 'failed') throw new Error(JSON.stringify(j.error)); return j.state === 'done'; }, 20_000);
  const result = (await call('jobGet', { id, body: {} }, who)).result as ExportResult, reader = (await s.files.get(result.sha256)).getReader(), parts: Uint8Array[] = [];
  for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value!); }
  return { ...result, bytes: new Uint8Array(Buffer.concat(parts)) };
}
const allColumns = async () => (await call('configGet', { body: {} })).attributes.filter(a => a.state === 'active' && a.scope.some(x => x === 'part' || x === 'revision')).map(a => a.key);
const query = { filters: [], sort: [{ key: '$number', dir: 'asc' as const }], columns: [], facets: [], offset: 0, limit: 0 };
const texts = (r: TableImportReport) => r.errors.map(e => `${e.row} ${e.column ?? '-'}: ${e.message.de}`);

describe('Rundreise', () => {
  it('ausgeben und wieder einlesen ergibt keine Änderung: Bauteile als Excel und CSV, mit allen Attributen', async () => {
    const columns = await allColumns();
    for (const who of ['dev:alle', 'dev:leser'] as Subject[]) for (const format of ['xlsx', 'csv'] as const) {
      const file = await exported({ kind: 'parts', format, query, columns }, who);
      expect(file.rows).toBeGreaterThan(30); expect(file.name).toMatch(/^Bauteile_\d{4}-\d\d-\d\d\./);
      if (who !== 'dev:alle') continue;
      const report = await check(file.fileId, { target: 'parts' }, who);
      expect({ errors: texts(report), created: report.created, updated: report.updated, unchanged: report.unchanged }).toEqual({ errors: [], created: 0, updated: 0, unchanged: file.rows });
    }
  });
  it('auch für jede Sorte von Attribut, mit allem, was Excel und CSV schwerfällt', async () => {
    const other = (await call('partGet', { id: s.part['100411']!, body: {} })).part, made = await call('partCreate', { body: { classKey: 'drehteil', areaId: area['getriebe']!, name: 'Allerlei; "ß" – Ø 5', attrs: {
      x_text: '00012', x_longtext: '=SUMME(A1)\nzweite; "Zeile"\täöü', x_number: 1234.125, x_integer: -7, x_boolean: false, x_date: '2027-03-01', x_list: 'stahl', x_multilist: ['mineraloel', 'x6crnimoti17_12_2'], x_reference: other.id, x_link: 'https://example.com/a?b=1;2', x_range: { min: 0.5, max: 1000 } } } }).catch(e => { throw new Error(JSON.stringify(e.fields ?? String(e))); });
    const two = await call('partCreate', { body: { classKey: 'drehteil', areaId: area['getriebe']!, name: 'Allerlei zwei', attrs: { x_text: '1.3', x_boolean: true, x_range: { max: 1.234 }, x_number: 1.234, x_date: '1999-12-31', x_longtext: '-5' } } });
    for (const format of ['xlsx', 'csv'] as const) {
      const file = await exported({ kind: 'parts', format, revisionIds: [made.revision.id, two.revision.id], columns: KINDS.map(k => `x_${k}`).concat('laenge') });
      if (format === 'csv') { const text = new TextDecoder().decode(file.bytes); expect(text).toContain('Doppelt (x_longtext)'); expect(text).toContain('01.03.2027'); expect(text).toContain('"1234,125"'); expect(text).toContain("'=SUMME"); }
      const report = await check(file.fileId, { target: 'parts' });
      expect({ errors: texts(report), samples: report.samples, unchanged: report.unchanged }).toEqual({ errors: [], samples: [], unchanged: 2 });
      // Dieselbe Datei legt unter neuen Nummern dasselbe noch einmal an
      const columns = Object.fromEntries(report.columns.map(c => [c.header, c.used === '$number' || c.used === '$revision' ? '' : c.used ?? ''])), again = await check(file.fileId, { target: 'parts', mapping: columns });
      expect(texts(again)).toEqual([]); expect(again.samples[0]!.after).toMatchObject(made.revision.attrs); expect(again.samples[1]!.after).toMatchObject(two.revision.attrs);
    }
  });
  it('ebenso mit englischer Oberfläche', async () => {
    await call('mePatch', { body: { locale: 'en' } });
    const file = await exported({ kind: 'parts', format: 'csv', query, columns: await allColumns() }), report = await check(file.fileId, { target: 'parts' });
    await call('mePatch', { body: { locale: 'de' } });
    expect(new TextDecoder().decode(file.bytes)).toContain('Number,Rev.,Status,Name,Class');
    expect({ errors: texts(report), updated: report.updated, unchanged: report.unchanged }).toEqual({ errors: [], updated: 0, unchanged: file.rows });
  });
  it('und bei Stücklisten, ein- und mehrstufig', async () => {
    const revisionId = s.revision['100100B'] ?? s.revision['100100A']!;
    for (const multiLevel of [false, true]) for (const format of ['xlsx', 'csv'] as const) {
      const file = await exported({ kind: 'ebom', format, revisionId, multiLevel, columns: ['werkstoff', 'masse'] }), report = await check(file.fileId, { target: 'ebom', revisionId });
      expect({ errors: texts(report), created: report.created, updated: report.updated, missing: report.missing, removed: report.removed }).toEqual({ errors: [], created: 0, updated: 0, missing: 0, removed: 0 });
      expect(report.unchanged).toBeGreaterThan(multiLevel ? 20 : 3);
    }
  });
});

describe('Bauteile einlesen', () => {
  const head = 'Nummer;Benennung;Klasse;Bereich;Werkstoff;Länge [cm];Durchmesser [mm]';
  it('legt an und ändert, rechnet die Einheit der Überschrift um und lässt sich nur mit dem Abdruck ausführen', async () => {
    const csv = `Stand 1.1.2027\n\n${head}\n;Bolzen ä ß;Drehteil;Getriebe;C45;12,5;8\nALT-77;Hülse „Ö“;Drehteil;Getriebe;C45;1,25;30\n`, file = await upload('teile.csv', csv), first = await check(file, { target: 'parts' });
    expect(texts(first)).toEqual([]); expect(first).toMatchObject({ rows: 2, created: 2, updated: 0, done: false });
    expect(first.columns.map(c => c.used)).toEqual(['$number', '$name', '$class', '$area', 'werkstoff', 'laenge', 'durchmesser']);
    expect(first.samples[0]).toMatchObject({ row: 4, action: 'created', after: { laenge: 125, werkstoff: 'c45' } });
    const open = { target: 'parts' as const, fileId: file, dryRun: false };
    expect((await problem(call('tableImport', { body: open }))).fields![0]!.path).toBe('token');
    expect((await problem(call('tableImport', { body: { ...open, token: 'falsch' } }))).code).toBe('conflict');
    const done = await call('tableImport', { body: { ...open, token: first.token } });
    expect(done).toMatchObject({ created: 2, done: true }); expect(done.undoToken).toBeUndefined();
    const [row] = (await call('partsQuery', { body: { ...query, text: 'ALT-77', columns: ['laenge'], limit: 5 } })).rows;
    expect(row).toMatchObject({ number: 'ALT-77', name: 'Hülse „Ö“', attrs: { laenge: 12.5 } });
    expect((await call('partHistory', { id: row!.id, body: {} }))[0]).toMatchObject({ action: 'created', note: 'Eingelesen aus teile.csv' });
    // Ändern und zurücknehmen
    const change = await run('Nummer;Länge;Verwendung;Benennung\nALT-77;13;Läuft aus;Hülse\n', { target: 'parts' });
    expect(change).toMatchObject({ updated: 1, done: true, samples: [{ before: { laenge: 12.5, $usage: 'active' }, after: { laenge: 13, $usage: 'phase_out', $name: 'Hülse' } }] });
    expect(await call('bulkUndo', { body: { token: change.undoToken! } })).toMatchObject({ changed: 1, skipped: 0 });
    expect((await call('partGet', { id: row!.id, body: {} }))).toMatchObject({ part: { usage: 'active' }, revision: { name: 'Hülse „Ö“', attrs: { laenge: 12.5 } } });
  });
  it('nennt jeden Fehler mit Zeile und Spalte und ändert dann nichts', async () => {
    const csv = `${head};Revision\nALT-77;;;;Holz;1.234;x;\nALT-77;;;;;;;\n;Neu;Gibtsnicht;Getriebe;;;;\n;Neu;;;;;;\nA B;Neu;Drehteil;Getriebe;;;;\nALT-77b;Neu;Drehteil;Mond;;;;\n`, r = await check(csv, { target: 'parts' });
    expect(texts(r)).toEqual(expect.arrayContaining([expect.stringMatching(/^2 Werkstoff: „Holz“ steht nicht/), expect.stringMatching(/^2 Länge \[cm\]: .*nicht eindeutig/), expect.stringMatching(/^2 Durchmesser \[mm\]: .*keine Zahl/), expect.stringMatching(/^3 Nummer: .*Zeile 2/), expect.stringMatching(/^4 Klasse/), expect.stringMatching(/^5 Klasse: .*fehlt/), expect.stringMatching(/^5 Bereich: .*fehlt/), expect.stringMatching(/^6 Nummer/), expect.stringMatching(/^7 Bereich/)]));
    expect(r.failed).toBe(6);
    expect((await problem(run(csv, { target: 'parts' }))).code).toBe('validation');
  });
  it('warnt vor doppelten Zeilen und vor Teilen, die es schon gibt, und nennt danach die vergebenen Nummern', async () => {
    const csv = 'Benennung;Klasse;Bereich;Länge;Ø;Gewicht (kg)\nDistanzhülse 45;Drehteil;Getriebe;45;30;0,21\nDistanzhülse 60;Drehteil;Getriebe;60;30;0,28\nDistanzhülse  45;Drehteil;Getriebe;45;30;0,21\n', warned = (r: TableImportReport) => r.warnings.map(x => `${x.row}: ${x.message.de}`);
    const first = await check(csv, { target: 'parts' });
    expect(first.columns.map(c => c.used)).toEqual(['$name', '$class', '$area', 'laenge', 'durchmesser', 'masse']);
    expect(warned(first)).toEqual([expect.stringMatching(/^4: .*schon in Zeile 2/)]);
    const done = await run(csv.split('\n').slice(0, 3).join('\n'), { target: 'parts' }), numbers = done.samples.map(x => x.number);
    expect(new Set(numbers.filter(Boolean)).size).toBe(2);
    expect((await call('partsQuery', { body: { ...query, text: numbers[1]!, limit: 5 } })).rows.map(r => r.name)).toEqual(['Distanzhülse 60']);
    // Dieselbe Datei ein zweites Mal
    expect(warned(await check(csv, { target: 'parts' }))).toEqual([expect.stringContaining(numbers[0]!), expect.stringContaining(numbers[1]!), expect.stringMatching(/^4: /), expect.stringMatching(/^4: /)]);
  });
  it('überspringt fehlerhafte Zeilen nur auf Wunsch, leere Zellen löschen nur auf Wunsch', async () => {
    const csv = 'Nummer;Länge;Werkstoff\nALT-77;;C45\nFEHLT-1;3;\n';
    expect(await check(csv, { target: 'parts' })).toMatchObject({ unchanged: 1, failed: 1 });
    const done = await run(csv, { target: 'parts', skipErrors: true, clearEmpty: true });
    expect(done).toMatchObject({ done: true, updated: 1, failed: 1, samples: [{ after: { laenge: null } }] });
    await call('bulkUndo', { body: { token: done.undoToken! } });
  });
  it('bemerkt verlorene Nullen, freigegebene Stände und eine ältere Revision', async () => {
    await run(`${head}\n007;Agent;Drehteil;Getriebe;C45;1;2\n`, { target: 'parts' });
    const [free] = await s.db.query<{ number: string; code: string }>("select p.number, r.code from part p join part_revision r on r.id = p.latest_revision_id where r.state = 'released' and r.attrs ? 'laenge' order by p.number limit 1");
    const r = await check(`Nummer;Rev.;Länge\n7;;3\n${free!.number};${free!.code};77777\nALT-77;Q;5`, { target: 'parts', classKey: 'drehteil', areaId: area['getriebe']! });
    expect(texts(r)).toEqual([expect.stringMatching(/^2 Nummer: 7 gibt es nicht, aber 007/), expect.stringMatching(/^3 Länge: .*gesperrt/), expect.stringMatching(/^4 Rev\.: .*Revision Q/)]);
  });
  it('prüft eindeutige Werte vorab und hält die Rechte ein', async () => {
    const key = (await call('configGet', { body: {} })).attributes.find(a => a.isUnique && a.state === 'active' && a.origin === 'manual')?.key;
    if (key) { const r = await check(`Nummer;${key}\nALT-77;4711\n007;4711\n`, { target: 'parts' }); expect(texts(r)).toEqual([expect.stringMatching(/^3 .*steht schon in Zeile 2/)]); }
    expect((await problem(check('Nummer\nALT-77', { target: 'parts' }, 'dev:leser'))).code).toBe('forbidden');
    const mine = await upload('liste.csv', 'Nummer;Länge\nALT-77;5\n');
    expect((await problem(check(mine, { target: 'parts' }, 'dev:konstruktion'))).code).toBe('not_found');   // fremde Dateien
    const [secret] = await s.db.query<{ number: string }>("select p.number from part p join area a on a.id = p.area_id where a.restricted limit 1");
    if (secret) expect(texts(await check(`Nummer;Länge\n${secret.number};5\n`, { target: 'parts' }, 'dev:getriebe'))).toEqual([expect.stringMatching(/nicht einsehbar/)]);
  });
  it('folgt einer eigenen Zuordnung und verlangt eine brauchbare Spalte', async () => {
    const csv = 'Teil;Maß\nALT-77;17\n', r = await check(csv, { target: 'parts' });
    expect(r.errors[0]!.message.de).toMatch(/Es fehlt eine Spalte/);
    expect(await check(csv, { target: 'parts', mapping: { Teil: '$number', Maß: 'laenge' } })).toMatchObject({ updated: 1, samples: [{ after: { laenge: 17 } }] });
    expect((await problem(check(csv, { target: 'parts', mapping: { Teil: '$number', Maß: '$number' } }))).fields![0]!.code).toBe('twice');
    expect((await problem(check(await upload('a.xls', 'x'), { target: 'parts' }))).message.de).toMatch(/\.xlsx/);
  });
});

describe('Stücklisten einlesen', () => {
  let top: { partId: number; revisionId: number; number: string }, sub: typeof top;
  const create = async (name: string, number = '') => { await run(`Nummer;Benennung;Klasse;Bereich\n${number};${name};Baugruppe;Getriebe\n`, { target: 'parts' }); const [r] = await s.db.query<typeof top>('select p.id as "partId", r.id as "revisionId", p.number from part p join part_revision r on r.id = p.latest_revision_id where r.name = $1', [name]); return r!; };
  const lines = async (id: number) => (await call('ebomLines', { id, body: {} })).lines.map(l => [l.findNo, l.part.number, l.asRequired ? 'n. B.' : l.quantity, l.unit]);
  it('füllt mehrere Ebenen auf einmal und lässt sich zurücknehmen', async () => {
    top = await create('Einlesen oben', 'E-OBEN'); sub = await create('Einlesen unten', 'E-UNTEN');
    const csv = 'Ebene;Pos.;Nummer;Menge;Einheit;Alternativteile;Füllmenge [l]\n1;10;E-UNTEN;2;;;1,25\n2;10;ALT-77;4;;007;\n2;20;007;1;Stk;;\n1;20;ALT-77;nach Bedarf;;;\n1;30;E-UNTEN;1;;;\n2;10;ALT-77;4;;007;\n2;20;007;1;Stk;;\n', body = { target: 'ebom' as const, revisionId: top.revisionId }, done = await run(csv, body);
    expect(done).toMatchObject({ done: true, created: 5, errors: [] });
    expect(await lines(top.revisionId)).toEqual([[10, 'E-UNTEN', 2, 'Stk'], [20, 'ALT-77', 'n. B.', 'Stk'], [30, 'E-UNTEN', 1, 'Stk']]); expect(await lines(sub.revisionId)).toEqual([[10, 'ALT-77', 4, 'Stk'], [20, '007', 1, 'Stk']]);
    expect(await check(csv, body)).toMatchObject({ created: 0, updated: 0, unchanged: 5, missing: 0 });
    for (const format of ['xlsx', 'csv'] as const) { const file = await exported({ kind: 'ebom', format, revisionId: top.revisionId, multiLevel: true, columns: ['laenge'] }); expect((format === 'xlsx' ? readXlsx(file.bytes) : readCsv(file.bytes)).rows[0]).toEqual(['Ebene', 'Pos.', 'Nummer', 'Rev.', 'Status', 'Benennung', 'Menge', 'Einheit', 'Alternativteile', 'Benennung (einbau)', 'Füllmenge [l]', 'Länge [mm]']); const again = await check(file.fileId, body); expect({ e: texts(again), s: again.samples, n: again.unchanged, m: again.missing }).toEqual({ e: [], s: [], n: 5, m: 0 }); }
    const next = await run('Ebene;Pos.;Nummer;Menge\n1;10;E-UNTEN;3\n2;15;ALT-77;4\n1;20;007;5\n', { ...body, removeMissing: true });
    expect(next).toMatchObject({ updated: 3, removed: 2 });
    expect(await lines(top.revisionId)).toEqual([[10, 'E-UNTEN', 3, 'Stk'], [20, '007', 5, 'Stk']]); expect(await lines(sub.revisionId)).toEqual([[15, 'ALT-77', 4, 'Stk']]);
    await call('ebomEditMany', { body: { edits: next.undo! } });
    expect(await check(csv, body)).toMatchObject({ created: 0, updated: 0, unchanged: 5 });
  });
  it('meldet Fehler an der Zeile, auch die aus dem Bearbeiten, und Kreise', async () => {
    const body = { target: 'ebom' as const, revisionId: top.revisionId };
    expect(texts(await check('Pos.;Nummer;Menge;Einheit\n10;E-UNTEN;viel;\n20;GIBTSNICHT;1;\n40;;1;\n50;007;1;Fuder\n', body))).toEqual([expect.stringMatching(/^2 Menge/), expect.stringMatching(/^3 Nummer/), expect.stringMatching(/^4 Nummer/), expect.stringMatching(/^5 Einheit/)]);
    expect(texts(await check('Pos.;Nummer;Menge;Einheit\n10;E-UNTEN;1,5;\n60;007;1;kg\n', body))).toEqual([expect.stringMatching(/^2 Menge: Bitte eine ganze Zahl/), expect.stringMatching(/^3 Einheit/)]);
    expect(texts(await check('Pos.;Nummer;Menge\n10;E-OBEN;1\n', { target: 'ebom', revisionId: sub.revisionId }))[0]).toMatch(/enthält/);
    expect(texts(await check('Ebene;Nummer;Menge\n1;E-UNTEN;1\n3;007;1\n', body))).toEqual([expect.stringMatching(/^3 Ebene/)]);
    const [done] = await s.db.query<{ id: number; number: string }>("select r.id, c.number from ebom_line l join part_revision r on r.id = l.revision_id join part c on c.id = l.child_part_id where r.state = 'released' and l.quantity = 1 limit 1");
    expect(texts(await check(`Nummer;Menge\n${done!.number};99\n`, { target: 'ebom', revisionId: done!.id }))).toEqual([expect.stringMatching(/gesperrt/)]);
  });
});

describe('Ausgeben', () => {
  it('nimmt Filter, Sortierung, Spalten und Auswahl', async () => {
    const file = await exported({ kind: 'parts', format: 'xlsx', query: { ...query, filters: [{ key: '$class', op: 'in', values: ['drehteil'] }], sort: [{ key: 'laenge', dir: 'desc' }] }, columns: ['laenge', 'werkstoff'] }), { rows } = readXlsx(file.bytes);
    expect(rows[0]).toEqual(['Nummer', 'Rev.', 'Status', 'Benennung', 'Klasse', 'Bereich', 'Verwendung', 'Einheit', 'Länge [mm]', 'Werkstoff']);
    const found = rows.slice(1).map(r => r[8]).filter(v => typeof v === 'number'); expect(found.length).toBeGreaterThan(2); expect(found).toEqual([...found].sort((a, b) => b - a)); expect(new Set(rows.slice(1).map(r => r[4]))).toEqual(new Set(['Drehteil']));
    const two = await exported({ kind: 'parts', format: 'csv', revisionIds: [s.revision['100411C']!, s.revision['100100A']!] }); expect(readCsv(two.bytes).rows.map(r => r[0])).toEqual(['Nummer', '100411', '100100']);
  });
  it('gibt den Gesamtbedarf aus: jedes Teil einmal, mit Masse und dem, was der Einkauf braucht', async () => {
    const revisionId = s.revision['100100A']!, file = await exported({ kind: 'ebom', format: 'xlsx', revisionId, totals: true }), { rows } = readXlsx(file.bytes), totals = await call('ebomTotals', { id: revisionId, body: {} });
    const at = rows.findIndex(r => r[0] === 'Nummer'), head = rows[at]!, col = (name: string) => head.indexOf(name);
    expect(head).toEqual(expect.arrayContaining(['Menge', 'Einheit', 'Masse gesamt [kg]', 'Beschaffung', 'Lieferant', 'Bestellnummer']));
    expect(file.name).toMatch(/^Gesamtbedarf_100100_A/); expect(file.rows).toBe(totals.rows.length);
    for (const t of totals.rows.filter(x => !x.part.hidden && !x.asRequired)) { const row = rows.find(r => r[0] === t.part.number)!; expect([row[col('Menge')], row[col('Masse gesamt [kg]')] ?? undefined]).toEqual([t.quantity, t.mass]); }
  });
  it('schreibt Vergleich und PDF, und sagt, was fehlt', async () => {
    const side = (revisionId: number) => ({ kind: 'ebom' as const, revisionId, rule: 'latest' }), [a, b] = (await s.db.query<{ id: number }>("select r.id from part_revision r join part p on p.id = r.part_id where p.number = '100100' order by r.seq")).map(r => r.id);
    const cmp = await exported({ kind: 'compare', format: 'csv', compare: { left: side(a!), right: side(b ?? a!) }, multiLevel: false }); expect(readCsv(cmp.bytes).rows[0]!.slice(0, 2)).toEqual(['Änderung', 'In Baugruppe']); expect(cmp.rows).toBeGreaterThan(0);
    const pdf = await exported({ kind: 'ebom', format: 'pdf', revisionId: a!, multiLevel: true }); expect(new TextDecoder().decode(pdf.bytes.slice(0, 5))).toBe('%PDF-'); expect(pdf.name).toMatch(/^Stueckliste_100100_[A-Z]\.pdf$/);
    expect((await problem(call('exportStart', { body: { kind: 'ebom', format: 'csv' } }))).fields![0]!.path).toBe('revisionId');
    expect((await problem(call('exportStart', { body: { kind: 'parts', format: 'csv', revisionIds: [], columns: ['gibtsnicht'] } }))).fields![0]!.path).toBe('columns');
  });
  it('verrät nichts aus gesperrten Bereichen', async () => {
    const all = await exported({ kind: 'parts', format: 'csv', query }), less = await exported({ kind: 'parts', format: 'csv', query }, 'dev:getriebe'), secret = (await s.db.query<{ number: string }>('select p.number from part p join area a on a.id = p.area_id where a.restricted')).map(r => r.number);
    const numbers = readCsv(less.bytes).rows.map(r => String(r[0])); expect(numbers.filter(n => secret.includes(n))).toEqual([]); expect(all.rows).toBeGreaterThanOrEqual(less.rows);
  });
});
