// Szene für den Viewer: Aufbau, Lagen und Formen einer Design-BOM in flachen Listen. AP7 liest sie bei großen Baugruppen aus einem Zwischenspeicher.
import type { Scene } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import { parseRule, validOn, type RuleRevision } from '../rules.ts';
import type { Ctx } from '../runtime.ts';

interface Design { id: number; name: string; areaId: number; latest: number; partId: number | null; partAreaId: number | null; partLatest: number | null; partReleased: number | null }
interface Rev { id: number; designId: number; geometryId: number | null; color: string | null; revisionId: number | null; partId: number | null }
interface Position { parent: number; uid: string; name: string; design: number; fixed: number | null; transform: number[]; reference: boolean }
interface Lod { level: 0 | 1 | 2; sha256: string; at: number; triangles: number; bytes: number; deviation: number }
const ROOT = '00000000-0000-0000-0000-000000000000', IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0], NODE_LIMIT = 250_000, DEPTH_LIMIT = 60;

/** Verkettung zweier Lagen, je 12 Zahlen zeilenweise */
export function compose(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) out.push(a[r]! * b[c]! + a[r + 1]! * b[4 + c]! + a[r + 2]! * b[8 + c]! + (c === 3 ? a[r + 3]! : 0));
  return out;
}

export async function readScene({ db, actor }: Ctx, rootId: number, ruleText?: string): Promise<Scene> {
  const rule = parseRule(ruleText), designs = new Map<number, Design>(), revs = new Map<number, Rev>(), byDesign = new Map<number, Rev[]>(), positions = new Map<number, Position[]>(), revisions = new Map<number, RuleRevision[]>(), baseline = new Map<number, number>();

  // Ein Vorschlag aus einem Import zeigt genau die Stände, die er mitbringt, sonst die neuesten
  const [root] = await db.query<{ design: number; pending: boolean }>('select design_id as design, pending from design_revision where id = $1', [rootId]), proposal = root?.pending ?? false;

  const loadDesigns = async (wanted: number[]) => {
    const ids = [...new Set(wanted)].filter(id => !designs.has(id));
    if (!ids.length) return;
    const list = await db.query<Design>(
      `select d.id, d.name, d.area_id as "areaId", d.latest_revision_id as latest, p.id as "partId", p.area_id as "partAreaId", p.latest_revision_id as "partLatest", p.released_revision_id as "partReleased"
       from design d left join part_design pd on pd.design_id = d.id and pd.role = 'primary' left join part p on p.id = pd.part_id where d.id = any($1::bigint[])`, [ids]);
    for (const d of list) designs.set(d.id, d);
    const states = await db.query<Rev>(
      `select dr.id, dr.design_id as "designId", dr.geometry_id as "geometryId", dr.attrs->>'color' as color, r.id as "revisionId", r.part_id as "partId"
       from design_revision dr left join revision_design rd on rd.design_revision_id = dr.id left join part_design pd on pd.design_id = dr.design_id and pd.role = 'primary'
       left join part_revision r on r.id = rd.revision_id and r.part_id = pd.part_id where dr.design_id = any($1::bigint[]) and (not dr.pending or $2) order by dr.id, r.seq`, [ids, proposal]);
    for (const r of states) if (!revs.has(r.id) || r.revisionId !== null) { revs.set(r.id, r); (byDesign.get(r.designId) ?? byDesign.set(r.designId, []).get(r.designId)!).push(r); }
    const parts = list.flatMap(d => d.partId ?? []);
    if (rule.kind === 'date') for (const r of await db.query<RuleRevision & { partId: number }>('select id, part_id as "partId", seq, released_at as "releasedAt", valid_from as "validFrom", withdrawn_at as "withdrawnAt" from part_revision where part_id = any($1::bigint[]) order by part_id, seq', [parts])) (revisions.get(r.partId) ?? revisions.set(r.partId, []).get(r.partId)!).push(r);
    if (rule.kind === 'baseline') for (const b of await db.query<{ part: number; revision: number }>('select part_id as part, revision_id as revision from baseline_item where baseline_id = $1 and part_id = any($2::bigint[])', [rule.id, parts])) baseline.set(b.part, b.revision);
  };
  /** Der Modellstand folgt der Revision des Bauteils. Reine Gliederung hat keine und nimmt den neuesten. */
  const choose = (d: Design, fixed: number | null): Rev => {
    if (proposal) return revs.get(fixed ?? d.latest)!;
    if (rule.kind === 'latest') return revs.get(d.latest)!;
    if (rule.kind === 'as_released' || d.partId === null) return revs.get(fixed ?? d.latest)!;
    const released = d.partReleased ?? d.partLatest, revision = rule.kind === 'released' ? released : rule.kind === 'date' ? validOn(revisions.get(d.partId) ?? [], rule.day)?.id ?? d.partLatest : baseline.get(d.partId) ?? released;
    return byDesign.get(d.id)!.findLast(r => r.revisionId === revision) ?? revs.get(d.latest)!;
  };
  const visible = (d: Design) => canSee(actor, d.areaId) && (d.partAreaId === null || canSee(actor, d.partAreaId));

  if (root) await loadDesigns([root.design]);
  if (!root || !visible(designs.get(root.design)!)) throw new ProblemError('not_found');

  // Ebene für Ebene laden: je Ebene eine Abfrage, auch bei Tausenden Positionen
  for (let open = [rootId], level = 0; open.length && level < DEPTH_LIMIT; level++) {
    const found = await db.query<Position>('select parent_revision_id as parent, position_uid as uid, name, child_design_id as design, child_revision_id as fixed, transform, is_reference as reference from design_position where parent_revision_id = any($1::bigint[]) order by parent_revision_id, sort, id', [open]);
    for (const id of open) positions.set(id, []);
    for (const p of found) positions.get(p.parent)!.push(p);
    await loadDesigns(found.map(p => p.design));
    const next = new Set<number>();
    for (const p of found) { const d = designs.get(p.design)!; if (visible(d)) next.add(choose(d, p.fixed).id); }
    open = [...next].filter(id => !positions.has(id));
  }

  const nodes: Scene['nodes'] = { parent: [], uid: [], name: [], designId: [], partId: [], revisionId: [], shape: [], transform: [], color: [], reference: [] }, world: number[][] = [], shapeOf = new Map<number, number>();
  const add = (parent: number, uid: string, name: string, transform: number[], reference: boolean, r: Rev, path: Set<number>) => {
    const i = nodes.parent.length, d = designs.get(r.designId)!, seen = visible(d);
    if (i >= NODE_LIMIT) throw new ProblemError('too_large', { text: { de: `Die Baugruppe hat mehr als ${NODE_LIMIT.toLocaleString('de')} Teile. Bitte eine Unterbaugruppe öffnen.`, en: `The assembly has more than ${NODE_LIMIT.toLocaleString('en')} parts. Please open a subassembly.` } });
    if (seen && r.geometryId !== null && !shapeOf.has(r.geometryId)) shapeOf.set(r.geometryId, shapeOf.size);
    nodes.parent.push(parent); nodes.uid.push(uid); nodes.name.push(seen ? name : ''); nodes.designId.push(d.id); nodes.partId.push(seen ? d.partId : null); nodes.revisionId.push(seen ? r.revisionId ?? d.partLatest : null);
    nodes.shape.push(seen && r.geometryId !== null ? shapeOf.get(r.geometryId)! : -1); nodes.transform.push(...transform); nodes.color.push(seen ? r.color : null);
    if (reference) nodes.reference.push(i);
    world.push(parent < 0 ? transform : compose(world[parent]!, transform));
    // Eine Baugruppe, die sich selbst enthält, endet hier, statt endlos zu laufen
    if (!seen || path.has(d.id)) return;
    path.add(d.id);
    for (const p of positions.get(r.id) ?? []) add(i, p.uid, p.name, p.transform, reference || p.reference, choose(designs.get(p.design)!, p.fixed), path);
    path.delete(d.id);
  };
  const top = revs.get(rootId)!;
  add(-1, ROOT, designs.get(top.designId)!.name, IDENTITY, false, top, new Set());

  const rows = shapeOf.size ? await db.query<{ id: number; bbox: number[]; exact: boolean; lods: Lod[] }>('select id, bbox, exact, lods from geometry where id = any($1::bigint[])', [[...shapeOf.keys()]]) : [];
  const shapes: Scene['shapes'] = new Array(rows.length), packs = new Map<string, Scene['packs'][number]>();
  for (const g of rows) {
    const index = shapeOf.get(g.id)!, level = (n: number) => g.lods.find(l => l.level === n) ?? g.lods.at(-1);
    shapes[index] = { geometryId: g.id, bbox: g.bbox, triangles: [0, 1, 2].map(n => level(n)?.triangles ?? 0), deviation: [0, 1, 2].map(n => level(n)?.deviation ?? 0), exact: g.exact };
    for (const l of g.lods) {
      const pack = packs.get(l.sha256) ?? packs.set(l.sha256, { sha256: l.sha256, level: l.level, bytes: l.bytes, shapes: [] }).get(l.sha256)!;
      while (pack.shapes.length <= l.at) pack.shapes.push(-1);
      pack.shapes[l.at] = index;
    }
  }

  // Referenzgeometrie zählt nur mit, wenn es sonst nichts zu sehen gibt
  const reference = new Set(nodes.reference), measure = (all: boolean) => {
    const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    nodes.shape.forEach((s, i) => {
      if (s < 0 || !all && reference.has(i)) return;
      const b = shapes[s]!.bbox, m = world[i]!;
      for (let a = 0; a < 3; a++) {
        let from = m[a * 4 + 3]!, to = from;
        for (let k = 0; k < 3; k++) { const u = m[a * 4 + k]! * b[k]!, v = m[a * 4 + k]! * b[k + 3]!; from += Math.min(u, v); to += Math.max(u, v); }
        lo[a] = Math.min(lo[a]!, from); hi[a] = Math.max(hi[a]!, to);
      }
    });
    return lo[0]! <= hi[0]! ? [...lo, ...hi] : null;
  };
  return { designRevisionId: rootId, unit: 'mm', bbox: measure(false) ?? measure(true) ?? [0, 0, 0, 0, 0, 0], shapes, packs: [...packs.values()].sort((a, b) => b.level - a.level || a.sha256.localeCompare(b.sha256)), nodes };
}
