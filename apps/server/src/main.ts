// Startet den Server. Alle Einstellungen kommen aus Umgebungsvariablen, siehe README.
import { hostname } from 'node:os';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createConverter, findPython } from '@plm/converter';
import { createApp, designJobs } from '@plm/core';
import { migrate, type DbHandle } from '@plm/db';
import { installCatalog } from '@plm/db/catalog';
import { readMigrations } from '@plm/db/migrations';
import { accountAuth } from './accounts.ts';
import { devAuth } from './auth.ts';
import { buildServer } from './server.ts';
import { readSecret, readSignIn } from './settings.ts';
import { diskFiles, diskUploads } from './stores.ts';
import { sendWebhook } from './webhook.ts';

const env = process.env, production = env.NODE_ENV === 'production', dataDir = env.PLM_DATA_DIR ?? '.data', log = (text: string, detail?: unknown) => console.log(new Date().toISOString(), text, detail ?? '');
// Ohne Kennwort nur beim Entwickeln oder wenn es ausdrücklich so gewünscht ist. PLM_DEV_LOGIN=0 zeigt die echte Anmeldung auch dort.
const choose = env.PLM_DEV_LOGIN ? env.PLM_DEV_LOGIN === '1' : !production;
if (production && choose) log('ACHTUNG: PLM_DEV_LOGIN=1, jeder im Netz kann sich ohne Kennwort als beliebige Person anmelden.');
const signIn = readSignIn(env, log), secret = readSecret(env, dataDir, log);
if (production && !env.PLM_DATABASE_URL) throw new Error('PLM_DATABASE_URL fehlt.');

async function openDatabase(): Promise<DbHandle> {
  if (env.PLM_DATABASE_URL) { const { openPg } = await import('@plm/db/pg'); return openPg({ url: env.PLM_DATABASE_URL, max: Number(env.PLM_DATABASE_POOL ?? 10), onError: e => log('Datenbank', e) }); }
  log('Ohne PLM_DATABASE_URL läuft PostgreSQL eingebettet, nur zum Entwickeln.');
  const [{ PGlite }, { pg_trgm }, { wrapPglite }] = await Promise.all([import('@electric-sql/pglite'), import('@electric-sql/pglite/contrib/pg_trgm'), import('@plm/db/pglite')]);
  await mkdir(dataDir, { recursive: true });
  return wrapPglite(await PGlite.create(`${dataDir}/pglite`, { extensions: { pg_trgm } }));
}

const db = await openDatabase(), done = await migrate(db, readMigrations());
if (done.length) log('Migrationen eingespielt:', done.join(', '));
if (await installCatalog(db)) log('Startkatalog eingerichtet');
const files = diskFiles(dataDir);
if (!production && !(await db.query('select 1 as ok from app_user limit 1')).length) {
  const [{ installSg200 }, { diskAssets }] = await Promise.all([import('@plm/testdata/sg200'), import('@plm/testdata/disk-assets')]);
  await installSg200(db, { assets: await diskAssets(), files });
  log('Beispielgetriebe SG-200 angelegt');
}

// 3D-Dateien wandelt der Server selbst um, solange kein eigener Dienst das übernimmt (apps/converter)
const python = findPython(), converting = env.PLM_CONVERTER !== 'extern';
if (converting && !python) log('Kein Python mit cadquery-ocp gefunden: STEP und IGES lassen sich nicht einlesen, GLB, STL und 3MF schon. Siehe README.');
const app = await createApp({ db, files, freshProof: !choose, secret, sendWebhook: sendWebhook(), ...(converting && { jobs: designJobs(createConverter({ files, python, log })) }), uploads: diskUploads(dataDir), checkOutput: !production, version: env.PLM_VERSION || '0.1.0', expectBackup: env.PLM_BACKUP === '1', parallelJobs: Number(env.PLM_JOBS ?? 2), log: (level, text, detail) => log(`${level === 'error' ? 'FEHLER ' : ''}${text}`, detail) });
const auth = choose ? devAuth(db, secret) : await accountAuth({ db, secret, log, onPerson: app.reloadAccess, ...signIn });
if (!choose && signIn.local && !(await db.query('select 1 from app_user limit 1')).length) log('Noch kein Konto. Das erste anlegen mit: node apps/server/src/admin.ts <E-Mail> <Name>');
const server = await buildServer({ app, db, files, auth, proxies: signIn.proxies, publicUrl: signIn.publicUrl, web: env.PLM_WEB_DIR ?? fileURLToPath(new URL('../../web/dist', import.meta.url)) });
log(`Bereit unter ${await server.listen({ port: Number(env.PORT ?? 3000), host: env.HOST ?? '127.0.0.1' })}`);
let stopping = false;
// Lebenszeichen und neue Störungen, einmal in der Minute
const watch = () => { app.watch(hostname(), process.memoryUsage().rss).catch(e => log('FEHLER Überwachung', e)); }, watching = setInterval(watch, 60_000);
watch();
/** Läuft jeden Tag zu dieser Stunde, nach der Uhr des Servers (TZ). Die Minute ist zufällig, damit mehrere Server nicht im selben Augenblick anfangen. */
const every = (hour: number, run: () => Promise<void>) => {
  const next = new Date();
  next.setHours(hour, Math.floor(Math.random() * 60), 0, 0);
  if (next.getTime() <= Date.now() + 60_000) next.setDate(next.getDate() + 1);
  setTimeout(async () => { await run(); if (!stopping) every(hour, run); }, next.getTime() - Date.now()).unref();
};
// Erinnert wird morgens vor der Arbeit und gleich nach dem Start. Beide Aufträge sind wiederholbar, mehrere Server dürfen sie also einstellen.
const order = async (kind: string) => { await app.enqueue(kind, {}).catch(e => log(`FEHLER ${kind}`, e)); };
every(3, () => order('system.cleanup'));
every(5, () => order('system.reminders'));
void order('system.reminders');
// Das Protokoll bekommt jede Stunde ein Siegel und eines gleich nach dem Start
const seal = () => { app.enqueue('audit.seal', {}).catch(e => log('FEHLER Siegel', e)); };
setInterval(seal, 3_600_000).unref();
seal();
// Nachts vergleicht jeder Prozess seine Indizes mit der Datenbank
every(2, async () => { try { const r = await app.checkIndexes(); log(r.ok ? `Indizes geprüft: ${r.parts} Teile in ${r.ms} ms, keine Abweichung` : `FEHLER Index wich ab und wurde berichtigt, Teile: ${r.wrong.slice(0, 20).join(', ') || 'nur Summen'}`); } catch (e) { log('FEHLER Vergleich der Indizes', e); } });

for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, async () => {
  if (stopping) return;
  stopping = true;
  log('Wird beendet');
  clearInterval(watching);
  await server.close(); await app.stop(); await db.close();
  process.exit(0);
});
