// Was einer Revision bis zur Freigabe fehlt. Datenblatt, „Zur Prüfung geben“ und „Freigeben“ fragen alle hier.
import type { Static } from '@sinclair/typebox';
import type { Attrs, MissingItem } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { openDeviations } from '../bom/service.ts';
import { goalOf, missingFor } from '../config/attributes.ts';
import type { Ctx } from '../runtime.ts';

export type Missing = Static<typeof MissingItem>;
export interface Checked { revisionId: number; partId: number; classKey: string; state: 'in_work' | 'in_review' | 'released' | 'superseded' | 'withdrawn'; attrs: Attrs }
type Check = Missing['check'];

/** Offene Punkte je Revision. Teile in `together` gelten als freigegeben, weil sie es im selben Schritt werden. */
export async function findMissing(ctx: Ctx, revisions: readonly Checked[], { checks, together = new Set() }: { checks?: readonly Check[]; together?: ReadonlySet<number> } = {}): Promise<Map<number, Missing[]>> {
  const out = new Map<number, Missing[]>(), open = revisions.filter(r => goalOf(r.state)), wants = (c: Check) => !checks || checks.includes(c);
  for (const r of open) out.set(r.revisionId, wants('required_attributes') ? missingFor(ctx.config, { classKey: r.classKey, attrs: r.attrs }, goalOf(r.state)!) : []);
  if (!open.length) return out;
  const ids = open.map(r => r.revisionId), add = (id: number, item: Missing) => out.get(id)!.push(item);
  if (wants('children_released')) {
    const children = await ctx.db.query<{ revision: number; part: number; number: string; name: string; area: number; latest: number }>(
      `select l.revision_id as revision, c.id as part, c.number, r.name, c.area_id as area, r.id as latest from (select revision_id, child_part_id, min(find_no) as first from ebom_line where revision_id = any($1::bigint[]) group by 1, 2) l
       join part o on o.id = l.child_part_id join part c on c.id = coalesce(o.merged_into, o.id) join part_revision r on r.id = c.latest_revision_id where c.released_revision_id is null order by l.revision_id, l.first`, [ids]);
    for (const c of children) if (!together.has(c.part)) add(c.revision, canSee(ctx.actor, c.area)
      ? { check: 'children_released', partId: c.part, revisionId: c.latest, message: { de: `${c.number} ${c.name} ist noch nicht freigegeben.`, en: `${c.number} ${c.name} is not released yet.` } }
      : { check: 'children_released', message: { de: 'Ein Unterteil aus einem gesperrten Bereich ist noch nicht freigegeben.', en: 'A child part from a restricted area is not released yet.' } });
  }
  // Ein Punkt je Revision: die einzelnen Abweichungen zeigt und begründet der Abgleich
  if (wants('alignment_clean')) for (const [id, n] of await openDeviations(ctx.db, ids)) add(id, { check: 'alignment_clean', message: n === 1
    ? { de: 'Eine Abweichung zwischen Design-BOM und EBOM ist offen.', en: 'One deviation between design BOM and EBOM is open.' }
    : { de: `${n} Abweichungen zwischen Design-BOM und EBOM sind offen.`, en: `${n} deviations between design BOM and EBOM are open.` } });
  return out;
}
