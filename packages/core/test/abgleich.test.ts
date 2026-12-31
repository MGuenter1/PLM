import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Alignment } from '@plm/contracts';
import { alignmentService, copyEbom, freezeEbom, toProblem } from '@plm/core';
import { DEVIATIONS } from '@plm/testdata';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import { workbench, type Bench } from '@plm/testdata/workbench';

let s: TestSystem, me: { userId: number };
beforeAll(async () => { s = await startSystem({ parallelJobs: 0 }); me = { userId: s.user['dev:stueckliste'] }; });
afterAll(() => s?.stop());
const reload = async () => { const c = s.app.context(me.userId); await c.parts.rebuild(); await c.structure.rebuild(); };
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };
const get = (id: number, user = me) => s.app.call('alignmentGet', { id, body: {} }, user);
const tree = (id: number, user = me) => s.app.call('alignmentTree', { id, body: {} }, user);
const lines = async (id: number) => (await s.app.call('ebomLines', { id, body: {} }, me)).lines;
const short = (a: Alignment) => a.rows.map(r => [r.deviation, r.findNo ?? null, (r.designPart ?? r.ebomPart)?.name ?? r.model?.name, r.designCount, r.ebomQuantity, ...(r.exception ? [r.exception.stale ? 'überholt' : 'begründet'] : [])]);
const open = (a: Alignment) => a.rows.filter(r => r.deviation !== 'none');
const apply = async (id: number, rows = 'all' as 'all' | string[], dryRun = false) => { const a = await get(id); return s.app.call('alignmentApply', { id, body: { version: a.version, rowIds: rows === 'all' ? open(a).map(r => r.rowId) : rows, ...(dryRun && { dryRun: true }) } }, me); };
const undo = async (id: number, done: { version: number; undo: Parameters<typeof s.app.call<'ebomEdit'>>[1]['body']['ops'] }) => s.app.call('ebomEdit', { id, body: { version: done.version, ops: done.undo } }, me);
const plain = async (id: number) => (await lines(id)).map(({ id: _, version: __, ...l }) => l);

describe('Getriebe SG-200', () => {
  it('findet im ganzen Produkt genau die fünf eingebauten Abweichungen', async () => {
    const all = await tree(s.revision['100100B']!), found = all.items.flatMap(a => open(a).map(r => ({ asm: a.part.number, deviation: r.deviation, design: r.designCount, ebom: r.ebomQuantity ?? 0, nr: r.designPart?.number ?? r.ebomPart?.number, ebomNr: r.ebomPart?.number })));
    expect(found).toHaveLength(5);
    for (const d of DEVIATIONS) expect(found).toContainEqual(expect.objectContaining({ asm: d.asm, deviation: d.deviation, nr: d.nr, design: d.design, ebom: d.ebom, ...('ebomNr' in d && { ebomNr: d.ebomNr }) }));
    expect(all).toMatchObject({ clean: false, assemblies: 5, counts: { only_design: 1, only_ebom: 1, quantity: 2, other_part: 1, excepted: 0, open: 5 } });
  });
  it('führt Öl, Dichtmittel und Typenschild als Positionen ohne Geometrie und den Motor-Bauraum als Referenz', async () => {
    const { items } = await tree(s.revision['100100B']!), housing = items.find(a => a.part.number === '100200')!;
    expect(housing.rows.map(r => [r.deviation, r.ebomPart!.number, r.positionPaths.length])).toEqual([['none', '100601', 0], ['none', '100602', 0], ['none', '100603', 0]]);
    expect((await get(s.revision['100100B']!)).ignored.map(i => i.name)).toEqual(['Einbauumgebung:1']);
  });
  it('löst die Gliederung „Trennfuge“ auf', async () => {
    const screws = (await get(s.revision['100200D']!)).rows.find(r => r.ebomPart?.number === '100212')!;
    expect(screws).toMatchObject({ deviation: 'none', designCount: 8, ebomQuantity: 8, unassigned: [] });
    expect(screws.positionPaths.every(p => p.length === 2)).toBe(true);
  });
  it('schlägt zu jeder Abweichung das Richtige vor', async () => {
    const [w, z] = [await get(s.revision['100300C']!), await get(s.revision['100400B']!)], of = (a: Alignment, d: string) => a.rows.find(r => r.deviation === d)!;
    expect(of(w, 'quantity')).toMatchObject({ findNo: expect.any(Number), unassigned: [expect.any(Number), expect.any(Number)], proposal: [{ op: 'update', quantity: 8 }] });
    expect(of(z, 'only_design').proposal).toMatchObject([{ op: 'add', partId: s.part['100315'], quantity: 1, origin: 'design' }]);
    expect(of(z, 'other_part').proposal).toMatchObject([{ op: 'update', partId: s.part['100413'] }]);
    expect(of(z, 'only_ebom').proposal).toMatchObject([{ op: 'update', geometryExpected: false }]);   // kam von Hand, war nie im Modell
  });
  it('ist nach dem Übernehmen ohne Abweichung und nach Rückgängig wieder wie vorher', async () => {
    const id = s.revision['100400B']!, before = await plain(id), was = await get(id), done = await apply(id);
    expect(await get(id)).toMatchObject({ clean: true, counts: { open: 0 } });
    expect((await lines(id)).find(l => l.part.number === '100315')).toMatchObject({ origin: 'design', quantity: 1, positions: 1 });
    await undo(id, done);
    expect(await plain(id)).toEqual(before);
    expect(short(await get(id))).toEqual(short(was));
  });
  it('vergleicht einen freigegebenen Stand mit seinem eigenen Modellstand', async () => { expect(await get(s.revision['100300B']!)).toMatchObject({ clean: true, designRevisionId: expect.any(Number) }); });
  it('meldet der Freigabe denselben Stand', async () => {
    expect(await alignmentService.status(s.db, s.revision['100400B']!)).toMatchObject({ clean: false, counts: { open: 3 } });
    expect(await alignmentService.status(s.db, s.revision['100411C']!)).toMatchObject({ clean: true });   // Einzelteil
  });
});

describe('Aus der Design-BOM ableiten', () => {
  let b: Bench;
  beforeAll(async () => {
    b = await workbench(s.db, w => {
      for (const k of ['schraube', 'mutter', 'platte', 'deckel']) w.part(k); w.part('seil', { unit: 'm' }); w.part('oel', { unit: 'l', cls: 'betriebsstoff', model: false }); w.part('raum'); w.loose('entwurf');
      w.group('satz', ['schraube', 'mutter']); w.group('saetze', ['satz', 'satz']);
      w.assembly('rad', { places: ['platte', 'schraube', 'schraube'] });
      w.assembly('wagen', { places: ['rad', 'rad', 'saetze', 'schraube', { of: 'raum', reference: true }, 'seil'], lines: [{ part: 'deckel', findNo: 15, quantity: 2 }, { part: 'oel', findNo: 25, quantity: .5, geometry: false }] });
      w.assembly('kiste', { places: ['platte', 'entwurf'] });
    }, 'A');
    await reload();
  });
  it('zeigt zuerst eine Vorschau und schreibt nichts', async () => {
    const id = b.revision['wagen']!, before = await lines(id), out = await apply(id, 'all', true);
    expect(out.lines.map(l => [l.findNo, l.part.name, l.quantity])).toEqual([[15, 'deckel', 2], [25, 'oel', .5], [30, 'rad', 2], [40, 'schraube', 3], [50, 'mutter', 2], [60, 'seil', null]]);
    expect(await lines(id)).toEqual(before);
  });
  it('fasst zusammen, löst Gliederungen auf, lässt Referenzen weg und behält Positionen von Hand', async () => {
    const id = b.revision['wagen']!, before = await plain(id), done = await apply(id);
    expect((await lines(id)).map(l => [l.findNo, l.part.name, l.quantity, l.asRequired, l.origin, l.positions])).toEqual([
      [15, 'deckel', 2, false, 'manual', 0], [25, 'oel', .5, false, 'manual', 0], [30, 'rad', 2, false, 'design', 2], [40, 'schraube', 3, false, 'design', 3], [50, 'mutter', 2, false, 'design', 2], [60, 'seil', null, true, 'design', 1]]);
    expect(await get(id)).toMatchObject({ clean: true, ignored: [{ name: 'raum:1' }] });
    await undo(id, done);
    expect(await plain(id)).toEqual(before);
  });
  it('leitet ein ganzes Produkt in einem Zug ab, auch Baugruppen, die in der EBOM noch fehlen, und nimmt es zurück', async () => {
    const id = b.revision['wagen']!, all = await tree(id);
    expect(all.items.map(a => a.part.name)).toEqual(['wagen', 'rad']);
    const done = await s.app.call('alignmentTreeApply', { id, body: { items: all.items.map(a => ({ revisionId: a.revisionId, version: a.version, rowIds: open(a).map(r => r.rowId) })) } }, me);
    expect(await tree(id)).toMatchObject({ clean: true, assemblies: 2 });
    expect((await lines(b.revision['rad']!)).map(l => [l.findNo, l.part.name, l.quantity])).toEqual([[10, 'platte', 1], [20, 'schraube', 2]]);
    await s.app.call('ebomEditMany', { body: { edits: done.edits.map(e => ({ revisionId: e.revisionId, version: e.version, ops: e.undo })) } }, me);
    expect(await lines(b.revision['rad']!)).toEqual([]);
  });
  it('nennt ein Modell ohne Bauteil beim Namen und schlägt nichts vor', async () => {
    const id = b.revision['kiste']!, row = (await get(id)).rows.find(r => r.model)!;
    expect(row).toMatchObject({ deviation: 'only_design', model: { name: 'entwurf' }, proposal: [] });
    expect(await problem(apply(id, [row.rowId]))).toMatchObject({ code: 'validation', fields: [{ path: 'rowIds.0', code: 'no_proposal' }] });
  });
  it('lehnt eine Zeile ab, die es so nicht mehr gibt, und schickt den aktuellen Stand mit', async () => {
    const id = b.revision['rad']!, row = (await get(id)).rows.find(r => r.designPart?.name === 'schraube')!;
    await s.app.call('ebomEdit', { id, body: { version: (await get(id)).version, ops: [{ op: 'add', partId: b.part['schraube']!, quantity: 1 }] } }, me);
    expect(await problem(apply(id, [row.rowId]))).toMatchObject({ code: 'conflict', current: { revisionId: id, counts: { quantity: 1, only_design: 1 } } });
  });
});

describe('Begründete Ausnahmen', () => {
  let b: Bench, id: number;
  beforeAll(async () => { b = await workbench(s.db, w => { for (const k of ['a', 'b', 'c']) w.part(k); w.assembly('topf', { places: ['a', 'a', 'b'], lines: [{ part: 'a', quantity: 3, paths: ['a#1', 'a#2'] }, { part: 'c', quantity: 1 }] }); }, 'E'); id = b.revision['topf']!; await reload(); });
  const reason = async (deviation: string, text: string | null) => { const a = await get(id); return s.app.call('alignmentException', { id, body: { version: a.version, rowId: a.rows.find(r => r.deviation === deviation)!.rowId, reason: text } }, me); };
  it('nimmt begründete Abweichungen aus der offenen Liste, für jede Art', async () => {
    expect(await reason('quantity', 'Eine als Ersatz im Beutel')).toMatchObject({ clean: false, counts: { quantity: 0, excepted: 1, open: 2 } });
    await reason('only_design', 'Kommt mit dem Zulieferteil'); const done = await reason('only_ebom', 'Steckt im Beipack');
    expect(done).toMatchObject({ clean: true, counts: { excepted: 3, open: 0 } });
    expect(done.rows.find(r => r.deviation === 'quantity')!.exception).toEqual({ reason: 'Eine als Ersatz im Beutel', decidedBy: me.userId, decidedAt: expect.any(String), stale: false });
  });
  it('meldet sie wieder, sobald sich eine Seite ändert, und lässt sie gelten, wenn alles ist wie vorher', async () => {
    const lineUid = (await lines(id))[0]!.lineUid, version = (await get(id)).version, done = await s.app.call('ebomEdit', { id, body: { version, ops: [{ op: 'update', lineUid, quantity: 4 }] } }, me);
    expect(await get(id)).toMatchObject({ clean: false, counts: { quantity: 1, open: 1, excepted: 2 } });
    expect((await get(id)).rows[0]!.exception).toMatchObject({ stale: true, reason: 'Eine als Ersatz im Beutel' });
    await undo(id, done);
    expect(await get(id)).toMatchObject({ clean: true });
    // Jetzt ändert sich das 3D-Modell: ein drittes Teil b kommt hinzu
    await s.db.query('insert into design_position (parent_revision_id, name, child_design_id, transform, sort) values ($1, $2, $3, $4, 9)', [b.model['topf'], 'b:2', b.design['b'], [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]]);
    expect((await get(id)).rows.filter(r => r.exception?.stale).map(r => r.designPart?.name)).toEqual(['b']);
  });
  it('gibt die Begründung wieder frei und schreibt beides ins Protokoll', async () => {
    expect((await reason('only_ebom', null)).rows.find(r => r.deviation === 'only_ebom')!.exception).toBeUndefined();
    const rows = await s.db.query<{ action: string; note: string | null }>('select action, note from event where part_id = $1 order by id', [b.part['topf']]);
    expect(rows.filter(r => r.action.startsWith('exception')).map(r => [r.action, r.note])).toEqual([['exception_added', 'Eine als Ersatz im Beutel'], ['exception_added', 'Kommt mit dem Zulieferteil'], ['exception_added', 'Steckt im Beipack'], ['exception_removed', null]]);
    expect(await problem(reason('only_ebom', '  x  '))).toMatchObject({ code: 'validation', fields: [{ path: 'reason' }] });
  });
});

describe('Alternativteile und gleiche Teile in zwei Positionen', () => {
  let b: Bench;
  beforeAll(async () => {
    b = await workbench(s.db, w => {
      for (const k of ['stift', 'ersatz', 'buchse']) w.part(k);
      w.assembly('gelenk', { places: ['stift', 'ersatz', 'buchse'], lines: [{ part: 'stift', quantity: 2, substitutes: ['ersatz'] }, { part: 'buchse' }] });
      w.assembly('kette', { places: ['stift', 'stift', 'stift'], lines: [{ part: 'stift', findNo: 10, quantity: 2, paths: ['stift#1', 'stift#2'] }, { part: 'stift', findNo: 20, paths: ['stift#3'] }] });
    }, 'G');
    await reload();
  });
  it('nimmt ein Alternativteil im 3D-Modell an und meldet es, sobald es in der EBOM nicht mehr erlaubt ist', async () => {
    const id = b.revision['gelenk']!, lineUid = (await lines(id))[0]!.lineUid;
    expect(await get(id)).toMatchObject({ clean: true, counts: { open: 0 } });
    await s.app.call('ebomEdit', { id, body: { version: (await get(id)).version, ops: [{ op: 'substitutes', lineUid, partIds: [] }] } }, me);
    expect(short(await get(id)).filter(r => r[0] !== 'none')).toEqual([['quantity', 10, 'stift', 1, 2], ['only_design', null, 'ersatz', 1, null]]);
  });
  it('hält zwei Positionen desselben Teils auseinander und meldet die richtige, wenn im Modell eines fehlt', async () => {
    const id = b.revision['kette']!;
    expect(short(await get(id))).toEqual([['none', 10, 'stift', 2, 2], ['none', 20, 'stift', 1, 1]]);
    await s.db.query("delete from design_position where parent_revision_id = $1 and name = 'stift:3'", [b.model['kette']]);
    expect(short(await get(id))).toEqual([['none', 10, 'stift', 2, 2], ['only_ebom', 20, 'stift', 0, 1]]);
  });
});

describe('Verschobene Unterbaugruppe, Sicht und Freigabe', () => {
  it('meldet eine umgehängte Unterbaugruppe an beiden Stellen und ist danach sauber', async () => {
    const b = await workbench(s.db, w => { w.part('s'); w.assembly('motor', { places: ['s'], lines: [{ part: 's', paths: ['s#1'] }] }); w.assembly('vorn', { places: ['s', 'motor'], lines: [{ part: 's', paths: ['s#1'], origin: 'design' }, { part: 'motor', paths: ['motor#1'], origin: 'design' }] }); w.assembly('hinten', { places: ['s'], lines: [{ part: 's', paths: ['s#1'] }] }); w.assembly('auto', { places: ['vorn', 'hinten'], lines: [{ part: 'vorn', paths: ['vorn#1'] }, { part: 'hinten', paths: ['hinten#1'] }] }); }, 'V');
    await reload();
    const root = b.revision['auto']!;
    expect(await tree(root)).toMatchObject({ clean: true, assemblies: 4, items: [] });
    await s.db.query('update design_position set parent_revision_id = $1 where child_design_id = $2', [b.model['hinten'], b.design['motor']]);
    const all = await tree(root);
    expect(all.items.map(a => [a.part.name, ...open(a).map(r => [r.deviation, (r.ebomPart ?? r.designPart)!.name, r.proposal[0]!.op])])).toEqual([['vorn', ['only_ebom', 'motor', 'remove']], ['hinten', ['only_design', 'motor', 'add']]]);
    await s.app.call('alignmentTreeApply', { id: root, body: { items: all.items.map(a => ({ revisionId: a.revisionId, version: a.version, rowIds: open(a).map(r => r.rowId) })) } }, me);
    expect(await tree(root)).toMatchObject({ clean: true, assemblies: 4 });
  });
  it('zeigt gesperrte Teile ohne Namen und lässt sie nicht übernehmen', async () => {
    const b = await workbench(s.db, w => { w.part('offen'); w.part('geheim', { area: 'kundenprojekt' }); w.assembly('mix', { places: ['geheim', 'offen'] }); }, 'G');
    await reload();
    const other = { userId: s.user['dev:getriebe'] }, a = await get(b.revision['mix']!, other), row = a.rows[0]!;
    expect(row).toMatchObject({ deviation: 'only_design', proposal: [], designPart: { hidden: true, number: '', name: '' } });
    expect(JSON.stringify(a)).not.toContain('geheim');
    expect(await problem(get(s.revision['100700A']!, other))).toMatchObject({ code: 'not_found' });
  });
  it('ändert nichts an gesperrten Ständen', async () => {
    const b = await workbench(s.db, w => { w.part('x', { state: 'released' }); w.assembly('zu', { state: 'released', places: ['x', 'x'], lines: [{ part: 'x' }] }); }, 'Z');
    await reload();
    expect((await get(b.revision['zu']!)).counts).toMatchObject({ quantity: 1 });
    expect(await problem(apply(b.revision['zu']!))).toMatchObject({ code: 'locked' });
  });
  it('hält Zuordnungen beim Einfrieren fest, damit die nächste Revision einen Tausch erkennt', async () => {
    const b = await workbench(s.db, w => { w.part('alt', { state: 'released' }); w.part('neu', { state: 'released' }); w.assembly('v1', { places: ['alt', 'alt'], lines: [{ part: 'alt', quantity: 2 }] }); w.assembly('v2', { places: ['neu', 'neu'] }); }, 'F');
    await reload();
    await s.db.tx(db => freezeEbom(db, [b.revision['v1']!], me.userId));
    expect((await lines(b.revision['v1']!))[0]).toMatchObject({ positions: 2 });
    // v2 steht hier für die nächste Revision: dieselben Einbauorte, aber ein neues Teil darin
    await s.db.tx(db => copyEbom(db, [{ from: b.revision['v1']!, to: b.revision['v2']! }], { userId: me.userId, alignment: true }));
    await s.db.query('update design_position set position_uid = (select x.position_uid from design_position x where x.parent_revision_id = $1 and x.sort = design_position.sort) where parent_revision_id = $2', [b.model['v1'], b.model['v2']]);
    expect(short(await get(b.revision['v2']!))).toEqual([['other_part', 10, 'neu', 2, 2]]);
  });
});
