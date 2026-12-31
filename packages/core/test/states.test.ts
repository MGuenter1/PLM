import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { dropModelStates, followPartState, openModelStates, toProblem, type Ctx } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem & { designOf(nr: string): number };
beforeEach(async () => {
  const system = await startSystem(), designs = new Map((await system.db.query<{ number: string; id: number }>('select number, id from design')).map(d => [d.number, d.id]));
  s = { ...system, designOf: nr => designs.get(`M-${nr}`)! };
});
afterEach(() => s?.stop());
const inTx = <T>(run: (ctx: Ctx) => Promise<T>) => s.db.tx(db => run({ ...s.app.context(s.user['dev:alle']), db, requestId: crypto.randomUUID() }));
const one = async <T = Record<string, unknown>>(sql: string, params: unknown[] = []) => (await s.db.query<T>(sql, params))[0]!;
const model = (revision: string) => one<{ id: number; design: number; code: string; iteration: number; state: string; geometry: number | null }>('select dr.id, dr.design_id as design, dr.code, dr.iteration, dr.state, dr.geometry_id as geometry from revision_design rd join design_revision dr on dr.id = rd.design_revision_id where rd.revision_id = $1', [s.revision[revision]]);
const latest = (number: string) => one<{ id: number; code: string; iteration: number; state: string }>('select dr.id, dr.code, dr.iteration, dr.state from design d join design_revision dr on dr.id = d.latest_revision_id where d.number = $1', [number]);
const positions = (state: number) => s.db.query<{ uid: string; child: number; fixed: number | null; transform: number[] }>('select position_uid as uid, child_design_id as child, child_revision_id as fixed, transform from design_position where parent_revision_id = $1 order by sort, id', [state]);
/** Neue Bauteilrevision ohne den Weg über AP4 */
const revise = async (nr: string, from: string, code: string) => (await one<{ id: number }>(
  `insert into part_revision (part_id, code, seq, state, name, attrs, created_by) select part_id, $2, seq + 10, 'in_work', name, attrs, created_by from part_revision where id = $1 returning id`, [s.revision[nr + from], code])).id;
const setState = async (revision: number, state: string) => { await s.db.query("update part_revision set state = $2, released_at = case when $2 = 'released' then now() else released_at end where id = $1", [revision, state]); if (state === 'released') await s.db.query('update part set released_revision_id = $1 where id = (select part_id from part_revision where id = $1)', [revision]); };

const open = (nr: string, from: string, toRevisionId: number, code: string) => inTx(ctx => openModelStates(ctx, [{ partId: s.part[nr]!, fromRevisionId: s.revision[nr + from]!, toRevisionId, code }]));
/** 100200 D ist im Beispiel in Prüfung */
const release200 = async () => { const id = s.revision['100200D']!; await inTx(ctx => followPartState(ctx, [{ revisionId: id, state: 'released' }])); await setState(id, 'released'); return model('100200D'); };

describe('Modellstände folgen den Revisionen', () => {
  it('legt zur neuen Revision einen Stand in Arbeit mit denselben Positionen an und nimmt ihn wieder zurück', async () => {
    const before = await release200(), old = await positions(before.id), id = s.revision['100200E'] = await revise('100200', 'D', 'E');
    expect(before.state).toBe('released');
    await open('100200', 'D', id, 'E');
    const now = await model('100200E'), copy = await positions(now.id);
    expect(now).toMatchObject({ design: before.design, code: 'E', iteration: 1, state: 'in_work' });
    expect((await latest('M-100200')).id).toBe(now.id);
    expect(copy.map(p => [p.uid, p.child, p.transform])).toEqual(old.map(p => [p.uid, p.child, p.transform]));
    expect(copy.every(p => p.fixed === null)).toBe(true);
    await inTx(ctx => dropModelStates(ctx, [id]));
    expect(await latest('M-100200')).toMatchObject({ id: before.id, state: 'released' });
    expect(await positions(now.id)).toEqual([]);
  });

  it('nimmt nichts zurück, wenn am Modell weitergearbeitet wurde', async () => {
    await release200();
    const id = await revise('100200', 'D', 'E');
    await open('100200', 'D', id, 'E');
    await s.db.query("update design_revision set version = version + 1 where id = (select latest_revision_id from design where number = 'M-100200')");
    expect(await inTx(ctx => dropModelStates(ctx, [id])).catch(e => toProblem(e, 'x'))).toMatchObject({ code: 'conflict' });
    expect((await latest('M-100200')).code).toBe('E');
  });

  it('hält bei der Freigabe fest, welche Stände der Unterteile gelten, auch in Gliederungen', async () => {
    // 100200 enthält die Gliederung „Verschraubung Trennfuge“ ohne eigenes Bauteil
    const released = await release200(), grouping = await latest('M-100902'), top = await positions(released.id), below = await positions(grouping.id);
    expect(grouping.state).toBe('released');
    expect(top.length * below.length).toBeGreaterThan(0);
    for (const p of [...top, ...below]) expect((await one<{ design: number }>('select design_id as design from design_revision where id = $1', [p.fixed])).design).toBe(p.child);
    // Das Unterteil 100211 D ist noch in Prüfung, es gilt also der freigegebene Stand C
    expect(top.find(p => p.fixed && p.child === s.designOf('100211'))?.fixed).toBe((await model('100211C')).id);
    // Die nächste Revision bekommt auch von der Gliederung einen neuen Stand
    const next = await revise('100200', 'D', 'E');
    await open('100200', 'D', next, 'E');
    expect(await latest('M-100902')).toMatchObject({ code: 'E', state: 'in_work' });
    expect(await positions(grouping.id)).toEqual(below);
    await inTx(ctx => dropModelStates(ctx, [next]));
    expect((await latest('M-100902')).id).toBe(grouping.id);
  });

  it('nimmt bei gemeinsamer Freigabe die Unterteile aus demselben Schritt', async () => {
    await inTx(ctx => followPartState(ctx, [{ revisionId: s.revision['100211D']!, state: 'released' }, { revisionId: s.revision['100200D']!, state: 'released' }]));
    expect((await positions((await model('100200D')).id)).find(p => p.child === s.designOf('100211'))?.fixed).toBe((await model('100211D')).id);
  });

  it('führt Gliederungen bei Prüfung und Zurückweisen mit und zeigt nach dem Verwerfen den vorigen Stand', async () => {
    const before = await release200(), grouping = await latest('M-100902'), id = s.revision['100200E'] = await revise('100200', 'D', 'E');
    await open('100200', 'D', id, 'E');
    const states = async () => [(await model('100200E')).state, (await latest('M-100902')).state];
    await inTx(ctx => followPartState(ctx, [{ revisionId: id, state: 'in_review' }]));
    expect(await states()).toEqual(['in_review', 'in_review']);
    await inTx(ctx => followPartState(ctx, [{ revisionId: id, state: 'in_work' }]));
    expect(await states()).toEqual(['in_work', 'in_work']);
    await inTx(ctx => followPartState(ctx, [{ revisionId: id, state: 'withdrawn' }]));
    expect((await model('100200E')).state).toBe('withdrawn');
    expect([(await latest('M-100200')).id, (await latest('M-100902')).id]).toEqual([before.id, grouping.id]);
  });

  it('öffnet einen gesperrten Stand nie wieder, wenn ein zweites Bauteil daran hängt', async () => {
    const shared = await model('100212A'), id = await revise('100213', 'A', 'Z');
    await s.db.query("insert into part_design (part_id, design_id, role) values ($1, $2, 'alternative')", [s.part['100213'], shared.design]);
    await s.db.query('insert into revision_design (revision_id, design_revision_id) values ($1, $2)', [id, shared.id]);
    for (const state of ['in_review', 'in_work'] as const) {
      await inTx(ctx => followPartState(ctx, [{ revisionId: id, state }]));
      await setState(id, state);
      expect((await model('100212A')).state).toBe('released');
    }
  });

  it('nutzt einen Stand, der schon in Arbeit ist, für mehrere Bauteile gemeinsam', async () => {
    const shared = await model('100212A'), [a, b] = [await revise('100212', 'A', 'M'), await revise('100213', 'A', 'X')];
    await open('100212', 'A', a, 'M');
    // 100213 bekommt dasselbe Modell und danach seine neue Revision
    await s.db.query("insert into part_design (part_id, design_id, role) values ($1, $2, 'alternative')", [s.part['100213'], shared.design]);
    await s.db.query('alter table revision_design disable trigger revision_design_guard');
    await s.db.query('insert into revision_design (revision_id, design_revision_id) values ($1, $2)', [s.revision['100213A'], shared.id]);
    await s.db.query('alter table revision_design enable trigger revision_design_guard');
    await open('100213', 'A', b, 'X');
    const states = await s.db.query('select distinct dr.id from revision_design rd join design_revision dr on dr.id = rd.design_revision_id where rd.revision_id = any($1::bigint[]) and dr.design_id = $2', [[a, b], shared.design]);
    expect(states).toHaveLength(1);
    // Rückgängig für nur eines der beiden lässt den gemeinsamen Stand stehen
    await inTx(ctx => dropModelStates(ctx, [a]));
    expect((await latest('M-100212')).state).toBe('in_work');
    await inTx(ctx => dropModelStates(ctx, [b]));
    expect((await latest('M-100212')).id).toBe(shared.id);
  });

  it('braucht für viele Revisionen nur wenige Abfragen', async () => {
    const items: Parameters<typeof openModelStates>[1] = [];
    for (const nr of ['100212', '100213', '100215', '100216', '100217', '100311', '100312', '100313', '100314', '100315', '100413', '100414', '100512', '100513', '100514', '100516']) items.push({ partId: s.part[nr]!, fromRevisionId: s.revision[nr + 'A']!, toRevisionId: await revise(nr, 'A', 'W'), code: 'W' });
    let queries = 0;
    await s.db.tx(db => openModelStates({ ...s.app.context(s.user['dev:alle']), requestId: crypto.randomUUID(), db: { ...db, query: (sql, params) => { queries++; return db.query(sql, params); }, tx: run => db.tx(run) } }, items));
    expect((await s.db.query('select 1 from revision_design where revision_id = any($1::bigint[])', [items.map(i => i.toRevisionId)])).length).toBe(16);
    expect(queries).toBeLessThan(10);
  });
});
