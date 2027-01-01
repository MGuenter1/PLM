// AP14: Prüfsiegel des Protokolls. Eine nachträgliche Änderung wird gefunden, auch von jemandem mit vollem Zugriff auf die Datenbank.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkEvents, createVault, sealEvents } from '@plm/core';
import { startSystem, until, type TestSystem } from '@plm/testdata/testing';

const SECRET = 'nur-im-test-0123456789-abcdefghijkl';
let s: TestSystem;
const log: string[] = [];
beforeAll(async () => { s = await startSystem({ secret: SECRET, log: (_level, text) => { log.push(text); } }); });
afterAll(() => s?.stop());
const call = (user = s.user['dev:alle']) => ({ check: () => s.app.call('auditCheck', { body: {} }, { userId: user }), list: (q: object = {}) => s.app.call('auditList', { body: {}, ...q }, { userId: user }) });
/** Ändert am Schutz der Datenbank vorbei, prüft und stellt den alten Stand wieder her */
const tamper = async (sql: string) => {
  let found: Awaited<ReturnType<typeof checkEvents>> | undefined;
  const vault = await createVault(SECRET);
  await s.db.tx(async db => {
    for (const t of ['event', 'event_seal']) await db.query(`alter table ${t} disable trigger user`);
    await db.query(sql);
    found = await checkEvents(db, vault);
    throw new Error('zurück');
  }).catch((e: Error) => { if (e.message !== 'zurück') throw e; });
  return found!;
};

describe('Prüfsiegel', () => {
  it('siegelt alles, was seit dem letzten Mal dazukam, und nennt das Siegel im Log', async () => {
    const [{ n }] = await s.db.query<{ n: number }>('select count(*)::int as n from event') as [{ n: number }];
    expect(n).toBeGreaterThan(50);
    expect(await call().check()).toEqual({ ok: true, checkedEvents: 0, firstBroken: null, unsealed: n });
    await s.app.enqueue('audit.seal', {});
    await until(async () => (await call().check()).unsealed === 0);
    const first = await call().check();
    expect(first).toMatchObject({ ok: true, checkedEvents: n, firstBroken: null, seal: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(log.some(l => l.includes(first.seal!))).toBe(true);
    await s.app.call('mePatch', { body: { settings: { a: 1 } } }, { userId: s.user['dev:alle'] });
    expect((await call().check()).unsealed).toBe(1);
    expect(await sealEvents(s.db, await createVault(SECRET))).toHaveLength(1);
    expect(await sealEvents(s.db, await createVault(SECRET))).toHaveLength(0);
    const second = await call().check();
    expect([second.ok, second.checkedEvents, second.seal !== first.seal]).toEqual([true, n + 1, true]);
  });
  it('siegelt gleichzeitig laufend nur einmal', async () => {
    await s.app.call('mePatch', { body: { settings: { a: 2 } } }, { userId: s.user['dev:alle'] });
    const vault = await createVault(SECRET), made = await Promise.all([1, 2, 3].map(() => sealEvents(s.db, vault)));
    expect([made.flat().length, (await call().check()).ok]).toEqual([1, true]);
  });
  it('findet jede Art von nachträglicher Änderung', async () => {
    const id = (await s.db.query<{ id: number }>('select id from event order by id offset 20 limit 1'))[0]!.id, last = (await s.db.query<{ id: number }>('select max(id) as id from event'))[0]!.id;
    for (const sql of [
      `update event set actor_id = null where id = ${id}`, `update event set after = '{"x":1}' where id = ${id}`, `update event set at = at + interval '1 microsecond' where id = ${id}`, `update event set note = 'x' where id = ${id}`, `delete from event where id = ${id}`, `delete from event where id > ${id}`, 'delete from event',
      `update event set part_id = coalesce(part_id, 0) + 1 where id = ${last}`, "update event_seal set hash = repeat('0', 64) where id = (select min(id) from event_seal)", 'delete from event_seal where id = (select min(id) from event_seal)', 'update event_seal set to_event = to_event - 1 where id = (select min(id) from event_seal)',
      // Wer neu siegelt, kennt den Schlüssel nicht
      `with x as (update event set note = 'x' where id = ${last}) update event_seal set key_id = null, hash = encode(sha256('geraten'), 'hex') where id = (select max(id) from event_seal)`,
    ]) expect(await tamper(sql), sql).toMatchObject({ ok: false, firstBroken: expect.any(Number) });
    expect((await tamper(`update event set note = 'x' where id = ${last}`)).firstBroken).toBeLessThanOrEqual(last);
    expect((await call().check()).ok).toBe(true);
  });
  it('lässt ohne diesen Umweg keine Änderung zu', async () => {
    for (const sql of ["update event set note = 'x'", 'delete from event', "update event_seal set hash = 'x'", 'delete from event_seal', 'truncate event_seal']) await expect(s.db.query(sql), sql).rejects.toThrow(/unveränderlich/);
  });
  it('merkt, wenn der Schlüssel des Servers ein anderer ist', async () => {
    expect((await checkEvents(s.db, await createVault('ein-anderer-schluessel-0123456789abc'))).ok).toBe(false);
    expect((await checkEvents(s.db, await createVault())).ok).toBe(false);
  });
});

describe('Protokoll lesen', () => {
  it('filtert nach Person, Art und Zeitraum', async () => {
    const me = s.user['dev:alle'], all = await call().list({ limit: 200 });
    expect(all.map(e => e.id)).toEqual(all.map(e => e.id).toSorted((a, b) => b - a));
    const mine = await call().list({ actorId: me, objectType: 'user' });
    expect(mine.length).toBe(2);
    expect(mine.every(e => e.actorId === me && e.objectType === 'user')).toBe(true);
    const today = new Date().toISOString().slice(0, 10);
    expect((await call().list({ from: today, actorId: me })).length).toBeGreaterThan(0);
    expect(await call().list({ to: '2000-01-01' })).toEqual([]);
    expect((await call().list({ before: all[3]!.id, limit: 1 }))[0]!.id).toBe(all[4]!.id);
  });
});

describe('Gespeicherte Geheimnisse', () => {
  it('stehen verschlüsselt in der Datenbank', async () => {
    const { secret, webhook } = await s.app.call('webhookSave', { body: { url: 'https://beispiel.test/x', events: ['part.created'], active: false } }, { userId: s.user['dev:alle'] });
    const [row] = await s.db.query<{ secret: string }>('select secret from webhook where id = $1', [webhook.id]);
    expect(row!.secret).toMatch(/^enc1:/);
    expect(row!.secret).not.toContain(secret!.slice(4, 20));
    expect(await (await createVault(SECRET)).open(row!.secret)).toBe(secret);
    await expect((await createVault('ein-anderer-schluessel-0123456789abc')).open(row!.secret)).rejects.toThrow();
    const again = await createVault(SECRET);
    expect(await again.lock('a')).not.toBe(await again.lock('a'));
  });
});
