// Stücklisten für andere Pakete: kopieren, einfrieren, ändern. Alle Funktionen laufen in der Transaktion des Aufrufers.
import type { EbomOp } from '@plm/contracts';
import { ProblemError } from '../problem.ts';
import type { Ctx, Db } from '../runtime.ts';
import { storeMatches } from './alignment.ts';
import { editSheets, type EditOptions, type EditOutcome } from './edit.ts';

/**
 * Kopiert Stücklisten in neue, noch leere Revisionen. Positionen behalten ihre Kennung, damit sich beide Stände vergleichen lassen.
 * `alignment` nimmt Zuordnung und Begründungen mit: richtig bei einer neuen Revision desselben Bauteils, falsch bei einem anderen Bauteil.
 */
export async function copyEbom(db: Db, pairs: readonly { from: number; to: number }[], { userId, alignment }: { userId: number; alignment: boolean }): Promise<void> {
  if (!pairs.length) return;
  const list = [JSON.stringify(pairs)], p = 'jsonb_to_recordset($1::jsonb) as p("from" bigint, "to" bigint)';
  await db.query(
    `insert into ebom_line (revision_id, line_uid, find_no, child_part_id, quantity, as_required, unit, origin, geometry_expected, attrs, variant_condition, effective_from, effective_to)
     select p."to", l.line_uid, l.find_no, l.child_part_id, l.quantity, l.as_required, l.unit, l.origin, l.geometry_expected, l.attrs, l.variant_condition, l.effective_from, l.effective_to
     from ${p} join ebom_line l on l.revision_id = p."from" order by p."to", l.find_no`, list);
  await db.query(`insert into ebom_substitute (line_id, part_id, rank) select n.id, s.part_id, s.rank from ${p} join ebom_line l on l.revision_id = p."from" join ebom_substitute s on s.line_id = l.id join ebom_line n on n.revision_id = p."to" and n.line_uid = l.line_uid`, list);
  if (!alignment) return;
  await db.query(`insert into alignment (revision_id, position_path, line_uid, created_by) select p."to", a.position_path, a.line_uid, $2 from ${p} join alignment a on a.revision_id = p."from"`, [...list, userId]);
  await db.query(`insert into alignment_exception (revision_id, line_uid, position_path, deviation, basis, reason, decided_by, decided_at) select p."to", e.line_uid, e.position_path, e.deviation, e.basis, e.reason, e.decided_by, e.decided_at from ${p} join alignment_exception e on e.revision_id = p."from"`, list);
}

export interface OpenChild { revisionId: number; partId: number; /** neueste Revision des Unterteils */ childRevisionId: number }
/** Unterteile ohne gültige freigegebene Revision, je Baugruppe jedes einmal. Was gemeinsam freigegeben wird, zählt schon als freigegeben. */
export async function openChildren(db: Db, revisionIds: readonly number[]): Promise<OpenChild[]> {
  return db.query<OpenChild>(
    `select distinct l.revision_id as "revisionId", p.id as "partId", p.latest_revision_id as "childRevisionId" from ebom_line l join part p on p.id = l.child_part_id
     where l.revision_id = any($1::bigint[]) and p.released_revision_id is null and not exists (select 1 from part_revision o where o.part_id = p.id and o.id = any($1::bigint[])) order by 1, 2`, [revisionIds]);
}

/**
 * Hält bei der Freigabe fest, welche Revision jedes Unterteils gilt. Muss vor dem Statuswechsel laufen, danach ist die Stückliste gesperrt.
 * Mit `userId` werden auch die gefundenen Einbauorte zugeordnet, damit der Abgleich der nächsten Revision getauschte Teile erkennt.
 */
export async function freezeEbom(db: Db, revisionIds: readonly number[], userId?: number): Promise<void> {
  if ((await openChildren(db, revisionIds)).length) throw new ProblemError('checks_failed', { text: { de: 'Einige Unterteile haben noch keine freigegebene Revision.', en: 'Some child parts do not have a released revision yet.' } });
  if (userId !== undefined) await storeMatches(db, revisionIds, userId);
  await db.query(
    `update ebom_line l set child_revision_id = coalesce((select o.id from part_revision o where o.part_id = p.id and o.id = any($1::bigint[])), p.released_revision_id)
     from part p where p.id = l.child_part_id and l.revision_id = any($1::bigint[])`, [revisionIds]);
}

/**
 * Ändert eine Stückliste mit denselben Prüfungen wie die Oberfläche: Recht im Bereich der Baugruppe, Status, Kreise, gesperrte und zusammengeführte Teile.
 * `version` weglassen, wenn der Aufrufer den Stand in derselben Transaktion gelesen hat.
 */
export const editEbom = (ctx: Ctx, revisionId: number, ops: readonly EbomOp[], { version, ...options }: Omit<EditOptions, 'path'> & { version?: number } = {}): Promise<EditOutcome> => editSheets(ctx, [{ revisionId, version, ops }], options);
export { alignmentService, openDeviations } from './alignment.ts';
export { compareEbom } from './compare.ts';
