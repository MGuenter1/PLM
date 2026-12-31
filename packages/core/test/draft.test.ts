import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttributeDef, Attrs, AttrValue, ConfigCheck, Input, Output, PartClass, RouteName } from '@plm/contracts';
import { createApp, readSnapshot, resolveClasses, toProblem, type Snapshot } from '@plm/core';
import { memoryFiles, memoryUploads, startSystem, until, type TestSystem } from '@plm/testdata/testing';
import { generateParts } from '@plm/testdata/generator';

let s: TestSystem;
beforeEach(async () => { s = await startSystem(); });
afterEach(async () => { expect(s.errors).toEqual([]); await s.stop(); });

type Rule = PartClass['attributes'][number];
type Edit = (x: Snapshot) => Snapshot;
const admin = () => ({ userId: s.user['dev:administration'] });
const call = <N extends RouteName>(name: N, input: Input<N>, who = admin()): Promise<Output<N>> => s.app.call(name, input, who);
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const attr = (key: string, set: Partial<AttributeDef>): Edit => x => ({ ...x, attributes: x.attributes.map(a => a.key === key ? JSON.parse(JSON.stringify({ ...a, ...set })) as AttributeDef : a) });
const add = (def: Partial<AttributeDef> & Pick<AttributeDef, 'key' | 'dataType'>): Edit => x => ({ ...x, attributes: [...x.attributes, { label: { de: def.key }, sort: 5, scope: ['revision'], isUnique: false, filterable: true, facet: true, editableAfterRelease: false, origin: 'manual', state: 'active', ...def }] });
const rule = (cls: string, attributeKey: string, set: Partial<Rule> | null): Edit => x => ({ ...x, classes: resolveClasses(x.classes.map(c => c.key === cls ? { ...c, attributes: [...c.attributes.filter(a => a.attributeKey !== attributeKey), ...(set ? [{ attributeKey, sort: 5, ...set }] : [])] } : c)) });
const save = async (...edits: Edit[]) => { const draft = await call('draftGet', { body: {} }); return (await call('draftPut', { body: { version: draft.version, snapshot: edits.reduce((x, edit) => edit(x), draft.snapshot) } })).version; };
const publish = async (...edits: Edit[]) => { const version = await save(...edits), report = await call('draftCheck', { body: {} }); return { report, release: await call('draftPublish', { body: { version, note: 'Test' } }) }; };
const check = async (...edits: Edit[]) => { await save(...edits); return call('draftCheck', { body: {} }); };
const found = (r: ConfigCheck, code: string) => r.findings.find(f => f.code === code);
const revision = async (name: string) => (await s.db.query<{ attrs: Attrs; version: number }>('select attrs, version from part_revision where id = $1', [s.revision[name]]))[0]!;
const setValue = (name: string, patch: Attrs) => s.db.query('update part_revision set attrs = attrs || $2::jsonb where id = $1', [s.revision[name], JSON.stringify(patch)]);
const jobsDone = () => until(async () => !(await s.db.query("select 1 as x from job where state in ('waiting', 'running')")).length);

describe('Entwurf', () => {
  it('entsteht beim ersten Speichern, zählt Versionen und meldet gleichzeitige Änderungen', async () => {
    const start = await call('draftGet', { body: {} });
    expect([start.base, start.version]).toEqual([1, 0]);
    const snapshot = attr('masse', { maxValue: 500 })(start.snapshot);
    expect(await call('draftPut', { body: { version: 0, snapshot } })).toEqual({ version: 1 });
    expect(await problem(call('draftPut', { body: { version: 0, snapshot } }))).toMatchObject({ code: 'conflict', current: { version: 1 } });
    expect(await call('draftPut', { body: { version: 1, snapshot } })).toEqual({ version: 1 });   // nichts Neues, keine neue Version
    expect(await call('draftPut', { body: { version: 1, snapshot: attr('masse', { maxValue: 400 })(snapshot) } })).toEqual({ version: 2 });
    expect(await problem(call('draftPut', { body: { version: 1, snapshot } }))).toMatchObject({ code: 'conflict', current: { version: 2, base: 1 } });
    // Niemand außer der Administration merkt etwas
    expect((await call('configGet', { body: {} })).attributes.find(a => a.key === 'masse')?.maxValue).toBeUndefined();
    expect((await call('configReleases', { body: {} })).map(r => r.state)).toEqual(['draft', 'published']);
    await call('draftDiscard', { body: {} });
    await call('draftDiscard', { body: {} });
    expect((await call('draftGet', { body: {} })).version).toBe(0);
    expect((await s.db.query<{ action: string }>("select action from event where object_type = 'config' order by id")).map(e => e.action)).toEqual(['draft_created', 'draft_saved', 'draft_discarded']);
  });
  it('verlangt das Recht für alle Bereiche', async () => {
    for (const who of ['dev:leser', 'dev:konstruktion'] as const) expect(await problem(call('draftGet', { body: {} }, { userId: s.user[who] }))).toMatchObject({ code: 'forbidden' });
    await s.db.query("insert into role_assignment (user_id, role_key, area_id) select $1, 'admin', id from area where key = 'getriebe'", [s.user['dev:getriebe']]);
    await until(async () => (await problem(call('draftGet', { body: {} }, { userId: s.user['dev:getriebe'] }))).code === 'forbidden');
  });
  it('lässt Fehler nicht durch und veröffentlicht nichts ungesehen', async () => {
    expect(await problem(call('draftCheck', { body: {} }))).toMatchObject({ code: 'not_found' });
    let version = await save(attr('teilkreis', { formula: 'zaehnezahl *' }));
    expect(await call('draftCheck', { body: {} })).toMatchObject({ ok: false });
    expect(await problem(call('draftPublish', { body: { version, note: '' } }))).toMatchObject({ code: 'checks_failed', current: { ok: false } });
    version = await save(attr('teilkreis', { formula: 'zaehnezahl * modul' }), attr('laenge', { maxValue: 100 }));
    const seen = await problem(call('draftPublish', { body: { version, note: '' } }));   // ohne Probelauf
    expect(seen).toMatchObject({ code: 'checks_failed', current: { ok: true, findings: [{ code: 'max' }] } });
    await call('draftCheck', { body: {} });
    expect(await problem(call('draftPublish', { body: { version: version - 1, note: '' } }))).toMatchObject({ code: 'conflict' });
    expect(await call('draftPublish', { body: { version, note: ' Längen begrenzt ' } })).toMatchObject({ state: 'published', note: 'Längen begrenzt', publishedBy: admin().userId });
    expect(await problem(call('draftPublish', { body: { version, note: '' } }))).toMatchObject({ code: 'not_found' });
    expect(await problem((async () => { const v = await save(); return call('draftPublish', { body: { version: v, note: '' } }); })())).toMatchObject({ code: 'validation' });
  });
});

describe('Abnahme: neues Attribut im laufenden Betrieb', () => {
  it('ist in jedem Serverprozess sichtbar, pflegbar und filterbar, ohne Neustart', async () => {
    const other = await createApp({ db: s.db, files: memoryFiles(), uploads: memoryUploads(), checkOutput: true, parallelJobs: 0 });
    try {
      await publish(add({ key: 'beschichtung', dataType: 'list', listKey: 'oberflaechen' }), rule('zylinderschraube', 'beschichtung', { requiredFrom: 'released' }));
      const started = performance.now(), who = admin();
      await until(async () => (await other.call('configGet', { body: {} }, who)).classes.find(c => c.key === 'zylinderschraube')!.attributes.some(a => a.attributeKey === 'beschichtung'));
      const [screw] = await s.db.query<{ id: number; part_id: number }>("select r.id, r.part_id from part_revision r join part p on p.id = r.part_id where p.class_key = 'zylinderschraube' and r.state = 'released' limit 1");
      await s.db.query("update attribute_def set editable_after_release = true where key = 'beschichtung'");
      await s.db.query(`update part_revision set attrs = attrs || '{"beschichtung":"verzinkt"}' where id = $1`, [screw!.id]);
      const query = { filters: [{ key: 'beschichtung', op: 'in' as const, values: ['verzinkt'] }], sort: [], columns: ['beschichtung'], facets: ['beschichtung'], offset: 0, limit: 10 };
      for (const app of [s.app, other]) await until(async () => { const out = await app.call('partsQuery', { body: query }, who); return out.total === 1 && out.rows[0]!.id === screw!.part_id && out.rows[0]!.attrs['beschichtung'] === 'verzinkt'; });
      expect(performance.now() - started).toBeLessThan(5000);
    } finally { await other.stop(); }
  });
});

describe('Probelauf', () => {
  it('zählt genau wie eine unabhängige Abfrage in SQL', async () => {
    await generateParts(s.db, { parts: 1500 });
    const report = await check(
      attr('laenge', { maxValue: 150 }), attr('masse', { decimals: 1 }), attr('bestellnummer', { maxLength: 5 }), attr('zaehnezahl', { minValue: 20 }), attr('dichte', { state: 'retired' }), attr('masse_berechnet', { state: 'retired' }), attr('bemerkung', { dataType: 'text' }), attr('drehzahl', { unit: '1/min', dataType: 'number', maxValue: 2000 }),
      rule('normteil', 'oberflaeche', { requiredFrom: 'released' }), rule('lager', 'tragzahl', { requiredFrom: 'released', minValue: 30 }), rule('dichtung', 'breite', null),
      x => ({ ...x, lists: x.lists.map(l => l.key === 'gewinde' ? { ...l, items: l.items.map(i => i.key === 'm8' ? { ...i, active: false } : i) } : l) }));
    const count = async (where: string) => (await s.db.query<{ n: number }>(`select count(distinct p.id)::int as n from part p join part_revision r on r.part_id = p.id where ${where}`))[0]!.n;
    const sub = (key: string) => `p.class_key in (with recursive c as (select key from part_class where key = '${key}' union all select x.key from part_class x join c on x.parent_key = c.key) select key from c)`;
    const expected: [string, string, string][] = [
      ['max', 'laenge', "(r.attrs->>'laenge')::numeric > 150"], ['decimals', 'masse', "(r.attrs->>'masse')::numeric <> round((r.attrs->>'masse')::numeric, 1)"], ['max_length', 'bestellnummer', "length(p.attrs->>'bestellnummer') > 5"], ['min', 'zaehnezahl', "(r.attrs->>'zaehnezahl')::int < 20"],
      ['retired', 'dichte', "r.attrs ? 'dichte'"], ['retired', 'masse_berechnet', "r.attrs ? 'masse_berechnet'"], ['inactive', 'gewinde', "r.attrs->>'gewinde' = 'm8'"], ['max', 'drehzahl', "(r.attrs->>'drehzahl')::int > 2000"], ['min', 'tragzahl', "p.class_key = 'lager' and (r.attrs->>'tragzahl')::numeric < 30"], ['left_class', 'breite', "p.class_key = 'dichtung' and r.attrs ? 'breite'"],
      ['required', 'oberflaeche', `${sub('normteil')} and r.id = p.latest_revision_id and r.state not in ('superseded', 'withdrawn') and not r.attrs ? 'oberflaeche'`],
    ];
    for (const [code, key, where] of expected) { const f = report.findings.find(x => x.code === code && x.attributeKey === key); expect(f?.count ?? 0, `${key} ${code}`).toBe(await count(where)); expect(f!.count).toBeGreaterThan(0); }
    expect(report.findings.filter(f => f.count > 0 && !expected.some(([code, key]) => f.code === code && f.attributeKey === key)).map(f => `${f.attributeKey} ${f.code}`)).toEqual([]);
    expect(report.findings.find(f => f.code === 'min' && f.attributeKey === 'tragzahl')).toMatchObject({ classKey: 'lager' });
    expect(found(report, 'required')?.classKey).toBe('normteil');
    expect(report.checked).toBe(await count('true'));
    for (const f of report.findings) expect(f.samplePartIds.length).toBe(Math.min(20, f.count));
  });
  it('liest gar nichts, wenn der Entwurf keine Werte berührt', async () => {
    expect(await check(attr('masse', { label: { de: 'Gewicht' } }), add({ key: 'farbe', dataType: 'text' }), rule('bauteil', 'farbe', {}))).toEqual({ ok: true, checked: 0, added: 1, changed: 2, retired: 0, findings: [] });
  });
  it('verhindert Änderungen, nach denen vorhandene Werte etwas anderes bedeuten', async () => {
    const report = await check(attr('masse', { unit: 'mm' }), attr('werkstoff', { scope: ['part'] }), attr('laenge', { unit: undefined }), attr('schraegungswinkel', { scope: ['part'] }));
    expect(report.ok).toBe(false);
    expect(report.findings.map(f => `${f.severity} ${f.code} ${f.attributeKey}`)).toEqual(expect.arrayContaining(['error dimension masse', 'error scope_in_use werkstoff', 'warning unit_meaning laenge']));
    expect(report.findings.some(f => f.attributeKey === 'schraegungswinkel' && f.code === 'scope_in_use')).toBe(!!(await s.db.query("select 1 as x from part_revision where attrs ? 'schraegungswinkel'")).length);
  });
  it('findet doppelte Werte, wenn ein Attribut eindeutig werden soll', async () => {
    await s.db.query(`update part set attrs = attrs || '{"bestellnummer":"X-1"}' where id = any($1::bigint[])`, [[s.part['100411'], s.part['100511']]]);
    const f = found(await check(attr('bestellnummer', { isUnique: true })), 'not_unique')!;
    expect(f).toMatchObject({ severity: 'error', count: 2, samplePartIds: [s.part['100411'], s.part['100511']], values: [{ from: 'X-1', to: 'X-1', count: 2 }] });
    // Bereinigt: Danach lehnt jeder schreibende Aufruf einen vergebenen Wert ab, gleich wie er geschrieben ist
    await s.db.query("update part set attrs = attrs - 'bestellnummer' where id = $1", [s.part['100511']]);
    await call('draftCheck', { body: {} });
    await call('draftPublish', { body: { version: 1, note: '' } });
    const other = await call('partGet', { id: s.part['100511']!, body: {} }, { userId: s.user['dev:alle'] });
    expect(await problem(call('partPatch', { id: other.part.id, body: { version: other.part.version, set: { bestellnummer: 'x-1' } } }, { userId: s.user['dev:alle'] }))).toMatchObject({ code: 'duplicate', fields: [{ path: 'bestellnummer' }] });
  });
  it('sieht doppelte Werte wie die Datenbank, auch nach einer Umwandlung und nur an gültigen Ständen', async () => {
    await s.db.query("update part set attrs = attrs - 'bestellnummer'");
    for (const [number, value] of [['100411', '012'], ['100511', '12'], ['100212', '13']]) await s.db.query('update part set attrs = attrs || $2::jsonb where id = $1', [s.part[number!], JSON.stringify({ bestellnummer: value })]);
    expect(found(await check(attr('bestellnummer', { isUnique: true })), 'not_unique')).toBeUndefined();
    expect(found(await check(attr('bestellnummer', { isUnique: true, dataType: 'integer' })), 'not_unique')).toMatchObject({ count: 2 });
  });
  it('schreibt verständliche Sätze', async () => {
    const report = await check(attr('zaehnezahl', { maxValue: 55 }));
    expect(report.findings[0]!.message.de).toMatch(/^Zähnezahl: 1 Teil liegt über der neuen Obergrenze von 55\. Beim nächsten Ändern/);
  });
});

describe('Typwechsel und Zurücknehmen', () => {
  it('wandelt um, was eindeutig ist, lässt den Rest stehen und stellt beim Zurücknehmen alles wieder her', async () => {
    await publish(add({ key: 'lagerplatz', dataType: 'text' }), rule('bauteil', 'lagerplatz', {}));
    const values: Record<string, AttrValue> = { '100411A': '012', '100411B': '12,5', '100411C': 'Halle 3', '100511A': '7 mm' };
    const names = Object.keys(values).filter(n => s.revision[n]);
    expect(names.length).toBeGreaterThanOrEqual(3);
    await s.db.tx(async db => { await db.query("select set_config('plm.convert', 'lagerplatz', true)"); for (const n of names) await db.query('update part_revision set attrs = attrs || $2::jsonb where id = $1', [s.revision[n], JSON.stringify({ lagerplatz: values[n] })]); });
    const before = await s.db.query('select id, attrs from part_revision order by id'), first = (await call('configReleases', { body: {} }))[0]!.id, config = await readSnapshot(s.db);

    const { report } = await publish(attr('lagerplatz', { dataType: 'number', unit: 'mm' }));
    expect(found(report, 'converted')!.values!.map(v => [v.from, v.to]).sort()).toEqual([['012', 12], ['12,5', 12.5], ['7 mm', 7]].filter(([from]) => names.some(n => values[n] === from)));
    expect(found(report, 'not_convertible')).toMatchObject({ count: 1, values: [{ from: 'Halle 3', to: null, count: 1 }] });
    expect((await revision('100411A')).attrs['lagerplatz']).toBe(12);   // auch in einem abgelösten Stand
    expect((await revision('100411C')).attrs['lagerplatz']).toBe('Halle 3');
    const [event] = await s.db.query<{ before: unknown; after: unknown; part_id: number }>("select before, after, part_id from event where action = 'value_converted' and object_id = $1", [String(s.revision['100411A'])]);
    expect(event).toEqual({ before: { lagerplatz: '012' }, after: { lagerplatz: 12 }, part_id: s.part['100411'] });

    expect(await call('configRestore', { id: first, body: {} })).toEqual({ version: 1 });
    expect(await problem(call('configRestore', { id: first, body: {} }))).toMatchObject({ code: 'conflict' });
    expect(found(await call('draftCheck', { body: {} }), 'converted')!.values!.map(v => v.to)).toContain('012');
    await call('draftPublish', { body: { version: 1, note: '' } });
    expect(await s.db.query('select id, attrs from part_revision order by id')).toEqual(before);
    expect(await readSnapshot(s.db)).toEqual(config);
  });
  it('nimmt neue Attribute zurück, ohne ihre Werte zu verlieren, und findet sie später wieder', async () => {
    const config = await readSnapshot(s.db);
    const { release } = await publish(add({ key: 'farbe', dataType: 'text' }), rule('zahnrad', 'farbe', {}), attr('masse', { label: { de: 'Gewicht' }, maxValue: 900 }), x => ({ ...x, groups: [...x.groups, { key: 'lack', label: { de: 'Lack' }, sort: 1 }] }));
    await setValue('100411C', { farbe: 'rot' });
    await call('configRestore', { id: 1, body: {} });
    const report = await call('draftCheck', { body: {} });
    expect(report.findings.map(f => f.code)).toEqual(['retired']);
    await call('draftPublish', { body: { version: 1, note: 'Zurück' } });
    const now = await readSnapshot(s.db);
    expect({ ...now, attributes: now.attributes.filter(a => a.key !== 'farbe') }).toEqual(config);
    expect(now.attributes.find(a => a.key === 'farbe')?.state).toBe('retired');
    expect((await revision('100411C')).attrs['farbe']).toBe('rot');
    await call('configRestore', { id: release.id, body: {} });
    await call('draftCheck', { body: {} });
    await call('draftPublish', { body: { version: 1, note: '' } });
    const out = await call('partGet', { id: s.part['100411']!, body: {} });
    expect(out.revision.attrs['farbe']).toBe('rot');
    expect((await call('configGet', { body: {} })).attributes.find(a => a.key === 'farbe')?.state).toBe('active');
  });
  it('rechnet Einheiten um, auch in freigegebenen Ständen', async () => {
    const old = (await revision('100411B')).attrs['modul'] as number;
    await publish(attr('modul', { unit: 'cm', minValue: .005, maxValue: 10, decimals: 4 }), attr('teilkreis', { formula: 'zaehnezahl * modul * 10' }));
    expect((await revision('100411B')).attrs['modul']).toBeCloseTo(old / 10, 10);
    await jobsDone();
    expect((await revision('100411B')).attrs['teilkreis']).toBe(121.5);
  });
});

describe('Formeln', () => {
  it('rechnet nach dem Veröffentlichen alle Stände neu und hält es fest', async () => {
    const version = (await revision('100411B')).version, { report } = await publish(attr('teilkreis', { formula: 'zaehnezahl * modul * 2' }));
    expect(found(report, 'recalculated')!.values).toContainEqual({ from: 121.5, to: 243, count: 1 });
    await jobsDone();
    for (const r of ['100411B', '100411C']) expect(await revision(r)).toMatchObject({ attrs: { teilkreis: 243 } });
    expect((await revision('100411B')).version).toBe(version);   // offene Formulare geraten nicht in einen Konflikt
    expect((await s.db.query("select 1 as x from event where action = 'value_computed' and object_id = $1", [String(s.revision['100411B'])]))).toHaveLength(1);
    const query = { filters: [{ key: 'teilkreis', op: 'range' as const, min: 243, max: 243 }], sort: [], columns: [], facets: [], offset: 0, limit: 10 };
    await until(async () => (await call('partsQuery', { body: query })).total === 1);
  });
  it('füllt ein neues berechnetes Attribut und ersetzt eingetragene Werte nur mit Ansage', async () => {
    const { report } = await publish(add({ key: 'umfang', dataType: 'computed', origin: 'computed', formula: 'teilkreis * 3.14159', decimals: 1, unit: 'mm' }), rule('zahnrad', 'umfang', {}), attr('breite', { dataType: 'computed', origin: 'computed', formula: 'modul * 12' }));
    expect(found(report, 'overwritten')?.attributeKey).toBe('breite');
    await jobsDone();
    expect((await revision('100411C')).attrs).toMatchObject({ umfang: 381.7, breite: 27 });
  });
});

describe('Gleichzeitig', () => {
  it('veröffentlicht einen Entwurf nur einmal', async () => {
    const version = await save(attr('masse', { label: { de: 'Gewicht' } })), out = await Promise.allSettled([1, 2, 3].map(() => call('draftPublish', { body: { version, note: '' } })));
    expect(out.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    expect((await call('configReleases', { body: {} })).map(r => r.state)).toEqual(['published', 'published']);
  });
});
