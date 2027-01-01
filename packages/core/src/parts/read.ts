import type { Static } from '@sinclair/typebox';
import type { Attrs, Output, Part, Revision, RevisionHead } from '@plm/contracts';
import { allowedIn, canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import { parseRule, validOn } from '../rules.ts';
import type { Ctx, Db } from '../runtime.ts';
import { findMissing } from './checks.ts';

type Head = Static<typeof RevisionHead>;
interface PartRow { id: number; number: string; class_key: string; base_unit: string; area_id: number; usage_state: Part['usage']; replaced_by: number | null; predecessor_id: number | null; merged_into: number | null; attrs: Attrs; version: number; latest_revision_id: number; released_revision_id: number | null; subscribed: boolean }
interface RevisionRow { id: number; code: string; seq: number; state: Head['state']; name: string; reason: string | null; change_id: number | null; valid_from: string | null; released_at: string | null; released_by: number | null; withdrawn_at: string | null; created_at: string; created_by: number; names: Record<string, string>; attrs: Attrs; updated_at: string; version: number }

const toHead = (r: RevisionRow): Head => ({
  id: r.id, code: r.code, seq: r.seq, state: r.state, name: r.name, createdAt: r.created_at, createdBy: r.created_by,
  ...(r.reason !== null && { reason: r.reason }), ...(r.change_id !== null && { changeId: r.change_id }), ...(r.valid_from !== null && { validFrom: r.valid_from }), ...(r.released_at !== null && { releasedAt: r.released_at }), ...(r.released_by !== null && { releasedBy: r.released_by }),
});

async function pickRevision(db: Db, part: PartRow, revisions: RevisionRow[], ruleText?: string): Promise<RevisionRow | undefined> {
  const rule = parseRule(ruleText), byId = (id: number | null) => revisions.find(r => r.id === id);
  const latest = byId(part.latest_revision_id) ?? revisions.at(-1);
  switch (rule.kind) {
    case 'latest': case 'as_released': return latest;
    case 'released': return byId(part.released_revision_id) ?? latest;
    case 'date': { const hit = validOn(revisions.map(r => ({ id: r.id, seq: r.seq, releasedAt: r.released_at, validFrom: r.valid_from, withdrawnAt: r.withdrawn_at })), rule.day); return hit && byId(hit.id); }
    case 'baseline': { const [item] = await db.query<{ revision_id: number }>('select revision_id from baseline_item where baseline_id = $1 and part_id = $2', [rule.id, part.id]); return byId(item?.revision_id ?? null) ?? byId(part.released_revision_id) ?? latest; }
  }
}

/** Datenblatt eines Bauteils mit einer Revision. Liest immer aus der Datenbank und sieht deshalb auch Änderungen der laufenden Transaktion. */
export async function readPartDetail(ctx: Ctx, partId: number, choice: { revision?: number | undefined; rule?: string | undefined } = {}): Promise<Output<'partGet'>> {
  const { db, actor, config } = ctx;
  const [p] = await db.query<PartRow>('select id, number, class_key, base_unit, area_id, usage_state, replaced_by, predecessor_id, merged_into, attrs, version, latest_revision_id, released_revision_id, exists (select 1 from subscription where part_id = $1 and user_id = $2) as subscribed from part where id = $1', [partId, actor.id]);
  // Gesperrt und nicht vorhanden klingen gleich, sonst verrät die Antwort, dass es das Teil gibt
  if (!p || !canSee(actor, p.area_id)) throw new ProblemError('not_found');
  const revisions = await db.query<RevisionRow>('select id, code, seq, state, name, reason, change_id, valid_from, released_at, released_by, withdrawn_at, created_at, created_by, names, attrs, updated_at, version from part_revision where part_id = $1 order by seq', [partId]);
  const r = choice.revision ? revisions.find(x => x.id === choice.revision) : await pickRevision(db, p, revisions, choice.rule);
  if (!r) throw new ProblemError('not_found', { text: { de: 'Für diese Auswahl gibt es keine gültige Revision.', en: 'There is no valid revision for this selection.' } });
  const designs = await db.query<Revision['designs'][number] & { thumbnail: string | null }>(
    `select d.id as "designId", dr.id as "designRevisionId", dr.code || '.' || dr.iteration as label, d.kind, coalesce(pd.role, 'primary') as role, coalesce(dr.thumbnail_sha256, g.thumbnail_sha256) as thumbnail
     from revision_design rd join design_revision dr on dr.id = rd.design_revision_id join design d on d.id = dr.design_id
     left join part_design pd on pd.design_id = d.id and pd.part_id = $2 left join geometry g on g.id = dr.geometry_id
     where rd.revision_id = $1 order by array_position(array['primary','alternative','simplified'], coalesce(pd.role, 'primary')), d.id`, [r.id, p.id]);
  const attachments = await db.query<Omit<Revision['attachments'][number], 'inherited'> & { inherited: string | null }>(`select a.id, a.kind, a.title, f.sha256, f.name, b.size,
      (select o.code from attachment x join part_revision o on o.id = x.revision_id where x.file_id = a.file_id and o.part_id = $2 and o.seq < $3 order by o.seq limit 1) as inherited
    from attachment a join file f on f.id = a.file_id join blob b using (sha256) where a.revision_id = $1 order by a.sort, a.id`, [r.id, p.id, r.seq]);
  const missing = await findMissing(ctx, [{ revisionId: r.id, partId: p.id, classKey: p.class_key, state: r.state, attrs: { ...p.attrs, ...r.attrs } }]), thumbnail = designs.find(d => d.thumbnail)?.thumbnail;
  return {
    part: {
      id: p.id, number: p.number, classKey: p.class_key, baseUnit: p.base_unit, areaId: p.area_id, usage: p.usage_state, attrs: p.attrs, version: p.version, latestRevisionId: p.latest_revision_id, revisions: revisions.map(toHead), may: allowedIn(actor, config, p.area_id), subscribed: p.subscribed,
      ...(p.replaced_by !== null && { replacedBy: p.replaced_by }), ...(p.predecessor_id !== null && { predecessorId: p.predecessor_id }), ...(p.merged_into !== null && { mergedInto: p.merged_into }), ...(p.released_revision_id !== null && { releasedRevisionId: p.released_revision_id }),
    },
    revision: {
      ...toHead(r), partId: p.id, names: r.names, attrs: r.attrs, updatedAt: r.updated_at, version: r.version,
      missing: missing.get(r.id) ?? [],
      designs: designs.map(({ thumbnail: _, ...d }) => d), attachments: attachments.map(({ inherited, ...a }) => inherited === null ? a : { ...a, inherited }), ...(thumbnail && { thumbnail }),
    },
  };
}
