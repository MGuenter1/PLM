// Misst die Abnahmen von Arbeitspaket 4: Massenänderung über 10.000 Teile und 200 gleichzeitige Anlagen. Verändert die Datenbank, deshalb nur auf einer eigenen laufen lassen.
// PLM_DATABASE_URL=postgres://… npm run seed -- 100000 && PLM_DATABASE_URL=postgres://… node scripts/measure-parts.ts
import { createApp } from '@plm/core';
import { openPg } from '@plm/db/pg';
import { memoryFiles, memoryUploads } from '@plm/testdata/testing';

const url = process.env.PLM_DATABASE_URL;
if (!url) throw new Error('PLM_DATABASE_URL fehlt');
const db = openPg({ url }), app = await createApp({ db, files: memoryFiles(), uploads: memoryUploads(), parallelJobs: 0 });
const [user] = await db.query<{ id: number }>("select id from app_user where subject = 'dev:alle'"), [area] = await db.query<{ id: number }>("select id from area where key = 'getriebe'"), who = { userId: user!.id };
const [about] = await db.query<{ version: string; fsync: string; parts: number }>("select current_setting('server_version') as version, current_setting('fsync') as fsync, (select count(*) from part) as parts");
console.log(`PostgreSQL ${about!.version}, fsync ${about!.fsync}, ${about!.parts} Teile`);

const timed = async <T>(run: () => Promise<T>) => { const start = performance.now(), value = await run(); return { value, ms: Math.round(performance.now() - start) }; };
const pick = async (state: string) => (await db.query<{ id: number }>('select r.id from part p join part_revision r on r.id = p.latest_revision_id where p.merged_into is null and r.state = $1 order by p.id limit 10000', [state])).map(r => r.id);
async function bulk(label: string, revisionIds: number[], change: object): Promise<void> {
  const shown = await timed(() => app.call('bulkPreview', { body: { selection: { revisionIds }, onReleased: 'skip', ...change } }, who)), token = shown.value.token;
  const [last] = await db.query<{ id: number }>('select coalesce(max(id), 0) as id from event');
  const done = await timed(() => app.call('bulkExecute', { body: { token } }, who));
  const [log] = await db.query<{ parts: number; entries: number }>('select count(distinct part_id) as parts, count(*) as entries from event where id > $1', [last!.id]);
  const undone = await timed(() => app.call('bulkUndo', { body: { token } }, who));
  console.log(`${label}: ${done.value.changed} geändert, ${done.value.newRevisions} neue Revisionen, ${log!.entries} Einträge im Protokoll zu ${log!.parts} Teilen. Vorschau ${shown.ms} ms, Ausführen ${done.ms} ms, Rückgängig ${undone.ms} ms`);
}
const stamp = Date.now() % 100_000;
await bulk('Am Bauteil', await pick('released'), { set: { lieferzeit: stamp % 900 } });
await bulk('An der Revision', await pick('in_work'), { set: { masse: stamp / 1000 } });
await bulk('Neue Revisionen', await pick('released'), { set: { masse: stamp / 1000 }, onReleased: 'new_revision' });
const made = await timed(() => Promise.all(Array.from({ length: 200 }, (_, i) => app.call('partCreate', { body: { classKey: 'drehteil', areaId: area!.id, name: `Messung ${stamp} ${i}`, attrs: {} } }, who))));
console.log(`200 gleichzeitige Anlagen: ${new Set(made.value.map(m => m.part.number)).size} verschiedene Nummern in ${made.ms} ms`);
await app.stop();
await db.close();
