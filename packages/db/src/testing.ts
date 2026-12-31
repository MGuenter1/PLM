// Nur für Tests: fertig eingerichtete Datenbanken in Sekundenbruchteilen, wahlweise PGlite oder ein echtes PostgreSQL.
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import type { DbHandle } from './handle.ts';
import { openPg } from './pg.ts';
import { wrapPglite } from './pglite.ts';

/** Adresse eines PostgreSQL-Servers. Gesetzt: alle Tests laufen dort, sonst auf PGlite. */
export const testPgUrl = (): string | undefined => process.env.PLM_TEST_PG || undefined;
const cache = new URL('../../../node_modules/.cache/plm-test/', import.meta.url);
const file = (name: string) => new URL(`${name}.tar`, cache);
const at = (database: string) => { const url = new URL(testPgUrl()!); url.pathname = '/' + database; return url.href; };
const admin = async <T>(run: (db: DbHandle) => Promise<T>) => { const db = openPg({ url: at('postgres'), max: 1 }); try { return await run(db); } finally { await db.close(); } };

export const openEmptyPglite = async (): Promise<DbHandle> => wrapPglite(await PGlite.create({ extensions: { pg_trgm } }));

/** Baut einmal je Testlauf eine Vorlage. Danach kostet jede Testdatenbank nur noch das Kopieren. */
export async function buildTemplate(name: string, build: (db: DbHandle) => Promise<void>): Promise<void> {
  if (testPgUrl()) {
    const database = 'plm_template_' + name;
    await admin(async db => { await db.exec(`drop database if exists ${database} with (force)`); await db.exec(`create database ${database}`); });
    const db = openPg({ url: at(database), max: 2 });
    try { await build(db); } finally { await db.close(); }
    return;
  }
  const lite = await PGlite.create({ extensions: { pg_trgm } });
  await build(await wrapPglite(lite));
  const dump = await lite.dumpDataDir('none');
  await lite.close();
  mkdirSync(cache, { recursive: true });
  const part = new URL(`${name}.${process.pid}.part`, cache);
  writeFileSync(part, new Uint8Array(await dump.arrayBuffer()));
  renameSync(part, file(name));
}

/** Eigene, beschreibbare Kopie einer Vorlage. `close()` räumt sie wieder weg. */
export async function openTemplate(name: string): Promise<DbHandle & { url?: string }> {
  if (testPgUrl()) {
    const database = `plm_test_${randomUUID().replaceAll('-', '')}`;
    // Eine Vorlage lässt sich nur kopieren, solange niemand anderes sie gerade kopiert: der Reihe nach, sonst erneut versuchen
    await admin(async db => {
      for (let attempt = 0; ; attempt++) {
        try { await db.exec(`create database ${database} template plm_template_${name}`); return; }
        catch (error) { if (attempt > 50 || (error as { code?: string }).code !== '55006') throw error; await new Promise(done => setTimeout(done, 100)); }
      }
    });
    const db = openPg({ url: at(database), max: 8 });
    return { ...db, url: at(database), close: async () => { await db.close(); await admin(a => a.exec(`drop database if exists ${database} with (force)`)); } };
  }
  if (!existsSync(file(name))) throw new Error(`Testvorlage „${name}“ fehlt. Tests über „npm test“ starten.`);
  return wrapPglite(await PGlite.create({ extensions: { pg_trgm }, loadDataDir: new Blob([readFileSync(file(name))]) }));
}
