import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client } from '@plm/contracts';
import { adapters, problem, type Setup } from './setup.ts';

describe.each(adapters)('Änderungen %s', (_, start) => {
  let s: Setup, maker: Client, approver: Client, areaId: number;
  beforeAll(async () => { s = await start(); maker = await s.as(s.system.user['dev:konstruktion']); approver = await s.as(s.system.user['dev:freigabe']); areaId = (await s.system.db.query<{ id: number }>("select id from area where key = 'getriebe'"))[0]!.id; });
  afterAll(() => s?.stop());
  const part = (name: string, laenge: number) => maker.call('partCreate', { body: { classKey: 'drehteil', areaId, name, attrs: { werkstoff: 's235jr', masse: 1, durchmesser: 10, laenge }, duplicateNote: 'Test' } });

  it('führt von der Anlage über Prüfung und Rückgabe zur Freigabe', async () => {
    const a = await part('Bolzen eins', 31), b = await part('Bolzen zwei', 32);
    let c = await maker.call('changeCreate', { body: { title: 'Neue Bolzen', addParts: [{ partId: a.part.id, action: 'new' }] } });
    c = await maker.call('changePatch', { id: c.id, body: { addParts: [{ partId: b.part.id, action: 'new' }] } });
    expect(c.items.map(i => i.part.name)).toEqual(['Bolzen eins', 'Bolzen zwei']);
    expect(c.may).toContain('change.edit');
    c = await maker.call('changeTransition', { id: c.id, body: { version: c.version, to: 'in_review' } });
    expect(await problem(maker.call('changeTransition', { id: c.id, body: { version: c.version, to: 'approved' } }))).toMatchObject({ code: 'forbidden' });
    const work = await approver.call('workList', { body: {} });
    expect(work.toDecide.map(d => d.change?.id)).toContain(c.id);
    c = await approver.call('changeTransition', { id: c.id, body: { version: c.version, to: 'draft', comment: 'Maß prüfen' } });
    expect(c).toMatchObject({ state: 'draft', approvals: [{ decision: 'rejected', comment: 'Maß prüfen' }] });
    expect((await maker.call('notificationList', { body: {} }))[0]).toMatchObject({ kind: 'returned', payload: { changeId: c.id } });
    c = await maker.call('changeTransition', { id: c.id, body: { version: c.version, to: 'in_review' } });
    c = await approver.call('changeTransition', { id: c.id, body: { version: c.version, to: 'approved' } });
    expect(c).toMatchObject({ state: 'implemented', items: [{ part: { state: 'released' } }, { part: { state: 'released' } }] });
    expect(await maker.call('changeGet', { id: c.id, body: {} })).toMatchObject({ id: c.id, state: 'implemented' });
  });
  it('listet, sucht und zeigt die Auswirkung', async () => {
    const [sample] = await s.client.call('changeList', { text: 'zahnrad', open: true, body: {} });
    expect(sample).toMatchObject({ number: 'Ä-0001', state: 'draft', parts: 2, toDecide: false });
    const { rows, total } = await s.client.call('changeImpact', { id: sample!.id, body: {} });
    expect(total).toBe(rows.length);
    expect(rows.length).toBeGreaterThan(0);
    expect(await problem(s.client.call('changeImpact', { id: 999_999, body: {} }))).toMatchObject({ code: 'not_found' });
  });
  it('beobachtet ein Teil und meldet Kommentare', async () => {
    const { part: p } = await part('Beobachtet', 33), watcher = await s.as(s.system.user['dev:stueckliste']);
    await watcher.call('subscribe', { id: p.id, body: { on: true } });
    expect((await watcher.call('partGet', { id: p.id, body: {} })).part.subscribed).toBe(true);
    await maker.call('commentCreate', { id: p.id, body: { body: 'Hallo zusammen' } });
    expect((await watcher.call('notificationList', { body: {} }))[0]).toMatchObject({ kind: 'comment', payload: { partId: p.id, text: { de: expect.stringContaining('Hallo zusammen') } } });
    await watcher.call('subscribe', { id: p.id, body: { on: false } });
    expect((await watcher.call('partGet', { id: p.id, body: {} })).part.subscribed).toBe(false);
  });
});
