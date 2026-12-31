// Routen aus Arbeitspaket 6 über beide Zugänge
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adapters, problem, type Setup } from './setup.ts';

describe.each(adapters)('Stücklisten, Zugang %s', (_, open) => {
  let s: Setup, welle: number, gehaeuse: number;
  beforeAll(async () => { s = await open(); welle = s.system.revision['100300C']!; gehaeuse = s.system.revision['100400B']!; });
  afterAll(() => s?.stop());

  it('ebomLines, ebomEdit und Rückgängig', async () => {
    const { version, lines } = await s.client.call('ebomLines', { id: welle, body: {} }), screw = lines.find(l => l.part.number === '100215')!;
    expect(screw).toMatchObject({ quantity: 6, unit: 'Stk', part: { name: expect.stringContaining('M5') } });
    const done = await s.client.call('ebomEdit', { id: welle, body: { version, ops: [{ op: 'update', lineUid: screw.lineUid, quantity: 8 }, { op: 'add', partId: s.system.part['100601']!, quantity: .5 }] } });
    expect(done.lines.at(-1)).toMatchObject({ unit: 'l', quantity: .5, geometryExpected: false });
    const back = await s.client.call('ebomEdit', { id: welle, body: { version: done.version, ops: done.undo } });
    expect(back.lines.map(l => [l.findNo, l.part.number, l.quantity])).toEqual(lines.map(l => [l.findNo, l.part.number, l.quantity]));
    expect(await problem(s.client.call('ebomEdit', { id: welle, body: { version, ops: [{ op: 'update', lineUid: screw.lineUid, quantity: 0 }] } }))).toMatchObject({ code: 'conflict' });
    expect(await problem(s.client.call('ebomEdit', { id: welle, body: { version: back.version, ops: [{ op: 'update', lineUid: screw.lineUid, quantity: 0 }] } }))).toMatchObject({ code: 'validation', fields: [{ path: 'ops.0.quantity' }] });
  });
  it('ebomEditMany ändert mehrere Baugruppen in einem Zug', async () => {
    const edits = await Promise.all([welle, gehaeuse].map(async id => ({ revisionId: id, version: (await s.client.call('ebomLines', { id, body: {} })).version, ops: [{ op: 'add' as const, partId: s.system.part['100417']!, quantity: 2 }] })));
    const done = await s.client.call('ebomEditMany', { body: { edits } });
    expect(done.edits.map(e => [e.revisionId, e.undo.map(o => o.op)])).toEqual([[welle, ['remove']], [gehaeuse, ['remove']]]);
    await s.client.call('ebomEditMany', { body: { edits: done.edits.map(e => ({ revisionId: e.revisionId, version: e.version, ops: e.undo })) } });
  });
  it('whereUsed nennt jede Baugruppe mit Menge bis zum Produkt', async () => {
    const { total, rows } = await s.client.call('whereUsed', { id: s.system.part['100315']!, all: true, body: {} });
    expect(rows.map(r => [r.parent.number, r.quantity, r.level, r.top])).toEqual([['100300', 1, 1, false], ['100100', 1, 2, false], ['100110', 1, 3, true]]);
    expect(total).toBe(3);
    expect((await s.client.call('whereUsed', { id: s.system.part['100315']!, all: true, rule: 'released', body: {} })).rows.length).toBeGreaterThan(0);
  });
  it('alignmentGet, alignmentApply und Rückgängig', async () => {
    const before = await s.client.call('alignmentGet', { id: welle, body: {} }), row = before.rows.find(r => r.deviation === 'quantity')!;
    expect(before).toMatchObject({ clean: false, counts: { open: 1 }, part: { number: '100300' } });
    const done = await s.client.call('alignmentApply', { id: welle, body: { version: before.version, rowIds: [row.rowId] } });
    expect(done.lines.find(l => l.part.number === '100215')).toMatchObject({ quantity: 8, positions: 8 });
    expect((await s.client.call('alignmentGet', { id: welle, body: {} })).clean).toBe(true);
    await s.client.call('ebomEdit', { id: welle, body: { version: done.version, ops: done.undo } });
    expect(await problem(s.client.call('alignmentApply', { id: welle, body: { version: before.version, rowIds: ['gibt es nicht'] } }))).toMatchObject({ code: 'conflict', status: 409, current: { revisionId: welle } });
  });
  it('alignmentException begründet eine Abweichung und nimmt die Begründung zurück', async () => {
    const a = await s.client.call('alignmentGet', { id: welle, body: {} }), { rowId } = a.rows.find(r => r.deviation === 'quantity')!;
    expect(await s.client.call('alignmentException', { id: welle, body: { version: a.version, rowId, reason: 'Zwei Schrauben liegen bei' } })).toMatchObject({ clean: true, counts: { excepted: 1 } });
    expect(await s.client.call('alignmentException', { id: welle, body: { version: a.version, rowId, reason: null } })).toMatchObject({ clean: false });
    const reader = await s.as(s.system.user['dev:leser']);
    expect(await problem(reader.call('alignmentException', { id: welle, body: { version: a.version, rowId, reason: 'darf ich nicht' } }))).toMatchObject({ code: 'forbidden' });
  });
  it('alignmentTree und alignmentTreeApply gleichen das ganze Produkt ab', async () => {
    const id = s.system.revision['100100B']!, all = await s.client.call('alignmentTree', { id, body: {} });
    expect(all).toMatchObject({ clean: false, assemblies: 5, counts: { open: 5 } });
    const items = all.items.map(a => ({ revisionId: a.revisionId, version: a.version, rowIds: a.rows.filter(r => r.proposal.length).map(r => r.rowId) })).filter(i => i.rowIds.length);
    await s.client.call('alignmentTreeApply', { id, body: { items, dryRun: true } });
    expect((await s.client.call('alignmentTree', { id, body: {} })).counts['open']).toBe(5);
    const done = await s.client.call('alignmentTreeApply', { id, body: { items } });
    expect((await s.client.call('alignmentTree', { id, body: {} })).clean).toBe(true);
    await s.client.call('ebomEditMany', { body: { edits: done.edits.map(e => ({ revisionId: e.revisionId, version: e.version, ops: e.undo })) } });
    expect((await s.client.call('alignmentTree', { id, body: {} })).counts).toEqual(all.counts);
  });
  it('ebomTotals rechnet Mengen und Masse über alle Ebenen', async () => {
    const t = await s.client.call('ebomTotals', { id: s.system.revision['100100B']!, rule: 'released', body: {} });
    expect(t).toMatchObject({ massKg: expect.any(Number), massEstimated: true });   // das Öl ist aus der Dichte gerechnet
    expect(t.rows.find(r => r.part.number === '100601')).toMatchObject({ quantity: 2.4, unit: 'l', mass: 2.136, massEstimated: true });
  });
  it('bomCompare vergleicht zwei Stände und das 3D-Modell mit der EBOM', async () => {
    const id = s.system.revision['100400B']!, [old, now] = [{ kind: 'ebom' as const, revisionId: s.system.revision['100400A']!, rule: 'as_released' }, { kind: 'ebom' as const, revisionId: id, rule: 'latest' }];
    const revisions = await s.client.call('bomCompare', { body: { left: old, right: now, multiLevel: false } });
    expect(revisions.rows.find(r => r.fields.includes('part'))).toMatchObject({ change: 'changed', left: { part: { number: '100413' } }, right: { part: { number: '100416' } } });
    const { designRevisionId } = await s.client.call('alignmentGet', { id, body: {} }), model = await s.client.call('bomCompare', { body: { left: { kind: 'design', revisionId: designRevisionId!, rule: 'latest' }, right: now, multiLevel: true } });
    expect(model.rows.map(r => r.change).sort()).toEqual(['added', 'changed', 'removed']);
  });
  it('baselineCreate und baselineList', async () => {
    const rootRevisionId = s.system.revision['100100A']!, made = await s.client.call('baselineCreate', { body: { name: 'Auslieferung', rootRevisionId, rule: 'as_released' } });
    expect((await s.client.call('baselineList', { id: s.system.part['100411']!, body: {} })).map(b => b.id)).toContain(made.id);
    expect(await problem(s.client.call('baselineCreate', { body: { name: 'Offen', rootRevisionId: s.system.revision['100100B']!, rule: 'latest' } }))).toMatchObject({ code: 'checks_failed', current: { missing: expect.any(Array) } });
  });
});
