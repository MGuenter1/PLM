// Läuft im Hintergrund, damit die Oberfläche immer flüssig bleibt: PostgreSQL als WebAssembly, Fachlogik, Indizes, Aufträge.
import { PGlite } from '@electric-sql/pglite';
import initdbUrl from '@electric-sql/pglite/initdb.wasm?url';
import pgliteUrl from '@electric-sql/pglite/pglite.wasm?url';
import { createApp, designJobs } from '@plm/core';
import { migrate, type Migration } from '@plm/db';
import { installCatalog } from '@plm/db/catalog';
import { wrapPglite } from '@plm/db/pglite';
import { generateParts } from '@plm/testdata/generator';
import type { AssetIndex } from '@plm/testdata/assets';
import assetList from '@plm/testdata/assets.json';
import { installSg200 } from '@plm/testdata/sg200';
import { browserConverter } from './convert.ts';
import { serve, type Person, type Port } from './rpc.ts';
import { browserFiles, memoryUploads } from './stores.ts';

const FILES = 'plm-dateien', DATABASE = 'plm-vorschau', PARTS = 2000;
const migrations: Migration[] = Object.entries(import.meta.glob<string>('../../../packages/db/migrations/*.sql', { query: '?raw', import: 'default', eager: true })).map(([path, sql]) => ({ id: path.split('/').at(-1)!.slice(0, -4), sql }));
/** 3D-Dateien des Getriebes liegen neben der Seite und werden erst geholt, wenn jemand sie ansieht. Die STEP-Datei bleibt draußen, sie wäre das Größte an der Vorschau. */
const urls = Object.fromEntries(Object.entries(import.meta.glob<string>('../../../packages/testdata/assets/{*.png,*.glb,merkmale.json}', { query: '?url', import: 'default', eager: true })).map(([path, url]) => [path.split('/').at(-1)!, url]));
const index: AssetIndex = { ...assetList as unknown as AssetIndex, files: (assetList as unknown as AssetIndex).files.filter(f => urls[f.file]) };
const say = (step: string) => postMessage({ step });
const bytes = (text: string) => Uint8Array.from(atob(text), c => c.charCodeAt(0));

/** Nur ein Fenster darf die gespeicherte Datenbank benutzen, zwei würden sie beschädigen. Das zweite arbeitet im Arbeitsspeicher. */
async function mayKeep(): Promise<boolean> {
  try {
    await new Promise((done, fail) => { const r = indexedDB.open('plm-probe', 1); r.onsuccess = () => { r.result.close(); done(null); }; r.onerror = () => fail(r.error); });
    if (!navigator.locks) return false;
    return await new Promise<boolean>(done => { navigator.locks.request('plm-vorschau', { ifAvailable: true }, lock => { done(lock !== null); return lock ? new Promise(() => {}) : undefined; }).catch(() => done(false)); });
  } catch { return false; }
}

async function openDatabase(dataDir: string | undefined): Promise<PGlite> {
  const [{ data }, { trgm }, pgliteWasmModule, initdbWasmModule] = await Promise.all([import('virtual:pglite-data'), import('virtual:pg-trgm'), WebAssembly.compileStreaming(fetch(pgliteUrl)), WebAssembly.compileStreaming(fetch(initdbUrl))]);
  const fsBundle = await new Response(new Blob([bytes(data)]).stream().pipeThrough(new DecompressionStream('gzip'))).blob();
  const bundlePath = new URL(URL.createObjectURL(new Blob([bytes(trgm)], { type: 'application/gzip' })));
  return PGlite.create({ ...(dataDir && { dataDir }), extensions: { pg_trgm: { name: 'pg_trgm', setup: async () => ({ bundlePath }) } }, pgliteWasmModule, initdbWasmModule, fsBundle });
}

/**
 * Sichert in den Browserspeicher, sobald die Datenbank kurz nichts zu tun hat, spätestens nach einer Sekunde. Währenddessen warten Abfragen.
 * PGlite selbst wartet entweder nach jeder Abfrage oder sichert, während die nächste schon Dateien löscht, und bricht dann ab.
 */
function saveInPauses(lite: PGlite): void {
  let timer: ReturnType<typeof setTimeout> | undefined, since = 0;
  const save = async () => { since = 0; try { await lite.runExclusive(async () => { await lite.fs?.syncToFs(false); }); } catch (error) { console.error('Sichern im Browser ist fehlgeschlagen', error); } };
  lite.syncToFs = async () => {
    since ||= performance.now();
    if (performance.now() - since > 1000) return;
    clearTimeout(timer);
    timer = setTimeout(save, 100);
  };
}

interface Start { port: MessagePort; person: number | null; /** alles Gespeicherte verwerfen */ fresh: boolean; /** andere Menge an Beispielteilen, nur zum Messen und ohne Speichern */ parts?: number }
async function start({ port, person, fresh, parts }: Start): Promise<void> {
  const kept = !parts && await mayKeep();
  if (kept && fresh) for (const name of [FILES, `/pglite/${DATABASE}`]) await new Promise((done, fail) => { const r = indexedDB.deleteDatabase(name); r.onsuccess = () => done(null); r.onerror = r.onblocked = () => fail(new Error('Die alten Beispieldaten ließen sich nicht löschen')); });
  const lite = await openDatabase(kept ? `idb://${DATABASE}` : undefined), db = await wrapPglite(lite);
  if (kept) saveInPauses(lite);
  await migrate(db, migrations);
  if (await installCatalog(db)) say('Beispieldaten werden angelegt');
  const files = await browserFiles(kept ? FILES : null, Object.fromEntries(index.files.map(f => [f.sha256, new URL(urls[f.file]!, import.meta.url).href]))), uploads = memoryUploads();
  // Beides in einem Schritt: ein Abbruch mittendrin hinterlässt keinen halben Bestand
  if (!(await db.query('select 1 as ok from part limit 1')).length) await db.tx(async tx => { await installSg200(tx, { assets: { index, read: async file => new Uint8Array(await (await fetch(urls[file]!)).arrayBuffer()) } }); await generateParts(tx, { parts: parts ?? PARTS }); });
  const app = await createApp({ db, files, jobs: designJobs(browserConverter(files)), uploads, checkOutput: true, log: (level, text, detail) => { if (level === 'error') console.error(text, detail); } });
  const users = await db.query<Person>(`select u.id, u.display_name as name, array_agg(distinct a.role_key) as roles from app_user u join role_assignment a on a.user_id = u.id where u.active group by u.id order by u.id`);
  const userId = users.find(u => u.id === person)?.id ?? users[0]!.id;
  serve({ app, port: port as Port, userId, users, kept, files: files.urls, onFile: files.onNew });
  postMessage({ ready: true });
  await app.enqueue('system.reminders', {});
  await app.enqueue('audit.seal', {});
}

addEventListener('message', ({ data }: MessageEvent<Start>) => { start(data).catch(error => { console.error(error); postMessage({ failed: error instanceof Error ? error.message : String(error) }); }); }, { once: true });
