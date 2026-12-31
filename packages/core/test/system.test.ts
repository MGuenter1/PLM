import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { LiveEvent } from '@plm/contracts';
import { toProblem, type JobHandlers } from '@plm/core';
import { startSystem, until, type TestSystem } from '@plm/testdata/testing';

const sleep = (ms: number) => new Promise(done => setTimeout(done, ms));
let s: TestSystem, runs = 0, most = 0, now = 0;
const jobs: JobHandlers = {
  'test.zaehlen': async (job, payload) => { const { bis } = payload as { bis: number }; now++; most = Math.max(most, now); for (let i = 1; i <= bis; i++) { await job.progress(i / bis, `Schritt ${i}`); await sleep(2); } now--; runs++; return { gezaehlt: bis }; },
  'test.fehler': async () => { throw new Error('geheime Einzelheit'); },
};
beforeAll(async () => { s = await startSystem({ jobs, parallelJobs: 2 }); });
afterAll(() => s?.stop());
const job = async (id: number) => s.app.call('jobGet', { id, body: {} }, { userId: s.user['dev:alle'] });
const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x'); } throw new Error('Ein Fehler war erwartet'); };

describe('Aufträge', () => {
  it('führt aus, meldet Fortschritt und liefert das Ergebnis', async () => {
    const events: LiveEvent[] = [], other: LiveEvent[] = [];
    const off = [s.app.subscribe(s.user['dev:alle'], e => events.push(e)), s.app.subscribe(s.user['dev:leser'], e => other.push(e))];
    const { id } = await s.app.enqueue('test.zaehlen', { bis: 5 }, { createdBy: s.user['dev:alle'] });
    await until(async () => (await job(id)).state === 'done');
    expect(await job(id)).toMatchObject({ progress: 1, result: { gezaehlt: 5 }, finishedAt: expect.any(String) });
    await until(() => events.some(e => e.type === 'job' && e.job.state === 'done'));
    expect(other).toEqual([]);
    off.forEach(f => f());
  });
  it('führt jeden Auftrag genau einmal aus, höchstens zwei gleichzeitig', async () => {
    runs = most = 0;
    const list = await Promise.all(Array.from({ length: 12 }, () => s.app.enqueue('test.zaehlen', { bis: 2 }, { createdBy: s.user['dev:alle'] })));
    await until(async () => (await Promise.all(list.map(j => job(j.id)))).every(j => j.state === 'done'));
    expect([runs, most]).toEqual([12, 2]);
  });
  it('beendet einen Fehler mit einer verständlichen Meldung ohne Einzelheiten', async () => {
    const { id } = await s.app.enqueue('test.fehler', {}, { createdBy: s.user['dev:alle'] });
    await until(async () => (await job(id)).state === 'failed');
    expect(JSON.stringify(await job(id))).not.toContain('geheim');
    expect((await job(id)).error?.de).toContain('nicht geklappt');
    expect(s.errors.splice(0)).toHaveLength(1);
  });
  it('nimmt einen abgestürzten Auftrag wieder auf und gibt nach drei Versuchen auf', async () => {
    const add = async (attempts: number) => (await s.db.query<{ id: number }>("insert into job (kind, payload, state, attempts, locked_at, created_by) values ('test.zaehlen', '{\"bis\":1}', 'running', $1, now() - interval '5 minutes', $2) returning id", [attempts, s.user['dev:alle']]))[0]!.id;
    const [again, over] = [await add(1), await add(3)];
    await until(async () => (await job(again)).state === 'done' && (await job(over)).state === 'failed');
    expect(s.errors.splice(0)).toHaveLength(1);
  });
  it('räumt altes Hochladen und alte Kennungen weg', async () => {
    const who = { userId: s.user['dev:alle'] }, start = async (name: string) => { const u = await s.app.call('uploadStart', { body: { name, size: 3 } }, who); if (!('chunkSize' in u)) throw new Error('Hochladen erwartet'); await s.app.writeChunk(u.id, 0, new Uint8Array([1, 2, 3]), who); return u.id; };
    const [old, fresh] = [await start('alt.stl'), await start('neu.stl')];
    await s.db.query("update upload set created_at = now() - interval '9 days' where id = $1::uuid", [old]);
    await s.db.query("update request_log set created_at = now() - interval '9 days'");
    const { id } = await s.app.enqueue('system.cleanup', {}, { createdBy: s.user['dev:alle'] });
    await until(async () => (await job(id)).state === 'done');
    expect((await job(id)).result).toMatchObject({ uploads: 1, requests: 2 });
    expect(await s.uploads.list(old)).toEqual([]);
    expect(await s.uploads.list(fresh)).toHaveLength(1);
  });
});

describe('Hochladen', () => {
  const bytes = new Uint8Array(9_000_000).map((_, i) => i * 31 % 251);
  const who = () => ({ userId: s.user['dev:konstruktion'] });
  const start = async (name: string, size: number, sha256?: string) => s.app.call('uploadStart', { body: { name, size, ...(sha256 && { sha256 }) } }, who());

  it('setzt Teile in beliebiger Reihenfolge zusammen und erkennt gleichen Inhalt', async () => {
    const up = await start('C:\\Zeichnungen\\Halter.STEP', bytes.length);
    if (!('chunkSize' in up)) throw new Error('Hochladen erwartet');
    const part = (nr: number) => s.app.writeChunk(up.id, nr, bytes.subarray(nr * up.chunkSize, (nr + 1) * up.chunkSize), who());
    await part(2); await part(0);
    expect(await problem(s.app.call('uploadFinish', { upload: up.id, body: {} }, who()))).toMatchObject({ code: 'validation', current: { missing: [1] } });
    await part(1);
    const [a, b] = await Promise.all([1, 2].map(() => s.app.call('uploadFinish', { upload: up.id, body: {} }, who())));
    expect(a).toEqual(b);
    expect(a).toMatchObject({ name: 'Halter.STEP', format: 'step', size: bytes.length });
    expect(s.uploads.count()).toBe(1);   // nur noch „neu.stl“ von oben
    const known = await start('Kopie.stp', bytes.length, a!.sha256);
    expect(known).toMatchObject({ name: 'Kopie.stp', sha256: a!.sha256 });
    expect((known as { id: number }).id).not.toBe(a!.id);
    expect(s.files.size()).toBe(1);
  });
  it('lehnt falsche Teile, leere und übergroße Dateien, Fremde und Leser ab', async () => {
    const up = await start('x.stl', 10) as { id: string };
    expect(await problem(s.app.writeChunk(up.id, 0, new Uint8Array(9), who()))).toMatchObject({ code: 'validation' });
    expect(await problem(s.app.writeChunk(up.id, 1, new Uint8Array(10), who()))).toMatchObject({ code: 'validation' });
    expect(await problem(s.app.writeChunk(up.id, 0, new Uint8Array(10), { userId: s.user['dev:alle'] }))).toMatchObject({ code: 'not_found' });
    expect(await problem(s.app.writeChunk('../../etc', 0, new Uint8Array(10), who()))).toMatchObject({ code: 'not_found' });
    expect(await problem(start('leer.stl', 0))).toMatchObject({ code: 'validation' });
    expect(await problem(start('groß.stl', 5 * 1024 ** 3))).toMatchObject({ code: 'too_large', status: 413 });
    expect(await problem(s.app.call('uploadStart', { body: { name: 'x.stl', size: 1 } }, { userId: s.user['dev:leser'] }))).toMatchObject({ code: 'forbidden' });
    const wrong = await start('y.stl', 3, 'a'.repeat(64)) as { id: string };
    await s.app.writeChunk(wrong.id, 0, new Uint8Array(3), who());
    expect(await problem(s.app.call('uploadFinish', { upload: wrong.id, body: {} }, who()))).toMatchObject({ code: 'validation', message: { de: expect.stringContaining('beschädigt') } });
  });
});

describe('Live-Meldungen', () => {
  it('meldet eine Änderung, sobald der Index sie enthält', async () => {
    const seen: string[] = [], id = s.part['100411']!, revision = s.revision['100411C']!, who = { userId: s.user['dev:alle'] };
    const name = async () => (await s.app.call('partsRows', { body: { revisionIds: [revision], columns: [] } }, who))[0]!.name;
    const off = s.app.subscribe(who.userId, async e => { if (e.type === 'parts' && e.partIds.includes(id)) seen.push(await name()); });
    await s.db.query("update part_revision set name = 'Zahnrad neu' where id = $1", [revision]);
    await until(() => seen.length > 0);
    expect(seen).toEqual(['Zahnrad neu']);
    off();
  });
  it('lädt eine neu veröffentlichte Konfiguration ohne Neustart', async () => {
    const events: LiveEvent[] = [], off = s.app.subscribe(s.user['dev:leser'], e => events.push(e));
    await s.db.tx(async db => { await db.query("update attribute_def set label = '{\"de\":\"Material\"}' where key = 'werkstoff'"); await db.query("insert into config_release (state, snapshot, published_at) values ('published', '{}', now())"); });
    await until(() => events.some(e => e.type === 'config'));
    expect(events.find(e => e.type === 'config')).toEqual({ type: 'config', release: 2 });
    expect((await s.app.call('configGet', { body: {} }, { userId: s.user['dev:leser'] })).attributes.find(a => a.key === 'werkstoff')?.label.de).toBe('Material');
    off();
  });
});
