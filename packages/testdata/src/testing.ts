// Nur für Tests: ein laufendes System mit dem Beispielgetriebe, jede Testdatei bekommt ihr eigenes.
import { createHash } from 'node:crypto';
import { createApp, ProblemError, type App, type AppOptions } from '@plm/core';
import type { FileStore, UploadStore } from '@plm/core/runtime';
import { migrate, type DbHandle } from '@plm/db';
import { installCatalog } from '@plm/db/catalog';
import { readMigrations } from '@plm/db/migrations';
import { buildTemplate, openTemplate } from '@plm/db/testing';
import { diskAssets } from './disk-assets.ts';
import { installSg200 } from './sg200.ts';
import type { Subject } from './people.ts';

const assets = await diskAssets(), bundled = new Map(assets.index.files.map(f => [f.sha256, f.file]));
/** Speicher im Arbeitsspeicher. Die 3D-Dateien des Getriebes sind schon da. */
export function memoryFiles(): FileStore & { size(): number } {
  const all = new Map<string, Uint8Array>();
  return {
    async put(data) { const parts: Uint8Array[] = []; if (data instanceof Uint8Array) parts.push(data); else for await (const part of data) parts.push(part); const bytes = new Uint8Array(Buffer.concat(parts)), sha256 = createHash('sha256').update(bytes).digest('hex'); all.set(sha256, bytes); return { sha256, size: bytes.byteLength }; },
    async get(sha256) { const bytes = all.get(sha256) ?? (bundled.has(sha256) ? await assets.read(bundled.get(sha256)!) : undefined); if (!bytes) throw new ProblemError('not_found'); return new Blob([bytes as Uint8Array<ArrayBuffer>]).stream(); },
    has: async sha256 => all.has(sha256) || bundled.has(sha256),
    async drop(sha256) { all.delete(sha256); },
    size: () => all.size,
  };
}
/** Legt die 3D-Dateien des Getriebes in einen anderen Speicher, so wie es der Server beim ersten Start tut */
export async function putSamples(files: FileStore): Promise<void> { for (const f of assets.index.files) await files.put(await assets.read(f.file)); }
export function memoryUploads(): UploadStore & { count(): number } {
  const all = new Map<string, Map<number, Uint8Array>>();
  return {
    async write(id, nr, data) { (all.get(id) ?? all.set(id, new Map()).get(id)!).set(nr, data.slice()); },
    list: async id => [...all.get(id) ?? []].map(([nr, d]) => ({ nr, size: d.byteLength })).sort((a, b) => a.nr - b.nr),
    async read(id, nr) { const d = all.get(id)?.get(nr); if (!d) throw new ProblemError('not_found'); return d; },
    async remove(id) { all.delete(id); },
    count: () => all.size,
  };
}

/** Vorlagen „schema“ (leer) und „demo“ (Startkatalog und Getriebe SG-200) */
export async function buildTemplates(): Promise<void> {
  await buildTemplate('schema', async db => { await migrate(db, readMigrations()); });
  await buildTemplate('demo', async db => { await migrate(db, readMigrations()); await installCatalog(db); await installSg200(db, { assets }); });
}

export interface TestSystem { app: App; db: DbHandle & { url?: string }; files: ReturnType<typeof memoryFiles>; uploads: ReturnType<typeof memoryUploads>; user: Record<Subject, number>; part: Record<string, number>; /** „100411C“ → Nummer der Revision */ revision: Record<string, number>; errors: unknown[]; stop(): Promise<void> }
/** `prepare` ändert den Bestand, bevor das System startet */
export async function startSystem(options: Partial<AppOptions> = {}, prepare?: (db: DbHandle) => Promise<void>): Promise<TestSystem> {
  const db = await openTemplate('demo');
  await prepare?.(db);
  const files = memoryFiles(), uploads = memoryUploads(), errors: unknown[] = [];
  const pairs = async <T extends string>(sql: string) => Object.fromEntries((await db.query<{ k: string; v: number }>(sql)).map(r => [r.k, r.v])) as Record<T, number>;
  const user = await pairs<Subject>('select subject as k, id as v from app_user'), part = await pairs('select number as k, id as v from part'), revision = await pairs('select p.number || r.code as k, r.id as v from part_revision r join part p on p.id = r.part_id');
  const app = await createApp({ db, files, uploads, checkOutput: true, log: (level, text, detail) => { if (level === 'error') errors.push(detail ?? text); }, ...options });
  return { app, db, files, uploads, user, part, revision, errors, async stop() { await app.stop(); await db.close(); } };
}
export async function until(check: () => boolean | Promise<boolean>, ms = 5000): Promise<void> {
  for (const end = performance.now() + ms; performance.now() < end;) { if (await check()) return; await new Promise(done => setTimeout(done, 10)); }
  throw new Error('Zeit abgelaufen');
}
