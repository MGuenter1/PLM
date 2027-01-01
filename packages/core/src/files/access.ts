// Darf diese Person eine Datei lesen? Die Prüfsumme allein öffnet nichts: die Datei muss selbst hochgeladen sein oder an etwas hängen, das die Person sieht.
import { areasOf } from '../access/actor.ts';
import type { Ctx } from '../runtime.ts';

/** `hidden`: Stellen eines Anzeigepakets mit Formen, die nur an gesperrten Modellen hängen */
export interface FileAccess { hidden: number[] }
// Ein Modell ist gesperrt, wenn es selbst oder sein Bauteil in einem gesperrten Bereich liegt
const SEEN = (revisions: string) => `exists (select 1 from design_revision dr join design d on d.id = dr.design_id where ${revisions} and ($2::bigint[] is null or d.area_id = any($2::bigint[])
  and not exists (select 1 from part_design pd join part p on p.id = pd.part_id where pd.design_id = d.id and pd.role = 'primary' and p.area_id <> all($2::bigint[]))))`;

export async function fileAccess({ db, actor }: Pick<Ctx, 'db' | 'actor'>, sha256: string): Promise<FileAccess | null> {
  if (!/^[0-9a-f]{64}$/.test(sha256) || !actor.can('read')) return null;
  const areas = areasOf(actor), shapes = await db.query<{ at: number; seen: boolean }>(
    `select (l->>'at')::int as at, ${SEEN('dr.geometry_id = g.id')} as seen from geometry g cross join lateral jsonb_array_elements(g.lods) l where g.lods @> $3::jsonb and l->>'sha256' = $1`, [sha256, areas, JSON.stringify([{ sha256 }])]);
  if (shapes.length) return shapes.some(s => s.seen) ? { hidden: shapes.filter(s => !s.seen).map(s => s.at) } : null;
  const [row] = await db.query<{ ok: boolean }>(
    `select exists (select 1 from file where sha256 = $1 and uploaded_by = $3)
       or exists (select 1 from file f join attachment a on a.file_id = f.id join part_revision r on r.id = a.revision_id join part p on p.id = r.part_id where f.sha256 = $1 and ($2::bigint[] is null or p.area_id = any($2::bigint[])))
       or ${SEEN('dr.file_id in (select id from file where sha256 = $1)')} or ${SEEN('dr.thumbnail_sha256 = $1')} or ${SEEN('dr.geometry_id in (select id from geometry where thumbnail_sha256 = $1)')} as ok`, [sha256, areas, actor.id]);
  return row!.ok ? { hidden: [] } : null;
}
