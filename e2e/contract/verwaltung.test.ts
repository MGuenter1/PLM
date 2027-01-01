// AP11 über beide Zugänge: Personen, Rollen, Bereiche und Zustand des Systems
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { adapters, problem, type Setup } from './setup.ts';

describe.each(adapters)('Verwaltung %s', (_, open) => {
  let s: Setup;
  beforeAll(async () => { s = await open(); });
  afterAll(() => s?.stop());
  const admin = () => s.as(s.system.user['dev:administration']);

  it('legt eine Person mit Rollen an, ihre Rechte gelten sofort', async () => {
    const a = await admin(), area = (await a.call('configGet', { body: {} })).areas[0]!;
    const made = await a.call('userCreate', { body: { displayName: ' Nia Nord ', email: 'Nia@Beispiel.test', roles: [{ roleKey: 'designer', areaId: area.id }, { roleKey: 'designer', areaId: area.id }] } });
    expect(made).toEqual({ id: made.id, displayName: 'Nia Nord', email: 'nia@beispiel.test', active: true, roles: [{ roleKey: 'designer', areaId: area.id }] });
    const nia = await s.as(made.id), { me } = await nia.call('configGet', { body: {} });
    expect(me.grants).toEqual([{ areaId: area.id, permissions: expect.arrayContaining(['part.edit']) }]);
    expect(await problem(nia.call('userList', { body: {} }))).toMatchObject({ code: 'forbidden' });
    expect(await problem(a.call('userCreate', { body: { displayName: 'Zweite', email: 'nia@beispiel.test', roles: [] } }))).toMatchObject({ code: 'validation', fields: [{ path: 'email', code: 'duplicate' }] });
    expect(await a.call('userSave', { id: made.id, body: { active: false, roles: [] } })).toMatchObject({ active: false, roles: [] });
    expect(await problem(nia.call('configGet', { body: {} }))).toMatchObject({ code: 'unauthenticated' });
    expect((await a.call('userList', { body: {} })).find(u => u.id === made.id)).toMatchObject({ active: false });
  });
  it('lässt immer jemanden übrig, der Rechte vergeben darf', async () => {
    const a = await admin(), users = await a.call('userList', { body: {} }), me = users.find(u => u.id === s.system.user['dev:administration'])!, other = users.find(u => u.id === s.system.user['dev:alle'])!;
    expect(await problem(a.call('userSave', { id: me.id, body: { active: false, roles: me.roles } }))).toMatchObject({ code: 'conflict' });
    const role = (await a.call('configGet', { body: {} })).roles.find(r => r.key === 'admin')!;
    expect(await problem(a.call('roleSave', { key: 'admin', body: { ...role, permissions: ['read'] } }))).toMatchObject({ code: 'conflict' });
    await a.call('userSave', { id: other.id, body: { active: true, roles: other.roles.filter(r => r.roleKey !== 'admin') } });
    expect(await problem(a.call('userSave', { id: me.id, body: { active: true, roles: [] } }))).toMatchObject({ code: 'conflict' });
    await a.call('userSave', { id: other.id, body: { active: true, roles: other.roles } });
  });
  it('ergänzt Rollen und Bereiche', async () => {
    const a = await admin();
    expect(await a.call('roleSave', { key: 'einkauf', body: { key: 'einkauf', label: { de: 'Einkauf' }, permissions: ['read', 'comment'] } })).toMatchObject({ key: 'einkauf' });
    expect(await problem(a.call('roleSave', { key: 'leer', body: { key: 'leer', label: { de: 'Leer' }, permissions: [] } }))).toMatchObject({ code: 'validation' });
    const top = await a.call('areaSave', { body: { key: 'pumpen', name: { de: 'Pumpen' }, restricted: false, active: true } }), sub = await a.call('areaSave', { body: { key: 'pumpen-klein', name: { de: 'Kleine Pumpen' }, parentId: top.id, restricted: true, singlePerson: true, active: true } });
    expect(sub).toEqual({ id: sub.id, key: 'pumpen-klein', name: { de: 'Kleine Pumpen' }, parentId: top.id, restricted: true, singlePerson: true, active: true });
    expect(await problem(a.call('areaSave', { body: { ...top, parentId: sub.id } }))).toMatchObject({ code: 'validation', fields: [{ path: 'parentId', code: 'cycle' }] });
    expect(await problem(a.call('areaSave', { body: { key: 'pumpen', name: { de: 'Noch einmal' }, restricted: false, active: true } }))).toMatchObject({ fields: [{ path: 'key', code: 'duplicate' }] });
    const config = await a.call('configGet', { body: {} });
    expect([config.roles.some(r => r.key === 'einkauf'), config.areas.find(x => x.id === sub.id)]).toEqual([true, sub]);
  });
  it('zeigt den Zustand des Systems', async () => {
    const status = await (await admin()).call('systemStatus', { body: {} });
    expect(status.indexes.map(i => i.name)).toEqual(['parts', 'structure']);
    expect(status.calls.find(c => c.route === 'configGet')!.count).toBeGreaterThan(0);
    expect(status.storage.usedBytes).toBeGreaterThan(0);
    expect([status.warnings, status.processes, status.backup]).toEqual([[], [], undefined]);
    expect(await problem((await s.as(s.system.user['dev:leser'])).call('systemStatus', { body: {} }))).toMatchObject({ code: 'forbidden' });
  });
});
