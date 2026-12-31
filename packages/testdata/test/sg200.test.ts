import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Input } from '@plm/contracts';
import { DEVIATIONS, matrix, PARTS, PLACES } from '@plm/testdata/sg200';
import { startSystem, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem;
beforeAll(async () => { s = await startSystem({ parallelJobs: 0 }); });
afterAll(() => s?.stop());
const rows = <T extends object>(sql: string, ...values: unknown[]) => s.db.query<T>(sql, values);
const as = (who: keyof TestSystem['user'] = 'dev:alle') => ({ userId: s.user[who] });
const query = (q: Partial<Input<'partsQuery'>['body']>) => s.app.call('partsQuery', { body: { filters: [], sort: [], columns: [], facets: [], offset: 0, limit: 500, ...q } }, as());

/** Vergleich je Baugruppe: Zahl der Einbauorte im 3D-Modell gegen Menge in der EBOM */
const COMPARE = `
  with recursive wanted as (select r.id as revision, r.state, p.number, rd.design_revision_id as model from part_revision r join part p on p.id = r.part_id join revision_design rd on rd.revision_id = r.id where p.class_key = 'baugruppe' and p.number <> '100100'),
  places as (
    select w.revision, dp.child_design_id as design, dp.is_reference as reference from wanted w join design_position dp on dp.parent_revision_id = w.model
    union all
    -- reine Gliederung ohne Bauteil zählt zur Baugruppe darüber
    select pl.revision, dp.child_design_id, pl.reference or dp.is_reference from places pl join design d on d.id = pl.design and not exists (select 1 from part_design x where x.design_id = d.id) join design_position dp on dp.parent_revision_id = d.latest_revision_id
  ),
  design_side as (select pl.revision, pd.part_id as part, count(*) as n from places pl join part_design pd on pd.design_id = pl.design where not pl.reference group by 1, 2),
  ebom_side as (select l.revision_id as revision, l.child_part_id as part, sum(l.quantity) as n from ebom_line l where l.geometry_expected and l.revision_id in (select revision from wanted) group by 1, 2)
  select w.number as asm, w.state, p.number as nr, coalesce(d.n, 0) as design, coalesce(e.n, 0) as ebom
  from design_side d full join ebom_side e using (revision, part) join wanted w on w.revision = coalesce(d.revision, e.revision) join part p on p.id = part
  where coalesce(d.n, 0) <> coalesce(e.n, 0) order by 1, 3`;

describe('Beispielgetriebe SG-200', () => {
  it('ist vollständig: 38 Bauteile, alle Baugruppen, Vorgeschichte und drei Bereiche', async () => {
    expect((await rows('select 1 from part')).length).toBe(PARTS.length);
    expect(PARTS.length).toBe(38);
    const [n] = await rows<Record<string, number>>(`select (select count(*) from part_revision) as revisions, (select count(*) from design_position dp join design d on d.latest_revision_id = dp.parent_revision_id) as positions, (select count(*) from ebom_line) as lines, (select count(*) from baseline_item) as baseline, (select count(*) from app_user) as users`);
    expect(n).toEqual({ revisions: PARTS.reduce((sum, p) => sum + p.revs.length, 0), positions: PLACES.length + 6, lines: expect.any(Number), baseline: 34, users: 7 });
  });
  it('enthält genau die fünf absichtlichen Abweichungen, jede Art mindestens einmal', async () => {
    const found = await rows<{ asm: string; state: string; nr: string; design: number; ebom: number }>(COMPARE);
    const wanted: { asm: string; nr: string; design: number; ebom: number }[] = DEVIATIONS.flatMap((d): { asm: string; nr: string; design: number; ebom: number }[] => d.deviation === 'other_part' ? [{ asm: d.asm, nr: d.nr, design: d.design, ebom: 0 }, { asm: d.asm, nr: d.ebomNr, design: 0, ebom: d.ebom }] : [{ asm: d.asm, nr: d.nr, design: d.design, ebom: d.ebom }]);
    expect(DEVIATIONS).toHaveLength(5);
    expect(new Set(DEVIATIONS.map(d => d.deviation))).toEqual(new Set(['only_design', 'only_ebom', 'quantity', 'other_part']));
    expect(found.map(({ state: _, ...d }) => d)).toEqual(wanted.sort((a, b) => a.asm < b.asm ? -1 : a.asm > b.asm ? 1 : a.nr < b.nr ? -1 : 1));
    // Freigegebene Stände stimmen überein, denn eine Freigabe mit Abweichung gibt es nicht
    expect(new Set(found.map(f => f.state))).toEqual(new Set(['in_work']));
  });
  it('ordnet jeden Einbauort höchstens einer Position zu, und jede Zuordnung passt zu Modell und Menge', async () => {
    const wrong = await rows(`
      select a.line_uid from alignment a join part_revision r on r.id = a.revision_id join revision_design rd on rd.revision_id = r.id
      left join design_position first on first.parent_revision_id = rd.design_revision_id and first.position_uid = a.position_path[1]
      left join ebom_line l on l.revision_id = a.revision_id and l.line_uid = a.line_uid where first.id is null or l.id is null`);
    expect(wrong).toEqual([]);
    const counts = await rows<{ number: string; quantity: number; places: number }>(`select p.number, l.quantity, count(a.line_uid) as places from ebom_line l join part_revision r on r.id = l.revision_id join part p on p.id = l.child_part_id left join alignment a on a.revision_id = l.revision_id and a.line_uid = l.line_uid where l.origin = 'design' group by l.id, p.number, l.quantity having l.quantity <> count(a.line_uid)`);
    expect(counts).toEqual([]);
  });
  it('friert in freigegebenen Baugruppen die Revision jedes Unterteils ein, und die war damals freigegeben', async () => {
    const lines = await rows<{ parent: string; frozen: number | null; ok: boolean }>(`select p.number || r.code as parent, l.child_revision_id as frozen, c.released_at <= r.released_at as ok from ebom_line l join part_revision r on r.id = l.revision_id join part p on p.id = r.part_id left join part_revision c on c.id = l.child_revision_id where r.state in ('released', 'superseded')`);
    expect(lines.length).toBeGreaterThan(30);
    expect(lines.filter(l => l.frozen === null || !l.ok)).toEqual([]);
    expect(await rows("select 1 from ebom_line l join part_revision r on r.id = l.revision_id where r.state in ('in_work', 'in_review') and l.child_revision_id is not null")).toEqual([]);
  });
  it('erfüllt in allen freigegebenen Revisionen die Pflichtangaben und zeigt offene bei den anderen', async () => {
    for (const p of PARTS) for (const code of p.revs) {
      const detail = await s.app.call('partGet', { id: s.part[p.nr]!, revision: s.revision[p.nr + code]!, body: {} }, as());
      if (detail.revision.state !== 'in_work') expect(detail.revision.missing.filter(m => m.check === 'required_attributes'), p.nr + code).toEqual([]);
    }
    const open = await s.app.call('partGet', { id: s.part['100411']!, body: {} }, as());
    expect(open.revision.missing.map(m => m.attributeKey).sort()).toEqual(['haerte', 'haertetiefe']);
  });
  it('dreht erst um X, dann um Y, dann um Z', () => {
    const at = (m: number[], [x, y, z]: [number, number, number]) => [0, 4, 8].map(i => Math.round((m[i]! * x + m[i + 1]! * y + m[i + 2]! * z + m[i + 3]!) * 1e6) / 1e6 + 0);
    expect(at(matrix([10, 20, 30], [90, 0, 0]), [0, 1, 0])).toEqual([10, 20, 31]);
    expect(at(matrix([0, 0, 0], [90, 90, 0]), [0, 1, 0])).toEqual([1, 0, 0]);
    expect(at(matrix([0, 0, 0], [0, 90, 90]), [0, 0, 1])).toEqual([0, 1, 0]);
  });
});

describe('Datenblatt', () => {
  it('wählt die Revision nach der Ansichtsregel', async () => {
    const code = async (nr: string, rule?: string) => (await s.app.call('partGet', { id: s.part[nr]!, ...(rule && { rule }), body: {} } as Input<'partGet'>, as())).revision.code;
    const [baseline] = await rows<{ id: number }>('select id from baseline');
    expect([await code('100411'), await code('100411', 'released'), await code('100411', 'as_released'), await code('100411', 'date:2026-02-01'), await code('100411', 'date:2026-05-01'), await code('100411', `baseline:${baseline!.id}`)]).toEqual(['C', 'B', 'C', 'A', 'B', 'A']);
    await expect(code('100411', 'date:2025-01-01')).rejects.toMatchObject({ code: 'not_found' });
  });
  it('nennt Revisionen, Modellstände, Rechte und die Änderung', async () => {
    const d = await s.app.call('partGet', { id: s.part['100411']!, body: {} }, as('dev:konstruktion'));
    expect(d.part.revisions.map(r => [r.code, r.state])).toEqual([['A', 'superseded'], ['B', 'released'], ['C', 'in_work']]);
    expect(d.revision).toMatchObject({ code: 'C', reason: 'Breiter für höheres Drehmoment', attrs: { breite: 30, zaehnezahl: 54 }, designs: [{ label: 'C.2', kind: 'part', role: 'primary' }] });
    expect(d.revision.changeId).toBeGreaterThan(0);
    expect(d.part.may).toContain('part.edit');
    expect((await s.app.call('partGet', { id: s.part['100311']!, body: {} }, as('dev:leser'))).part.may).toEqual(['read', 'comment']);
  });
});

describe('Einfache Indizes', () => {
  it('sucht unabhängig von Schreibweise und Umlauten', async () => {
    const numbers = async (text: string) => (await query({ text })).rows.map(r => r.number);
    expect(await numbers('gehause')).toEqual(['100200', '100210', '100211']);
    expect(await numbers('M10x40')).toEqual(['100212']);
    expect(await numbers('6306 2rs')).toEqual(['100416']);
    expect(await numbers('gibt es nicht')).toEqual([]);
  });
  it('filtert nach Klasse mit Unterklassen, Werten, Bereichen und Leerem', async () => {
    const count = async (...filters: Input<'partsQuery'>['body']['filters']) => (await query({ filters })).total;
    expect(await count({ key: '$class', op: 'in', values: ['fertigungsteil'] })).toBe(PARTS.filter(p => ['drehteil', 'fraesteil', 'blechteil', 'gussteil', 'zahnrad'].includes(p.cls)).length);
    expect(await count({ key: 'werkstoff', op: 'in', values: ['16mncr5'] })).toBe(3);
    expect(await count({ key: 'innendurchmesser', op: 'range', min: 25, max: 30 })).toBe(5);
    expect(await count({ key: 'einsatztemperatur', op: 'range', min: 60, max: 60 })).toBe(PARTS.filter(p => { const t = p.attrs.einsatztemperatur as { min: number; max: number } | undefined; return t && t.min <= 60 && t.max >= 60; }).length);
    expect(await count({ key: 'masse', op: 'empty' })).toBe(PARTS.filter(p => p.attrs.masse === undefined).length);
    expect(await count({ key: '$state', op: 'in', values: ['in_work'] }, { key: '$area', op: 'in', values: [(await rows<{ id: number }>("select id from area where key = 'getriebe'"))[0]!.id] })).toBe(PARTS.filter(p => p.state === 'in_work' && p.area === 'getriebe').length);
  });
  it('zählt Werte eines Attributs ohne dessen eigenen Filter', async () => {
    const out = await query({ filters: [{ key: 'werkstoff', op: 'in', values: ['stahl'] }], facets: ['werkstoff', '$class', 'masse'] });
    const f = out.facets['werkstoff']!, c = out.facets['$class']!;
    expect(f.kind === 'values' && f.items.length).toBeGreaterThan(5);
    expect(c.kind === 'values' && c.items.reduce((sum, i) => sum + i.count, 0)).toBe(out.total);
    expect(out.facets['masse']).toMatchObject({ kind: 'range', min: .004, max: .04 });
  });
  it('sortiert, blättert und liefert nur verlangte Spalten', async () => {
    const page = await query({ filters: [{ key: 'masse', op: 'not_empty' }], sort: [{ key: 'masse', dir: 'desc' }], columns: ['masse'], offset: 1, limit: 2 });
    expect(page.rows.map(r => r.attrs)).toEqual([{ masse: 7.8 }, { masse: 3.4 }]);
  });
  it('löst die EBOM auf und findet jede Verwendung', async () => {
    const tree = await s.app.call('ebomTree', { id: s.revision['100100B']!, body: {} }, as());
    expect(tree.nodes.parent.filter(p => p === -1)).toHaveLength(4);
    expect(tree.nodes.part.length).toBe((await rows("select 1 from ebom_line l join part_revision r on r.id = l.revision_id join part p on p.id = r.part_id and p.latest_revision_id = r.id where p.number in ('100100', '100200', '100300', '100400', '100500')")).length);
    const old = await s.app.call('ebomTree', { id: s.revision['100100A']!, rule: 'as_released', body: {} }, as());
    expect(old.parts.revision[old.parts.number.indexOf('100411')]).toBe('A');
    const { structure } = s.app.context(s.user['dev:alle']);
    const used = structure.parents(s.part['100215']!, true);
    const top = used.find(u => u.parentRevisionId === s.revision['100110A']);
    expect(top).toMatchObject({ quantity: 6 + 6 + 8 + 8, top: true, level: 3 });
    expect(structure.contains(s.part['100110']!, s.part['100215']!)).toBe(true);
    expect(structure.contains(s.part['100200']!, s.part['100110']!)).toBe(false);
  });
});
