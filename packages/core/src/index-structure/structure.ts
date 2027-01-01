// Auflösen, Verwendung und Kreisprüfung auf den EBOM-Zeilen im Arbeitsspeicher
import type { EbomTree } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { dayNumber } from '../index-store/kinds.ts';
import { NO_DAY, NONE, type Store } from '../index-store/store.ts';
import { parseRule } from '../rules.ts';
import type { Actor, StructureIndex } from '../runtime.ts';

/** Teil → Revision je geladener Baseline */
export type Baselines = ReadonlyMap<number, ReadonlyMap<number, number>>;
const NODE_LIMIT = 250_000, DEPTH_LIMIT = 60;

/** Wählt zu einem Teil die Revision nach der Ansichtsregel. `frozen` = bei der Freigabe eingefrorene Revision der EBOM-Zeile, 0 = keine */
type Choose = (part: number, frozen: number) => number;
export function chooser(s: Store, text: string, baselines: Baselines): Choose {
  const rule = parseRule(text), latest: Choose = part => s.latest[part]!, released: Choose = part => s.released[part] !== NONE ? s.released[part]! : s.latest[part]!;
  switch (rule.kind) {
    case 'latest': return latest;
    case 'released': return released;
    case 'as_released': return (part, frozen) => frozen ? s.revisionSlots.get(frozen) : latest(part, 0);
    case 'date': {
      // Am Stichtag noch nichts gültig: dann die neueste, ihr Status zeigt es. Dasselbe Teil kommt oft vor, deshalb merken.
      const day = dayNumber(rule.day), known = new Int32Array(s.parts);
      return part => {
        if (known[part]) return known[part]! - 1;
        let hit = NONE;
        for (let r = s.firstRevision[part]!; r !== NONE; r = s.nextRevision[r]!) if (s.releasedDay[r]! !== NO_DAY && s.releasedDay[r]! <= day && (s.validDay[r] === NO_DAY || s.validDay[r]! <= day) && s.withdrawnDay[r]! > day) hit = r;
        if (hit === NONE) hit = s.latest[part]!;
        known[part] = hit + 1;
        return hit;
      };
    }
    case 'baseline': {
      const items = baselines.get(rule.id);
      if (!items) throw new Error(`Baseline ${rule.id} ist nicht geladen, vorher structure.prepare(rule) aufrufen`);
      return part => { const id = items.get(s.partId[part]!), r = id ? s.revisionSlots.get(id) : NONE; return r !== NONE ? r : released(part, 0); };
    }
  }
}
/** Revision, bei der die Struktur eines Teils unter dieser Regel beginnt */
export const rootOf = (s: Store, part: number, rule: string, baselines: Baselines): number => chooser(s, rule, baselines)(part, 0);

export function explode(s: Store, rootRevisionId: number, rule: string, actor: Actor, baselines: Baselines, depth = DEPTH_LIMIT): EbomTree {
  const out: EbomTree = { rule, rootRevisionId, truncated: false, parts: { id: [], revisionId: [], number: [], revision: [], name: [], classKey: [], state: [], hidden: [] }, nodes: { part: [], parent: [], lineId: [], findNo: [], quantity: [], unit: [] } };
  const { parts: P, nodes: N } = out, choose = chooser(s, rule, baselines), slots = new Int32Array(s.revisions), path = new Uint8Array(s.parts), seen: boolean[] = [];
  // Ein Produkt hat zehntausende verschiedene Teile: Spalten einmal holen, statt sie je Teil und Angabe nachzuschlagen
  const textOf = (key: string) => { const column = s.column(key); return (r: number) => String(column.get(r) ?? ''); }, number = textOf('$number'), code = textOf('$revision'), name = textOf('$name'), cls = textOf('$class'), state = textOf('$state'), area = s.column('$area'), open = area.dictionary.where(v => canSee(actor, Number(v)));
  const limit = Math.min(depth, DEPTH_LIMIT);
  const slotOf = (r: number): number => {
    if (slots[r]) return slots[r]! - 1;
    const slot = P.id.length; slots[r] = slot + 1;
    const visible = open[area.codes[r]!] === 1;
    P.id.push(s.partId[s.partOf[r]!]!); P.revisionId.push(s.revisionId[r]!); P.classKey.push(cls(r)); P.state.push(state(r) as EbomTree['parts']['state'][number]);
    P.number.push(visible ? number(r) : ''); P.revision.push(visible ? code(r) : ''); P.name.push(visible ? name(r) : '');
    if (!visible) P.hidden.push(slot);
    seen.push(visible);
    return slot;
  };
  const walk = (revision: number, parent: number, level: number) => {
    for (let l = s.lineStart[revision]!, end = l + s.lineCount[revision]!; l < end; l++) {
      const child = s.lineChild[l]!, r = choose(child, s.lineFrozen[l]!);
      if (r === NONE) continue;
      if (N.part.length >= NODE_LIMIT) { out.truncated = true; return; }
      const node = N.part.length, slot = slotOf(r), quantity = s.lineQuantity[l]!;
      N.part.push(slot); N.parent.push(parent); N.lineId.push(s.lineId[l]!); N.findNo.push(s.lineFind[l]!); N.quantity.push(Number.isNaN(quantity) ? null : quantity); N.unit.push(s.units[s.lineUnit[l]!]!);
      // Unter einem gesperrten Teil bleibt auch der Aufbau verborgen. Ein Kreis endet, statt endlos zu laufen.
      if (!s.lineCount[r] || !seen[slot] || path[child]) continue;
      if (level >= limit) { out.truncated = true; continue; }
      path[child] = 1; walk(r, node, level + 1); path[child] = 0;
    }
  };
  const root = s.revisionSlots.get(rootRevisionId);
  if (root !== NONE) { path[s.partOf[root]!] = 1; walk(root, -1, 1); }
  return out;
}

/** Kennzeichnet jede Revision, die in der Struktur vorkommt, ohne die Wurzel selbst. Jede wird nur einmal besucht. */
export function reach(s: Store, root: number, rule: string, actor: Actor, baselines: Baselines): Uint8Array {
  const marks = new Uint8Array(s.revisions), choose = chooser(s, rule, baselines), area = s.column('$area'), visible = area.dictionary.where(v => canSee(actor, Number(v))), open = [root];
  for (let from = open.pop(); from !== undefined; from = open.pop()) for (let l = s.lineStart[from]!, end = l + s.lineCount[from]!; l < end; l++) {
    const r = choose(s.lineChild[l]!, s.lineFrozen[l]!);
    if (r === NONE || marks[r]) continue;
    marks[r] = 1;
    if (r !== root && visible[area.codes[r]!] && s.lineCount[r]) open.push(r);
  }
  return marks;
}

/** Baugruppen, in denen ein Teil steckt, nur in Revisionen, die unter der Regel gelten. Mengen in der Grundeinheit des Teils, über alle Wege summiert. */
export function parents(s: Store, partId: number, all: boolean, rule: string, baselines: Baselines): ReturnType<StructureIndex['parents']> {
  const part = s.partSlots.get(partId);
  if (part < 0) return [];
  const choose = chooser(s, rule, baselines), factors = new Map(s.config.units.map(u => [u.code, u.factor]));
  const frozenCounts = rule === 'as_released';
  /** Revisionen direkt über einem Teil. Mit `revision` nur solche, die genau diese Revision enthalten. */
  const above = (child: number, revision: number): number[] => {
    const out = new Set<number>();
    for (let l = s.firstUse[child]!; l !== NONE; l = s.nextUse[l]!) { const r = s.lineParent[l]!; if ((frozenCounts || choose(s.partOf[r]!, 0) === r) && (revision === NONE || choose(child, s.lineFrozen[l]!) === revision)) out.add(r); }
    return [...out];
  };
  const amount = (l: number): number => { const own = s.units[s.lineUnit[l]!]!, base = s.baseUnit[s.lineChild[l]!]!, q = s.lineQuantity[l]!; return own === base ? q : q * (factors.get(own) ?? 1) / (factors.get(base) ?? 1); };
  const levels = new Map<number, number>();
  let front = above(part, NONE);
  for (let level = 1; front.length && level <= DEPTH_LIMIT; level++) {
    const next = new Set<number>();
    for (const r of front) if (!levels.has(r)) { levels.set(r, level); if (all || frozenCounts) for (const up of above(s.partOf[r]!, r)) if (!levels.has(up)) next.add(up); }
    front = [...next];
  }
  // „Wie freigegeben“ führt auch durch abgelöste Stände. Es zählen nur die, die in einer neuesten Revision noch vorkommen.
  const alive = new Map<number, boolean>(), inView = (r: number): boolean => { let yes = alive.get(r); if (yes === undefined) { alive.set(r, false); yes = s.latest[s.partOf[r]!] === r || above(s.partOf[r]!, r).some(inView); alive.set(r, yes); } return yes; };
  // NaN = unterwegs fehlt eine Menge, dann ist auch die Summe unbekannt
  const totals = new Map<number, number>();
  const count = (r: number): number => {
    const known = totals.get(r);
    if (known !== undefined) return known;
    totals.set(r, 0);
    let sum = 0;
    for (let l = s.lineStart[r]!, end = l + s.lineCount[r]!; l < end; l++) {
      const child = s.lineChild[l]!;
      if (child === part) { sum += amount(l); continue; }
      if (!all) continue;
      const below = choose(child, s.lineFrozen[l]!);
      if (levels.has(below)) sum += amount(l) * count(below);
    }
    totals.set(r, sum);
    return sum;
  };
  return [...levels].filter(([r, level]) => !frozenCounts || ((all || level === 1) && inView(r))).map(([r, level]) => {
    const quantity = count(r);
    return { parentRevisionId: s.revisionId[r]!, quantity: Number.isNaN(quantity) ? null : Math.round(quantity * 1e9) / 1e9, level, top: !above(s.partOf[r]!, r).some(up => !frozenCounts || inView(up)) };
  });
}

/** Steckt `partId` irgendwo unter `ancestorPartId`? Neueste und freigegebene Revision zählen beide: ein Kreis darf in keiner Ansicht entstehen. */
export function contains(s: Store, ancestorPartId: number, partId: number): boolean {
  if (ancestorPartId === partId) return true;
  const target = s.partSlots.get(partId), start = s.partSlots.get(ancestorPartId);
  if (target < 0 || start < 0) return false;
  const seen = new Uint8Array(s.parts), open = [start];
  seen[start] = 1;
  for (let part = open.pop(); part !== undefined; part = open.pop()) for (const r of [s.latest[part]!, s.released[part]!]) {
    if (r === NONE) continue;
    for (let l = s.lineStart[r]!, end = l + s.lineCount[r]!; l < end; l++) { const child = s.lineChild[l]!; if (child === target) return true; if (!seen[child]) { seen[child] = 1; open.push(child); } }
  }
  return false;
}
