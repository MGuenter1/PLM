import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DesignOp, RouteName, Input, Output } from '@plm/contracts';
import { toProblem } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem, area: number;
beforeEach(async () => { s = await startSystem(); area = (await s.db.query<{ id: number }>('select area_id as id from part where id = $1', [s.part['100300']]))[0]!.id; });
afterEach(async () => { expect(s.errors).toEqual([]); await s.stop(); });
const call = <N extends RouteName>(name: N, input: Input<N>, who: keyof TestSystem['user'] = 'dev:konstruktion'): Promise<Output<N>> => s.app.call(name, input, { userId: s.user[who] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const find = async (text: string) => (await call('designList', { text, body: {} })).rows[0]!;
const rows = (state: number) => s.db.query<{ uid: string; name: string; design: number; transform: number[]; reference: boolean; sort: number }>('select position_uid as uid, name, child_design_id as design, transform, is_reference as reference, sort from design_position where parent_revision_id = $1 order by sort', [state]);
const at = (x: number) => [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0];

describe('Design-BOM von Hand', () => {
  it('legt Baugruppe und Teile ohne 3D-Datei an und zeigt sie als Szene', async () => {
    const top = await call('designCreate', { body: { name: 'Vorrichtung', kind: 'assembly', areaId: area } }), plate = await call('designCreate', { body: { name: 'Platte', kind: 'part', areaId: area } });
    expect([top.number, plate.number]).toEqual(['M-101000', 'M-101001']);
    expect(top).toMatchObject({ kind: 'assembly', reservedBy: null, parts: [], revisions: [{ label: 'A.1', state: 'in_work', hasGeometry: false }] });
    const screw = await find('100215'), id = top.latestRevisionId;
    const { version } = await call('designEdit', { id, body: { version: 1, ops: [{ op: 'add', designId: plate.id }, { op: 'add', designId: screw.id, transform: at(10) }, { op: 'add', designId: screw.id, transform: at(20) }] } });
    const scene = await call('scene', { id, body: {} });
    expect([version, scene.nodes.name.slice(1).map(n => n.split(':')[1])]).toEqual([2, ['1', '1', '2']]);
    expect(scene.nodes.partId.slice(1)).toEqual([null, s.part['100215'], s.part['100215']]);
    expect(scene.shapes).toHaveLength(1);
  });

  it('nimmt jede Änderung mit den zurückgelieferten Schritten genau zurück', async () => {
    const top = await find('M-100300'), id = top.latestRevisionId, before = await rows(id), [a, b, c] = before, other = await find('M-100216'), sub = await call('designCreate', { body: { name: 'Untergruppe', kind: 'assembly', areaId: area } });
    let version = (await call('designGet', { id: top.id, body: {} })).revisions.at(-1)!.version;
    const ops: DesignOp[] = [
      { op: 'add', designId: sub.id, sort: 0 }, { op: 'update', positionUid: a!.uid, designId: other.id }, { op: 'update', positionUid: b!.uid, transform: at(5), name: 'Eigener Name', sort: 3 }, { op: 'update', positionUid: b!.uid, reference: true },
      { op: 'remove', positionUid: c!.uid }, { op: 'move', positionUid: a!.uid, toDesignRevisionId: sub.latestRevisionId, transform: at(7) },
    ];
    const dry = await call('designEdit', { id, body: { version, ops, dryRun: true } });
    expect([dry.version, await rows(id)]).toEqual([version, before]);
    const done = await call('designEdit', { id, body: { version, ops } }), after = await rows(id);
    expect(after.length).toBe(before.length - 1);
    expect(after.map(r => r.sort)).toEqual(after.map((_, i) => i));
    expect(await rows(sub.latestRevisionId)).toMatchObject([{ uid: a!.uid, design: other.id, name: `${other.name}:1`, transform: at(7) }]);
    const undone = await call('designEdit', { id, body: { version: done.version, ops: done.undo } });
    expect((await rows(id)).map(({ sort: _, ...r }) => r)).toEqual(before.map(({ sort: _, ...r }) => r));
    // Wiederholen geht genauso
    await call('designEdit', { id, body: { version: undone.version, ops: undone.undo } });
    expect((await rows(id)).map(r => [r.uid, r.name])).toEqual(after.map(r => [r.uid, r.name]));
    version = undone.version;
    expect(await problem(call('designEdit', { id, body: { version, ops: [{ op: 'remove', positionUid: b!.uid }] } }))).toMatchObject({ code: 'conflict', current: { version: version + 1 } });
  });

  it('verhindert Kreise, Änderungen an gesperrten und reservierten Ständen und unbekannte Modelle', async () => {
    const top = await find('M-100100'), sub = await find('M-100300'), review = await find('M-100200'), part = await find('M-100210'), edit = (id: number, ops: DesignOp[], version = 1, who?: keyof TestSystem['user']) => problem(call('designEdit', { id, body: { version, ops } }, who));
    expect(await edit(sub.latestRevisionId, [{ op: 'add', designId: top.id }])).toMatchObject({ code: 'cycle' });
    expect(await edit(sub.latestRevisionId, [{ op: 'add', designId: sub.id }])).toMatchObject({ code: 'cycle' });
    expect(await edit(review.latestRevisionId, [{ op: 'add', designId: part.id }])).toMatchObject({ code: 'locked' });
    expect(await edit(sub.latestRevisionId, [{ op: 'add', designId: 999_999 }])).toMatchObject({ code: 'validation', fields: [{ path: 'ops.0.designId' }] });
    expect(await edit(sub.latestRevisionId, [{ op: 'add', designId: part.id }], 1, 'dev:leser')).toMatchObject({ code: 'forbidden' });
    expect(await call('designReserve', { id: sub.id, body: { reserve: true } })).toEqual({ reservedBy: s.user['dev:konstruktion'] });
    const reserved = await edit(sub.latestRevisionId, [{ op: 'add', designId: part.id }], 1, 'dev:alle');
    expect([reserved.code, reserved.message.de]).toEqual(['locked', expect.stringContaining('reserviert')]);
    expect(await call('designReserve', { id: sub.id, body: { reserve: false } })).toEqual({ reservedBy: null });
  });

  it('verknüpft Bauteile und führt dabei die Revision in Arbeit mit', async () => {
    const d = await call('designCreate', { body: { name: 'Öl als Modell', kind: 'part', areaId: area, partId: s.part['100700']! } });
    expect(d).toMatchObject({ number: 'M-100700', parts: [{ partId: s.part['100700'], role: 'primary' }], revisions: [{ label: 'A.1' }] });
    expect((await call('partGet', { id: s.part['100700']!, body: {} })).revision.designs).toMatchObject([{ designId: d.id, role: 'primary' }]);
    expect(await problem(call('designCreate', { body: { name: 'Noch eins', kind: 'part', areaId: area, partId: s.part['100700']! } }))).toMatchObject({ code: 'duplicate' });
    const free = await call('designCreate', { body: { name: 'Frei', kind: 'part', areaId: area } });
    expect(await problem(call('designParts', { id: free.id, body: { version: 1, parts: [{ partId: s.part['100700']!, role: 'primary' }] } }))).toMatchObject({ code: 'duplicate' });
    const linked = await call('designParts', { id: free.id, body: { version: 1, parts: [{ partId: s.part['100700']!, role: 'simplified' }, { partId: s.part['100110']!, role: 'primary' }] } });
    expect(linked.parts.map(p => p.role)).toEqual(['primary', 'simplified']);
    expect((await call('partGet', { id: s.part['100110']!, body: {} })).revision.designs).toHaveLength(1);
    await call('designParts', { id: free.id, body: { version: linked.version, parts: [] } });
    expect((await call('partGet', { id: s.part['100110']!, body: {} })).revision.designs).toEqual([]);
    expect((await call('designList', { unlinked: true, body: {} })).rows.map(r => r.number)).toEqual(['M-100900', 'M-100901', 'M-100902', free.number]);
  });

  it('zeigt gesperrte Modelle weder einzeln noch in Listen', async () => {
    const hidden = (await call('designList', { limit: 200, body: {} }, 'dev:alle')).rows, seen = (await call('designList', { limit: 200, body: {} }, 'dev:leser')).rows;
    const gone = hidden.filter(h => !seen.some(x => x.id === h.id));
    for (const d of gone) expect(await problem(call('designGet', { id: d.id, body: {} }, 'dev:leser'))).toMatchObject({ code: 'not_found' });
    const [g] = await s.db.query<{ id: number }>('select geometry_id as id from design_revision where geometry_id is not null limit 1');
    expect((await call('features', { id: g!.id, body: {} })).faces.length).toBeGreaterThan(2);
    // Ohne exakte Merkmale misst der Viewer am Netz
    await s.db.query('update geometry set features = null where id = $1', [g!.id]);
    expect((await problem(call('features', { id: g!.id, body: {} }))).message.de).toBe('Diese Form hat keine exakten Maße.');
    expect(await problem(call('features', { id: 999_999, body: {} }))).toMatchObject({ code: 'not_found' });
  });

  it('ändert Tausende Positionen in einem Schritt', async () => {
    const top = await call('designCreate', { body: { name: 'Groß', kind: 'assembly', areaId: area } }), screw = await find('100215'), id = top.latestRevisionId;
    const started = performance.now(), { version, undo } = await call('designEdit', { id, body: { version: 1, ops: Array.from({ length: 5000 }, (_, i) => ({ op: 'add' as const, designId: screw.id, name: `S:${i}`, transform: at(i) })) } });
    await call('designEdit', { id, body: { version, ops: undo } });
    expect(await rows(id)).toEqual([]);
    expect(performance.now() - started).toBeLessThan(8000);
  });
});
