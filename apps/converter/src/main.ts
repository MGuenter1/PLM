// Eigener Dienst für 3D-Dateien: holt Aufträge aus derselben Datenbank wie der Server und braucht denselben Dateiordner.
// Mehrere Dienste dürfen nebeneinander laufen, auch auf anderen Rechnern. Einstellungen stehen in der README.
import { hostname } from 'node:os';
import { beat, createRunner, designJobs, leave } from '@plm/core';
import { openPg } from '@plm/db/pg';
import { diskFiles, diskUploads } from '@plm/server/stores';
import { createConverter, findPython } from './converter.ts';

const env = process.env, log = (text: string, detail?: unknown) => console.log(new Date().toISOString(), text, detail ?? '');
if (!env.PLM_DATABASE_URL) throw new Error('PLM_DATABASE_URL fehlt. Ohne eigene Datenbank wandelt der Server selbst um.');
const python = findPython(), dataDir = env.PLM_DATA_DIR ?? '.data';
if (!python) throw new Error('Kein Python mit cadquery-ocp gefunden. Pfad in PLM_PYTHON angeben.');

const db = await openPg({ url: env.PLM_DATABASE_URL, max: 4, onError: e => log('Datenbank', e) }), files = diskFiles(dataDir);
const runner = createRunner({ db, files, uploads: diskUploads(dataDir), jobs: designJobs(createConverter({ files, python, log })), parallel: Number(env.PLM_JOBS ?? 1), onError: (error, job) => log(`FEHLER Auftrag ${job.kind} ${job.id}`, error) });
const unlisten = await db.listen('plm_job', runner.wake);
runner.wake();
const id = crypto.randomUUID(), startedAt = new Date().toISOString();
const alive = () => { beat(db, { id, kind: 'converter', name: hostname(), version: env.PLM_VERSION || '0.1.0', startedAt, memoryBytes: process.memoryUsage().rss }).catch(e => log('FEHLER Lebenszeichen', e)); }, beating = setInterval(alive, 60_000);
alive();
log('Umwandler bereit');

let stopping = false;
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.on(signal, async () => {
  if (stopping) return;
  stopping = true;
  log('Wird beendet, laufende Aufträge werden noch fertig');
  clearInterval(beating);
  await unlisten(); await runner.stop(); await leave(db, id).catch(() => {}); await db.close();
  process.exit(0);
});
