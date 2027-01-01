import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { Input, RouteName } from '@plm/contracts';
import { toProblem } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import { workbench, type Bench } from '@plm/testdata/workbench';
import type { Subject } from '../../testdata/src/people.ts';

let s: TestSystem, b: Bench;
const open: TestSystem[] = [];
beforeEach(async () => {
  s = await startSystem(); open.push(s);
  b = await workbench(s.db, w => {
    w.part('alt', { state: 'released' }); w.part('neu', { state: 'released' }); w.part('dritt', { state: 'released' }); w.part('oel', { unit: 'l' });
    w.assembly('offen', { lines: [{ part: 'alt', quantity: 4 }, { part: 'dritt', quantity: 1, substitutes: ['alt', 'neu'] }] });
    w.assembly('fertig', { state: 'released', lines: [{ part: 'alt', quantity: 2 }] });
    w.assembly('pruefung', { state: 'in_review', lines: [{ part: 'dritt', quantity: 2 }] });
    w.assembly('oben', { lines: [{ part: 'offen', quantity: 1 }] });
  });
  await s.app.rebuildIndexes();
});
afterAll(async () => { for (const x of open) { const errors = x.errors; await x.stop(); expect(errors).toEqual([]); } });

const call = <N extends RouteName>(name: N, input: Input<N>, who: Subject = 'dev:alle') => s.app.call(name, input, { userId: s.user[who] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const get = (key: string) => call('partGet', { id: b.part[key]!, body: {} });
const names = () => new Map(Object.entries(b.part).map(([k, v]) => [v, k]));
const lines = async (revision: number) => (await s.db.query<{ part: number; quantity: number; subs: number[] }>('select child_part_id as part, quantity, array(select part_id from ebom_substitute where line_id = l.id order by rank) as subs from ebom_line l where revision_id = $1 order by find_no', [revision])).map(l => [names().get(l.part), l.quantity, l.subs.map(x => names().get(x)).join()]);
const merge = (from: string, into: string, more: object = {}, who?: Subject) => call('partMerge', { id: b.part[from]!, body: { intoPartId: b.part[into]!, ...more } }, who);
const replace = (from: string, by: string, more: object = {}, who?: Subject) => call('partReplace', { id: b.part[from]!, body: { withPartId: b.part[by]!, ...more } }, who);

describe('Zusammenführen', () => {
  it('stellt offene Stücklisten um, lässt freigegebene stehen und verweist auf das verbliebene Teil', async () => {
    await s.db.query('insert into subscription (user_id, part_id) values ($1, $2)', [s.user['dev:alle'], b.part['alt']]);
    await call('partPatch', { id: b.part['alt']!, body: { version: 1, set: { sap_nummer: 'SAP-9' } } });
    const dry = await merge('alt', 'neu', { dryRun: true });
    expect(dry.affected.map(a => a.id)).toEqual([b.part['offen']]);
    expect((await get('alt')).part.mergedInto).toBeUndefined();
    expect(await lines(b.revision['offen']!)).toEqual([['alt', 4, ''], ['dritt', 1, 'alt,neu']]);

    expect(await merge('alt', 'neu')).toEqual(dry);
    expect(await lines(b.revision['offen']!)).toEqual([['neu', 4, ''], ['dritt', 1, 'neu']]);
    expect(await lines(b.revision['fertig']!)).toEqual([['alt', 2, '']]);
    expect((await get('alt')).part.mergedInto).toBe(b.part['neu']);
    // Die alte Nummer führt in der Suche zum verbliebenen Teil
    expect((await call('partsQuery', { body: { text: 'T-alt', filters: [], sort: [], columns: [], facets: [], offset: 0, limit: 5 } })).rows.map(r => r.id)).toEqual([b.part['neu']]);
    expect(await s.db.query('select part_id as id from subscription')).toEqual([{ id: b.part['neu'] }]);
    expect((await s.db.query<{ role: string }>('select role from part_design where part_id = $1 order by design_id', [b.part['neu']])).map(r => r.role).sort()).toEqual(['alternative', 'primary']);
    expect((await call('partHistory', { id: b.part['neu']!, body: {} }))[0]).toMatchObject({ action: 'absorbed', after: { fromPartId: b.part['alt'] } });
    // Der eindeutige Wert ist wieder frei, das alte Teil nimmt keine Änderung mehr an
    expect((await call('partPatch', { id: b.part['neu']!, body: { version: (await get('neu')).part.version, set: { sap_nummer: 'SAP-9' } } })).part.attrs['sap_nummer']).toBe('SAP-9');
    expect((await problem(call('partPatch', { id: b.part['alt']!, body: { version: 3, usage: 'active' } }))).code).toBe('locked');
    // Ketten zeigen immer gleich auf das letzte Teil, eine neue Revision nimmt das verbliebene
    await merge('neu', 'dritt');
    expect((await get('alt')).part.mergedInto).toBe(b.part['dritt']);
    expect(await lines(b.revision['offen']!)).toEqual([['dritt', 4, ''], ['dritt', 1, '']]);
    const next = await call('revisionCreate', { id: b.part['fertig']!, body: { fromRevisionId: b.revision['fertig']!, reason: 'Weiter' } });
    expect(await lines(next.revision.id)).toEqual([['dritt', 2, '']]);
  });
  it('lehnt ab, was nicht zusammenpasst oder gerade geprüft wird', async () => {
    expect(await problem(merge('alt', 'alt'))).toMatchObject({ code: 'validation', fields: [{ path: 'intoPartId', code: 'same_part' }] });
    expect(await problem(merge('alt', 'oel'))).toMatchObject({ code: 'validation', fields: [{ code: 'unit' }] });
    expect(await problem(merge('dritt', 'neu'))).toMatchObject({ code: 'locked', message: { de: expect.stringContaining('T-pruefung') } });
    expect((await problem(merge('alt', 'neu', {}, 'dev:konstruktion')))).toMatchObject({ code: 'forbidden', message: { de: expect.stringContaining('Stücklisten') } });
    expect((await problem(merge('alt', 'oben')))).toMatchObject({ code: 'cycle' });
    expect((await problem(merge('alt', 'neu', {}, 'dev:leser'))).code).toBe('forbidden');
    expect(await lines(b.revision['offen']!)).toEqual([['alt', 4, ''], ['dritt', 1, 'alt,neu']]);
  });
  it('verwirft eine angefangene Revision des alten Teils', async () => {
    const { revision } = await call('revisionCreate', { id: b.part['alt']!, body: { fromRevisionId: b.revision['alt']!, reason: 'Angefangen' } });
    await merge('alt', 'neu');
    expect((await get('alt')).part.revisions.map(r => [r.code, r.state])).toEqual([['A', 'released'], ['B', 'withdrawn']]);
    expect(revision.code).toBe('B');
  });
});

describe('Ersetzen', () => {
  it('ändert offene Baugruppen direkt und freigegebene über neue Revisionen in einer Änderung', async () => {
    const dry = await replace('alt', 'neu', { dryRun: true });
    expect(dry.affected.map(a => names().get(a.id)).sort()).toEqual(['fertig', 'offen']);
    expect(await s.db.query("select 1 from change_order where title like '%ersetzt'")).toEqual([]);
    const done = await replace('alt', 'neu'), top = await get('fertig');
    expect(await lines(b.revision['offen']!)).toEqual([['neu', 4, ''], ['dritt', 1, 'alt,neu']]);
    expect(top).toMatchObject({ part: { releasedRevisionId: b.revision['fertig'] }, revision: { code: 'B', state: 'in_work', changeId: done.changeId } });
    expect(await lines(top.revision.id)).toEqual([['neu', 2, '']]);
    expect(await lines(b.revision['fertig']!)).toEqual([['alt', 2, '']]);
    expect((await get('alt')).part.mergedInto).toBeUndefined();
  });
  it('beschränkt sich auf die gewählten Baugruppen und prüft sie', async () => {
    expect((await replace('alt', 'neu', { parentPartIds: [b.part['offen']] })).affected).toHaveLength(1);
    expect((await get('fertig')).revision.code).toBe('A');
    expect(await problem(replace('alt', 'neu', { parentPartIds: [b.part['oben']] }))).toMatchObject({ code: 'validation', fields: [{ path: 'parentPartIds.0', code: 'not_used' }] });
    expect(await problem(replace('dritt', 'neu', { parentPartIds: [b.part['offen'], b.part['pruefung']] }))).toMatchObject({ code: 'locked', message: { de: expect.stringContaining('T-pruefung') } });
    expect((await replace('dritt', 'neu', { parentPartIds: [b.part['offen']] })).affected).toHaveLength(1);
    expect(await lines(b.revision['offen']!)).toEqual([['neu', 4, ''], ['neu', 1, 'alt']]);
    await call('partPatch', { id: b.part['dritt']!, body: { version: 1, usage: 'blocked' } });
    expect(await problem(replace('neu', 'dritt'))).toMatchObject({ code: 'validation', fields: [{ path: 'withPartId', code: 'blocked' }] });
    expect((await problem(replace('neu', 'alt', {}, 'dev:konstruktion'))).code).toBe('forbidden');
  });
  it('lässt aus, was gerade geprüft wird, und sagt es dazu, statt alles abzulehnen', async () => {
    const dry = await replace('dritt', 'neu', { dryRun: true });
    expect(dry.affected.map(a => names().get(a.id))).toEqual(['offen']);
    expect(dry.skipped?.map(x => [names().get(x.part.id), x.reason])).toEqual([['pruefung', 'in_review']]);
    expect(await replace('dritt', 'neu')).toEqual(dry);
    expect(await lines(b.revision['offen']!)).toEqual([['alt', 4, ''], ['neu', 1, 'alt']]);
    expect(await lines(b.revision['pruefung']!)).toEqual([['dritt', 2, '']]);
  });
});
