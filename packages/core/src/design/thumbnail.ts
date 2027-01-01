// Vorschaubilder für Baugruppen. Einzelteile bekommen ihres schon beim Einlesen.
import { enqueue } from '../jobs/runner.ts';
import { ProblemError } from '../problem.ts';
import type { Actor, Db, FileStore, JobHandler } from '../runtime.ts';
import type { Converter } from './converted.ts';
import { readScene } from './scene.ts';

export const THUMBNAIL_JOB = 'design.thumbnail';
async function readAll(files: FileStore, sha256: string): Promise<Uint8Array> {
  const reader = (await files.get(sha256)).getReader(), parts: Uint8Array[] = [];
  for (let r = await reader.read(); !r.done; r = await reader.read()) if (r.value) parts.push(r.value);
  const all = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) { all.set(p, at); at += p.byteLength; }
  return all;
}
/** Zeichnet Vorschaubilder für Baugruppen. Gesperrte Bereiche fehlen darin, denn das Bild sieht jeder, der die Baugruppe sieht. */
export const thumbnailJob = (converter: Pick<Converter, 'picture'>): JobHandler => async (job, payload) => {
  const { revisions } = payload as { revisions: number[] };
  let drawn = 0;
  for (const [i, id] of revisions.entries()) {
    const [r] = await job.db.query<{ area: number }>("select d.area_id as area from design_revision dr join design d on d.id = dr.design_id where dr.id = $1 and d.kind = 'assembly'", [id]);
    if (!r) continue;
    const areas = await job.db.query<{ id: number }>('with recursive shut(id) as (select id from area where restricted union select a.id from area a join shut s on a.parent_id = s.id) select id from area where id not in (select id from shut) or id = $1', [r.area]);
    const actor: Actor = { id: 0, can: () => false, roles: new Set(), visibleAreas: new Set(areas.map(a => a.id)) }, scene = await readScene({ db: job.db, actor }, id).catch((error: unknown) => { if (error instanceof ProblemError) return null; throw error; });
    const png = scene && await converter.picture(scene, sha => readAll(job.files, sha));
    if (png) {
      const blob = await job.files.put(png);
      await job.db.query("insert into blob (sha256, size, media_type) values ($1, $2, 'image/png') on conflict do nothing", [blob.sha256, blob.size]);
      const [done] = await job.db.query<{ design: number }>('update design_revision set thumbnail_sha256 = $2 where id = $1 returning design_id as design', [id, blob.sha256]);
      // Meldet die Bauteile, damit Listen und offene Seiten das Bild nachladen
      if (done) await job.db.query("select pg_notify('plm_part', 'design:' || part_id) from part_design where design_id = $1", [done.design]);
      drawn++;
    }
    await job.progress((i + 1) / revisions.length, 'picture');
  }
  return { drawn };
};
/** Nach dem Sperren eines Bereichs: Bilder von Baugruppen könnten zeigen, was jetzt gesperrt ist. Sie verschwinden sofort und werden neu gezeichnet. */
export async function redrawAssemblies(db: Db, createdBy: number, above?: readonly number[]): Promise<void> {
  const gone = await db.query<{ id: number }>(
    `update design_revision dr set thumbnail_sha256 = null from design d where d.id = dr.design_id and d.kind = 'assembly' and dr.thumbnail_sha256 is not null ${above ? `and d.id in (
       with recursive up(id) as (select pd.design_id from part_design pd where pd.part_id = any($1::bigint[]) union select r.design_id from design_position p join design_revision r on r.id = p.parent_revision_id join up on up.id = p.child_design_id) select id from up)` : ''} returning dr.id`, above ? [above] : []);
  for (let i = 0; i < gone.length; i += 500) await askThumbnails(db, gone.slice(i, i + 500).map(r => r.id), createdBy);
}
/** Stellt neue Vorschaubilder in Auftrag. Kurz hintereinander geänderte Baugruppen werden nur einmal gezeichnet. */
export async function askThumbnails(db: Db, revisions: number[], createdBy: number, soon = true): Promise<void> {
  const waiting = new Set((await db.query<{ id: number }>("select jsonb_array_elements_text(payload->'revisions')::bigint as id from job where kind = $1 and state = 'waiting'", [THUMBNAIL_JOB])).map(r => r.id)), open = revisions.filter(r => !waiting.has(r));
  if (open.length) await enqueue(db, THUMBNAIL_JOB, { revisions: open }, { createdBy, ...(!soon && { runAfter: new Date(Date.now() + 5000) }) });
}
