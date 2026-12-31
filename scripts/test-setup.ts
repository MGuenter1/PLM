import { migrate } from '@plm/db';
import { readMigrations } from '@plm/db/migrations';
import { buildTemplate, testPgUrl } from '@plm/db/testing';

/** Läuft einmal vor allen Tests und legt die Vorlagen an, die `openTemplate` kopiert. */
export default async function setup() {
  const started = performance.now();
  await buildTemplate('schema', async db => { await migrate(db, readMigrations()); });
  console.log(`Testvorlagen auf ${testPgUrl() ? 'PostgreSQL' : 'PGlite'} bereit nach ${Math.round(performance.now() - started)} ms`);
}
