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
  });
});
