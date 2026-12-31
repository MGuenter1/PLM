import { testPgUrl } from '@plm/db/testing';
import { buildTemplates } from '@plm/testdata/testing';

/** Läuft einmal vor allen Tests und legt die Vorlagen an, die `openTemplate` kopiert. */
export default async function setup() {
  const started = performance.now();
  await buildTemplates();
  console.log(`Testvorlagen auf ${testPgUrl() ? 'PostgreSQL' : 'PGlite'} bereit nach ${Math.round(performance.now() - started)} ms`);
}
