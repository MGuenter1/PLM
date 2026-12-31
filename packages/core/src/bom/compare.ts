// Vergleich zweier Strukturen: EBOM gegen EBOM, Design gegen Design und Design gegen EBOM, ein- oder mehrstufig
import type { Attrs, CompareItem, CompareRow, Input, Output, PartRow } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import { parseRule } from '../rules.ts';
import type { Ctx } from '../runtime.ts';
import { align, type AlignLine } from './align.ts';
import { groupBy, modelStates, ModelReader, type Design } from './model.ts';
import { loadParts, loadSheets, push, revisionChooser, rowsOf, sees, type PartInfo } from './sheet.ts';

type SideInput = Input<'bomCompare'>['body']['left'];
interface Item {
  partId: number | null; /** Revision des Teils nach der Ansichtsregel */ revisionId: number | null; design?: Design; lineUid?: string; findNo?: number; quantity: number | null; unit: string; asRequired: boolean; attrs: Attrs; substitutes: number[]; paths: string[];
  /** Revision oder Modellstand, in dem es eine Ebene tiefer weitergeht. null = verborgen */
  child: number | null;
  /** Lage je Einbauort, nur beim Vergleich zweier Modelle */
  at?: Map<string, string>;
}
interface Assembly { id: number; revisionId: number | null; design?: Design; items: Item[] }
interface Entry { in: Assembly; item: Item }
interface Difference { change: CompareRow['change']; left?: Entry; right?: Entry; fields: string[] }

class Comparison {
  private readonly ctx: Ctx; private readonly factor: Map<string, number>; private readonly piece: string;
  constructor(ctx: Ctx) { this.ctx = ctx; this.factor = new Map(ctx.config.units.map(u => [u.code, u.factor])); this.piece = ctx.config.units.find(u => u.dimension === 'count' && u.factor === 1)?.code ?? 'Stk'; }

  /** Stücklisten mit den Revisionen, die nach der Regel gelten. `chosen` nennt auch die Alternativteile. */
  async ebom(ids: readonly number[], rule: string): Promise<Map<number, Assembly>> {
    const { db, actor } = this.ctx, sheets = await loadSheets(db, ids), parts = await loadParts(db, [...sheets.values()].flatMap(s => s.lines.flatMap(l => [l.partId, ...l.substitutes]))), choose = await revisionChooser(db, rule, parts);
    return new Map([...sheets.values()].map(s => [s.id, { id: s.id, revisionId: s.id, items: s.lines.map((l): Item => { const revisionId = choose(l.partId, l.frozen); return { partId: l.partId, revisionId, lineUid: l.uid, findNo: l.findNo, quantity: l.quantity, unit: l.unit, asRequired: l.asRequired, attrs: l.attrs, substitutes: l.substitutes.map(x => choose(x)), paths: [...l.paths], child: sees(actor, parts.get(l.partId)) ? revisionId : null }; }) }]));
  }

  /** Bauteil, Revision und Modellstand zu Modellen, die nach der Regel gelten */
  private async chooseModels(designs: Iterable<Design>, rule: string) {
    const { db, actor } = this.ctx, list = [...designs], kind = parseRule(rule).kind, parts = await loadParts(db, list.flatMap(d => d.parts.slice(0, 1))), choose = await revisionChooser(db, rule, parts);
    const states = kind === 'latest' || kind === 'as_released' ? null : await modelStates(db, [...parts.keys()].map(p => choose(p)));
    return (d: Design, fixed: number | null | undefined): Pick<Item, 'partId' | 'revisionId' | 'child'> => {
      const part: PartInfo | undefined = parts.get(d.parts[0] ?? 0), revisionId = part ? choose(part.id) : null, visible = canSee(actor, d.areaId) && (!part || canSee(actor, part.areaId));
      return { partId: part?.id ?? null, revisionId, child: !visible ? null : (revisionId !== null && states?.get(revisionId)?.id) || (kind !== 'latest' && fixed) || d.latest };
    };
  }
  /** Zu welcher Bauteilrevision und welchem Modell ein Modellstand gehört */
  private async heads(ids: readonly number[]) {
    const rows = await this.ctx.db.query<{ id: number; design: number; name: string; kind: Design['kind']; areaId: number; latest: number; revisionId: number | null; partArea: number | null }>(
      `select dr.id, d.id as design, d.name, d.kind, d.area_id as "areaId", d.latest_revision_id as latest, max(r.id) as "revisionId", max(p.area_id) as "partArea" from design_revision dr join design d on d.id = dr.design_id
       left join part_design pd on pd.design_id = d.id and pd.role = 'primary' left join part p on p.id = pd.part_id left join revision_design rd on rd.design_revision_id = dr.id left join part_revision r on r.id = rd.revision_id and r.part_id = p.id
       where dr.id = any($1::bigint[]) group by dr.id, d.id`, [ids]);
    return new Map(rows.map(({ design, partArea, revisionId, id, ...d }) => [id, { revisionId, visible: canSee(this.ctx.actor, d.areaId) && (partArea === null || canSee(this.ctx.actor, partArea)), design: { ...d, id: design, parts: [] } satisfies Design }]));
  }
  /** Modelle mit ihren unmittelbaren Positionen, gleiche Modelle zusammengefasst, ohne Referenzgeometrie. Gliederungen sind hier eigene Ebenen. */
  async design(ids: readonly number[], rule: string): Promise<Map<number, Assembly>> {
    const { db } = this.ctx, heads = await this.heads(ids);
    const rows = await db.query<{ parent: number; uid: string; design: number; fixed: number | null; at: string }>(`select parent_revision_id as parent, position_uid::text as uid, child_design_id as design, child_revision_id as fixed, array_to_string(transform, ' ') as at from design_position where parent_revision_id = any($1::bigint[]) and not is_reference order by parent_revision_id, sort, id`, [ids]);
    const designs = new Map((await db.query<Omit<Design, 'parts'> & { part: number | null }>(`select d.id, d.name, d.kind, d.area_id as "areaId", d.latest_revision_id as latest, (select min(part_id) from part_design where design_id = d.id and role = 'primary') as part from design d where d.id = any($1::bigint[])`, [[...new Set(rows.map(r => r.design))]])).map(({ part, ...d }) => [d.id, { ...d, parts: part === null ? [] : [part] }]));
    const choose = await this.chooseModels(designs.values(), rule), out = new Map<number, Assembly>([...heads].map(([id, h]) => [id, { id, revisionId: h.revisionId, design: h.design, items: [] }]));
    for (const [parent, list] of groupBy(rows, r => r.parent)) for (const [design, same] of groupBy(list, r => r.design)) {
      const d = designs.get(design)!;
      out.get(parent)!.items.push({ ...choose(d, same[0]!.fixed), design: d, quantity: same.length, unit: this.piece, asRequired: false, attrs: {}, substitutes: [], paths: same.map(p => p.uid), at: new Map(same.map(p => [p.uid, p.at])) });
    }
    return out;
  }

  private base(i: Item): number | null { return i.quantity === null || i.asRequired ? null : i.quantity * (this.factor.get(i.unit) ?? 1); }
  private fields(l: Item, r: Item): string[] {
    const out: string[] = [], a = this.base(l), b = this.base(r), same = l.design && r.design ? l.design.id === r.design.id : l.partId === r.partId;
    if (!same) out.push('part'); else if (l.at ? l.child !== r.child : l.revisionId !== r.revisionId) out.push('revision');
    if ((a === null) !== (b === null) || (a !== null && b !== null && Math.abs(a - b) > 1e-9 * Math.max(1, a, b))) out.push('quantity');
    if (l.unit !== r.unit) out.push('unit');
    if (l.findNo !== r.findNo) out.push('findNo');
    if (l.substitutes.length !== r.substitutes.length || l.substitutes.some((s, i) => s !== r.substitutes[i])) out.push('substitutes');
    if (l.at && r.at && [...l.at].some(([uid, at]) => r.at!.has(uid) ? r.at!.get(uid) !== at : l.at!.size === r.at!.size)) out.push('placement');
    for (const key of new Set([...Object.keys(l.attrs), ...Object.keys(r.attrs)])) if (JSON.stringify(l.attrs[key]) !== JSON.stringify(r.attrs[key])) out.push(key);
    return out;
  }
  /** Zusammengehörige Zeilen zweier Baugruppen: zuerst dieselbe Kennung, dann dasselbe Teil, bei Modellen zuletzt gemeinsame Einbauorte */
  private match(left: Assembly, right: Assembly): [Item | undefined, Item | undefined][] {
    const open = new Set(right.items), pairs = new Map<Item, Item>();
    const step = (find: (l: Item) => Item | undefined) => { for (const l of left.items) if (!pairs.has(l)) { const r = find(l); if (r) { pairs.set(l, r); open.delete(r); } } };
    if (left.design) {
      const byDesign = new Map(right.items.map(r => [r.design!.id, r]));
      step(l => byDesign.get(l.design!.id)); step(l => [...open].find(r => l.paths.some(p => r.at!.has(p))));
    } else {
      const byUid = new Map(right.items.map(r => [r.lineUid!, r]));
      step(l => byUid.get(l.lineUid!));
      const byPart = groupBy(open, r => r.partId);
      step(l => byPart.get(l.partId)?.shift());
    }
    return [...left.items.map(l => [l, pairs.get(l)] as [Item, Item | undefined]), ...[...open].map(r => [undefined, r] as [undefined, Item])];
  }

  async run(left: SideInput, right: SideInput, multiLevel: boolean): Promise<Difference[]> {
    const mixed = left.kind !== right.kind, out: Difference[] = [], seen = new Set<string>(), load = (side: SideInput, ids: number[]) => side.kind === 'ebom' ? this.ebom(ids, side.rule) : this.design(ids, side.rule);
    await this.demandVisible(left); await this.demandVisible(right);
    for (let open: [number, number][] = [[left.revisionId, right.revisionId]]; open.length;) {
      const next: [number, number][] = [], follow = (l: Item | undefined, r: Item | undefined) => {
        if (!multiLevel || l?.child == null || r?.child == null || (!mixed && l.child === r.child && left.rule === right.rule)) return;
        const key = `${l.child}|${r.child}`;
        if (!seen.has(key)) { seen.add(key); next.push([l.child, r.child]); }
      };
      if (mixed) await this.mixedLevel(open, left.kind === 'design', left, right, out, follow);
      else {
        const [ls, rs] = await Promise.all([load(left, [...new Set(open.map(p => p[0]))]), load(right, [...new Set(open.map(p => p[1]))])]);
        for (const [a, b] of open) {
          const la = ls.get(a)!, rb = rs.get(b)!;
          for (const [l, r] of this.match(la, rb)) {
            const fields = l && r ? this.fields(l, r) : [];
            out.push({ change: !l ? 'added' : !r ? 'removed' : !fields.length ? 'same' : fields.length === 1 && fields[0] === 'placement' ? 'moved' : 'changed', ...(l && { left: { in: la, item: l } }), ...(r && { right: { in: rb, item: r } }), fields });
            if (!fields.includes('part')) follow(l, r);
          }
        }
      }
      open = next;
    }
    return this.findMoves(out);
  }

  /** Design gegen EBOM: dieselbe Zuordnung wie im Abgleich, damit beide Ansichten dasselbe sagen */
  private async mixedLevel(open: [number, number][], designLeft: boolean, left: SideInput, right: SideInput, out: Difference[], follow: (l: Item | undefined, r: Item | undefined) => void): Promise<void> {
    const models = [...new Set(open.map(p => p[designLeft ? 0 : 1]))], sheets = [...new Set(open.map(p => p[designLeft ? 1 : 0]))], [designRule, ebomRule] = designLeft ? [left.rule, right.rule] : [right.rule, left.rule];
    const reader = new ModelReader(this.ctx.db), heads = await this.heads(models), found = await reader.read(new Map(models.map(id => [id, { id, locked: designRule !== 'latest' }]))), ebom = await this.ebom(sheets, ebomRule), choose = await this.chooseModels(reader.designs.values(), designRule);
    const count = new Set(this.ctx.config.units.filter(u => u.dimension === 'count').map(u => u.code));
    const parts = new Map([...(await loadSheets(this.ctx.db, sheets)).values()].map(s => [s.id, new Map(s.lines.map(l => [l.uid, l]))]));
    for (const pair of open) {
      const model = pair[designLeft ? 0 : 1], sheet = pair[designLeft ? 1 : 0], head = heads.get(model)!, design: Assembly = { id: model, revisionId: head.revisionId, design: head.design, items: [] }, list = ebom.get(sheet)!, lines = parts.get(sheet)!;
      const rows = align(list.items.map((item): AlignLine & { item: Item } => ({ item, uid: item.lineUid!, findNo: item.findNo!, partId: item.partId!, substitutes: lines.get(item.lineUid!)!.substitutes, geometryExpected: lines.get(item.lineUid!)!.geometryExpected, paths: item.paths, pieces: count.has(item.unit) ? this.base(item) : null })), found.get(model)!.places);
      for (const r of rows) {
        const first = r.places[0], d = first && reader.designs.get(first.designId)!;
        const place: Item | undefined = first && { ...choose(d!, first.fixed), design: d!, quantity: r.places.length, unit: this.piece, asRequired: false, attrs: {}, substitutes: [], paths: r.places.map(p => p.path) }, line = r.line?.item;
        const [l, e] = designLeft ? [place, line] : [line, place], [inLeft, inRight] = designLeft ? [design, list] : [list, design];
        const change = r.deviation === 'none' ? 'same' : l && e ? 'changed' : l ? 'removed' : 'added';
        out.push({ change, ...(l && { left: { in: inLeft, item: l } }), ...(e && { right: { in: inRight, item: e } }), fields: r.deviation === 'other_part' ? ['part', ...(line!.quantity !== null && r.line!.pieces !== null && r.line!.pieces !== r.places.length ? ['quantity'] : [])] : r.deviation === 'quantity' ? ['quantity'] : [] });
        if (r.deviation !== 'other_part') follow(l, e);
      }
    }
  }

  /** Was in einer Baugruppe fehlt und in einer anderen dazukam, ist verschoben: an derselben Kennung oder als einziges Teil seiner Art */
  private findMoves(rows: Difference[]): Difference[] {
    const gone = rows.filter(r => r.change === 'removed'), came = rows.filter(r => r.change === 'added'), done = new Map<Difference, Difference | null>();
    const join = (key: (e: Entry) => string | undefined, single: boolean) => {
      const index = (list: Difference[], side: 'left' | 'right') => { const out = new Map<string, Difference[]>(); for (const r of list) if (!done.has(r)) { const k = key(r[side]!); if (k !== undefined) push(out, k, r); } return out; };
      const targets = index(came, 'right');
      for (const [k, from] of index(gone, 'left')) { const to = targets.get(k); if (to && (!single || (from.length === 1 && to.length === 1))) { const l = from[0]!.left!, r = to[0]!.right!; done.set(from[0]!, { change: 'moved', left: l, right: r, fields: l.item.at || l.item.lineUid === undefined || r.item.lineUid === undefined ? this.fields({ ...l.item, findNo: 0 }, { ...r.item, findNo: 0 }).filter(f => f === 'quantity') : this.fields(l.item, r.item) }); done.set(to[0]!, null); } }
    };
    if (gone.length && came.length) { join(e => e.item.lineUid ?? (e.item.at?.size === 1 ? e.item.paths[0] : undefined), false); join(e => e.item.partId !== null ? `t${e.item.partId}` : e.item.design ? `m${e.item.design.id}` : undefined, true); }
    return rows.flatMap(r => { const to = done.get(r); return to === undefined ? [r] : to === null ? [] : [to]; });
  }

  private async demandVisible({ kind, revisionId }: SideInput): Promise<void> {
    if (kind === 'design') { if (!(await this.heads([revisionId])).get(revisionId)?.visible) throw new ProblemError('not_found'); return; }
    const [row] = await this.ctx.db.query<{ area: number }>('select p.area_id as area from part_revision r join part p on p.id = r.part_id where r.id = $1', [revisionId]);
    if (!row || !canSee(this.ctx.actor, row.area)) throw new ProblemError('not_found');
  }

  async present(list: readonly Difference[]): Promise<CompareRow[]> {
    const entries = list.flatMap(d => [d.left, d.right].filter(e => e !== undefined)), rows = await rowsOf(this.ctx, entries.flatMap(e => [e.in.revisionId, e.item.revisionId, ...e.item.substitutes].filter(id => id !== null)));
    const nameOf = (row: PartRow | undefined, design: Design | undefined) => row ? row.name : design && canSee(this.ctx.actor, design.areaId) ? design.name : '';
    const item = ({ in: assembly, item: i }: Entry): CompareItem => {
      const inPart = rows.get(assembly.revisionId ?? 0), part = rows.get(i.revisionId ?? 0);
      return {
        inRevisionId: assembly.id, inName: nameOf(inPart, assembly.design), ...(inPart && { inPart }), ...(part && { part }), name: nameOf(part, i.design), ...(i.lineUid !== undefined && { lineUid: i.lineUid }), ...(i.findNo !== undefined && { findNo: i.findNo }),
        quantity: i.quantity, unit: i.unit, asRequired: i.asRequired, attrs: i.attrs, substitutes: i.substitutes.map(s => rows.get(s)!), positionPaths: i.paths.map(p => p.split('/')),
      };
    };
    return list.map(d => ({ change: d.change, ...(d.left && { left: item(d.left) }), ...(d.right && { right: item(d.right) }), fields: d.fields }));
  }
}

export async function compareBoms(ctx: Ctx, { left, right, multiLevel }: Input<'bomCompare'>['body']): Promise<Output<'bomCompare'>> {
  const comparison = new Comparison(ctx), all = await comparison.run(left, right, multiLevel);
  return { rows: await comparison.present(multiLevel ? all.filter(d => d.change !== 'same') : all), same: all.filter(d => d.change === 'same').length };
}
/** Zwei Stücklisten einstufig, zum Beispiel zwei Revisionen eines Bauteils. Freigegebene Stände zeigen die Unterteile, die damals galten. */
export async function compareEbom(ctx: Ctx, leftRevisionId: number, rightRevisionId: number): Promise<CompareRow[]> {
  return (await compareBoms(ctx, { left: { kind: 'ebom', revisionId: leftRevisionId, rule: 'as_released' }, right: { kind: 'ebom', revisionId: rightRevisionId, rule: 'as_released' }, multiLevel: false })).rows;
}
