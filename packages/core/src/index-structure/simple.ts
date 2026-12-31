// Einfache Fassung des Strukturindex: richtig, aber mit Objekten statt Zahlenfeldern. AP5 ersetzt sie.
import type { EbomTree } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { parseRule, validOn, type RuleRevision } from '../rules.ts';
import type { Db, StructureIndex } from '../runtime.ts';

interface Rev extends RuleRevision { partId: number; code: string; state: EbomTree['parts']['state'][number]; name: string }
interface Part { id: number; number: string; classKey: string; areaId: number; latest: number; released: number | null; revisions: Rev[] }
interface Line { id: number; revisionId: number; findNo: number; child: number; frozen: number | null; quantity: number | null; unit: string }
const NODE_LIMIT = 250_000, DEPTH_LIMIT = 60;

export function createSimpleStructureIndex(db: Db): StructureIndex {
  let parts = new Map<number, Part>(), revs = new Map<number, Rev>(), lines = new Map<number, Line[]>(), users = new Map<number, Set<number>>(), baselines = new Map<number, Map<number, number>>();

  const load = async (ids: number[] | null) => {
    const where = (column: string) => ids ? `${column} = any($1::bigint[])` : '$1::text is null';
    const p = await db.query<Omit<Part, 'revisions'>>(`select id, number, class_key as "classKey", area_id as "areaId", latest_revision_id as latest, released_revision_id as released from part where ${where('id')}`, [ids]);
    const r = await db.query<Rev>(`select id, part_id as "partId", code, seq, state, name, released_at as "releasedAt", valid_from as "validFrom", withdrawn_at as "withdrawnAt" from part_revision where ${where('part_id')} order by part_id, seq`, [ids]);
    const l = await db.query<Line>(`select l.id, l.revision_id as "revisionId", l.find_no as "findNo", l.child_part_id as child, l.child_revision_id as frozen, l.quantity, l.unit from ebom_line l join part_revision r on r.id = l.revision_id where ${where('r.part_id')} order by l.revision_id, l.find_no`, [ids]);
    const b = await db.query<{ b: number; p: number; r: number }>('select baseline_id as b, part_id as p, revision_id as r from baseline_item where not (baseline_id = any($1::bigint[]))', [ids ? [...baselines.keys()] : []]);
    return { p, r, l, b };
  };
  type Loaded = Awaited<ReturnType<typeof load>>;
  const fill = ({ p, r, l, b }: Loaded) => {
    for (const x of p) parts.set(x.id, { ...x, revisions: [] });
    for (const x of r) { revs.set(x.id, x); parts.get(x.partId)?.revisions.push(x); }
    for (const x of l) { (lines.get(x.revisionId) ?? lines.set(x.revisionId, []).get(x.revisionId)!).push(x); (users.get(x.child) ?? users.set(x.child, new Set()).get(x.child)!).add(x.revisionId); }
    for (const x of b) (baselines.get(x.b) ?? baselines.set(x.b, new Map()).get(x.b)!).set(x.p, x.r);
  };

  const chooser = (text: string): ((line: Line) => Rev | undefined) => {
    const rule = parseRule(text), latest = (p: Part) => revs.get(p.latest), released = (p: Part) => revs.get(p.released ?? p.latest);
    const items = rule.kind === 'baseline' ? baselines.get(rule.id) : undefined;
    return line => {
      const p = parts.get(line.child);
      if (!p) return undefined;
      switch (rule.kind) {
        case 'latest': return latest(p);
        case 'released': return released(p);
        case 'as_released': return line.frozen ? revs.get(line.frozen) : latest(p);
        case 'date': return validOn(p.revisions, rule.day) ?? latest(p);   // am Stichtag noch nichts gültig: der Status zeigt es
        case 'baseline': return revs.get(items?.get(p.id) ?? 0) ?? released(p);
      }
    };
  };

  const index: StructureIndex = {
    version: 0,
    ready: Promise.resolve(),
    explode(root, rule, actor, depth = DEPTH_LIMIT) {
      const out: EbomTree = { rule, rootRevisionId: root, truncated: false, parts: { id: [], revisionId: [], number: [], revision: [], name: [], classKey: [], state: [], hidden: [] }, nodes: { part: [], parent: [], lineId: [], findNo: [], quantity: [], unit: [] } };
      const choose = chooser(rule), slots = new Map<number, number>(), { parts: P, nodes: N } = out;
      const slotOf = (r: Rev): number => {
        const known = slots.get(r.id);
        if (known !== undefined) return known;
        const p = parts.get(r.partId)!, slot = P.id.length, seen = canSee(actor, p.areaId);
        slots.set(r.id, slot);
        P.id.push(p.id); P.revisionId.push(r.id); P.classKey.push(p.classKey); P.state.push(r.state); P.number.push(seen ? p.number : ''); P.revision.push(seen ? r.code : ''); P.name.push(seen ? r.name : '');
        if (!seen) P.hidden.push(slot);
        return slot;
      };
      const walk = (revisionId: number, parent: number, level: number, path: Set<number>) => {
        for (const line of lines.get(revisionId) ?? []) {
          const r = choose(line);
          if (!r) continue;
          if (N.part.length >= NODE_LIMIT) { out.truncated = true; return; }
          const node = N.part.length, slot = slotOf(r);
          N.part.push(slot); N.parent.push(parent); N.lineId.push(line.id); N.findNo.push(line.findNo); N.quantity.push(line.quantity); N.unit.push(line.unit);
          // Unter einem gesperrten Teil bleibt auch der Aufbau verborgen. Ein Kreis endet, statt endlos zu laufen.
          if (level < depth && !P.hidden.includes(slot) && !path.has(r.partId)) { path.add(r.partId); walk(r.id, node, level + 1, path); path.delete(r.partId); }
          else if (level >= depth && lines.get(r.id)?.length) out.truncated = true;
        }
      };
      const own = revs.get(root);
      if (own) walk(root, -1, 1, new Set([own.partId]));
      return out;
    },
    parents(partId, all) {
      const current = (revisionId: number) => { const r = revs.get(revisionId); return r && parts.get(r.partId)?.latest === revisionId ? r : undefined; };
      const above = (id: number) => [...users.get(id) ?? []].map(current).filter(r => r !== undefined);
      const found = new Map<number, { quantity: number | null; level: number }>();
      // Menge je Oberbaugruppe über alle Wege summiert; fehlt unterwegs eine Menge, ist auch die Summe unbekannt
      const total = new Map<number, number | null>();
      const count = (revisionId: number): number | null => {
        if (total.has(revisionId)) return total.get(revisionId)!;
        total.set(revisionId, 0);
        let sum: number | null = 0;
        for (const line of lines.get(revisionId) ?? []) {
          const direct = line.child === partId, below = direct ? 1 : count(parts.get(line.child)?.latest ?? 0);
          if (below === 0) continue;
          sum = sum === null || below === null || line.quantity === null ? null : sum + line.quantity * below;
        }
        total.set(revisionId, sum);
        return sum;
      };
      let front = above(partId), level = 1;
      while (front.length && level <= DEPTH_LIMIT) {
        const next: Rev[] = [];
        for (const r of front) {
          if (found.has(r.id)) continue;
          found.set(r.id, { level, quantity: all ? count(r.id) : (lines.get(r.id) ?? []).filter(l => l.child === partId).reduce<number | null>((s, l) => s === null || l.quantity === null ? null : s + l.quantity, 0) });
          if (all) next.push(...above(r.partId));
        }
        front = next; level++;
      }
      return [...found].map(([parentRevisionId, x]) => ({ parentRevisionId, ...x, top: above(revs.get(parentRevisionId)!.partId).length === 0 }));
    },
    contains(ancestor, partId) {
      if (ancestor === partId) return true;
      const seen = new Set<number>(), open = [ancestor];
      for (let id = open.pop(); id !== undefined; id = open.pop()) {
        if (seen.has(id)) continue;
        seen.add(id);
        const p = parts.get(id);
        // Neueste und freigegebene Revision zählen beide: ein Kreis darf in keiner Ansicht entstehen
        for (const r of new Set([p?.latest, p?.released])) for (const line of lines.get(r ?? 0) ?? []) { if (line.child === partId) return true; open.push(line.child); }
      }
      return false;
    },
    async refresh(ids) {
      if (!ids.length) return;
      const loaded = await load(ids);
      for (const id of ids) {
        for (const r of parts.get(id)?.revisions ?? []) { for (const line of lines.get(r.id) ?? []) users.get(line.child)?.delete(r.id); lines.delete(r.id); revs.delete(r.id); }
        parts.delete(id);
      }
      fill(loaded); index.version++;
    },
    rebuild() {
      index.ready = load(null).then(loaded => { parts = new Map(); revs = new Map(); lines = new Map(); users = new Map(); baselines = new Map(); fill(loaded); index.version++; });
      return index.ready;
    },
  };
  return index;
}
