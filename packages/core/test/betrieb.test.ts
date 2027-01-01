// Betrieb: Zustand der Sicherung, Störungen und ihre Meldung, Aufräumen ausgegebener Dateien
import { afterAll, beforeAll, expect, it } from 'vitest';
import { startSystem, until, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem;
beforeAll(async () => { s = await startSystem({ expectBackup: true, version: '1.2.3' }); });
afterAll(() => s?.stop());
const admin = () => ({ userId: s.user['dev:administration'] }), status = () => s.app.call('systemStatus', { body: {} }, admin()), codes = async () => (await status()).warnings.map(w => w.code);
const told = async (who: 'dev:administration' | 'dev:konstruktion') => (await s.app.call('notificationList', { body: {} }, { userId: s.user[who] })).filter(n => n.kind === 'system').map(n => n.payload.text.de);

it('nennt alle laufenden Dienste und einen Umwandler, der verschwunden ist', async () => {
  await s.app.watch('server-a', 5e7);
  expect((await status()).processes).toMatchObject([{ kind: 'server', name: 'server-a', version: '1.2.3', memoryBytes: 5e7 }]);
  await s.db.query("insert into server_process (id, kind, name, version, started_at, seen_at) values (gen_random_uuid(), 'converter', '3d', '1.2.3', now(), now() - interval '6 minutes')");
  expect(await codes()).toEqual(['converter.gone']);
  await s.db.query("delete from server_process where kind = 'converter'");
});

it('meldet eine stehende Sicherung einmal und nach der Behebung wieder neu, nur an die Administration', async () => {
  const at = (minutes: number) => s.db.query('insert into backup_state (secured_at, base_at, restorable_from, free_bytes) values (now() - make_interval(mins => $1::int), now(), now() - interval \'20 days\', 9000000000) on conflict (only_one) do update set secured_at = excluded.secured_at', [minutes]);
  await at(0);
  await s.app.watch('a', 1);
  expect([await codes(), await told('dev:administration')]).toEqual([[], []]);
  await at(5);
  await s.app.watch('a', 1); await s.app.watch('a', 1);
  expect(await codes()).toEqual(['backup.late']);
  expect(await told('dev:administration')).toEqual(['Die Sicherung steht still.']);
  expect(await told('dev:konstruktion')).toEqual([]);
  await at(0); await s.app.watch('a', 1);
  await at(5); await s.app.watch('a', 1);
  expect(await told('dev:administration')).toHaveLength(2);
  await at(0);
});

it('zeigt das Ergebnis der Probe und meldet, wenn sie scheitert', async () => {
  await s.db.query("insert into backup_run (kind, started_at, finished_at, ok, loss_seconds) values ('test', now() - interval '40 seconds', now(), true, 12)");
  expect((await status()).backup).toMatchObject({ test: { ok: true, seconds: 40, lossSeconds: 12 }, freeBytes: 9e9 });
  expect(await codes()).toEqual([]);
  await s.db.query("insert into backup_run (kind, started_at, ok, note) values ('test', now(), false, '{\"de\":\"Datei fehlt.\"}')");
  expect((await status()).warnings).toMatchObject([{ code: 'backup.test', text: { de: 'Die Probe der Wiederherstellung ist gescheitert. Datei fehlt.' } }]);
  await s.db.query("delete from backup_run");
});

it('räumt ausgegebene Dateien nach einer Woche weg, aber nichts, was noch jemand braucht', async () => {
  const who = { userId: s.user['dev:alle'] }, make = async (format: 'csv' | 'xlsx' | 'pdf') => {
    const { id } = await s.app.call('exportStart', { body: { kind: 'parts', format, revisionIds: [s.revision['100411C']!] } }, who);
    await until(async () => (await s.app.call('jobGet', { id, body: {} }, who)).state === 'done');
    return (await s.app.call('jobGet', { id, body: {} }, who)).result as { fileId: number; sha256: string };
  };
  const [old, used, fresh] = [await make('csv'), await make('xlsx'), await make('pdf')];
  await s.db.query("update file set uploaded_at = now() - interval '8 days' where id = any($1::bigint[])", [[old.fileId, used.fileId]]);
  await s.db.query("insert into attachment (revision_id, file_id, kind, title) values ($1, $2, 'other', 'Liste')", [s.revision['100411C'], used.fileId]);
  const { id } = await s.app.enqueue('system.cleanup', {}, { createdBy: who.userId });
  await until(async () => (await s.app.call('jobGet', { id, body: {} }, who)).state === 'done');
  expect((await s.app.call('jobGet', { id, body: {} }, who)).result).toMatchObject({ exports: 1 });
  expect(await Promise.all([old, used, fresh].map(f => s.files.has(f.sha256)))).toEqual([false, true, true]);
  expect(await s.db.query("select before ->> 'sha256' as sha from event where object_type = 'file' and action = 'deleted'")).toEqual([{ sha: old.sha256 }]);
});
