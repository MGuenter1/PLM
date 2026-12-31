// Kern des Abgleichs: stellt Positionen der EBOM den Einbauorten der Design-BOM gegenüber. Reine Rechnung ohne Datenbank.
import { groupBy, lastOf, parentOf, type Place } from './model.ts';

export type Deviation = 'none' | 'only_design' | 'only_ebom' | 'quantity' | 'other_part';
export interface AlignLine {
  readonly uid: string; readonly findNo: number; readonly partId: number; readonly substitutes: readonly number[]; readonly geometryExpected: boolean; readonly paths: readonly string[];
  /** Menge in Stück. null = nicht abzählbar (Meterware, nach Bedarf): dann zählt nur, ob das Teil vorkommt. */
  readonly pieces: number | null;
}
export interface AlignResult<L extends AlignLine> {
  deviation: Deviation; line?: L; places: Place[];
  /** Orte, die der Abgleich dieser Position erst jetzt zuordnet */
  unassigned: Set<string>;
  /** Bauteil auf der Seite des 3D-Modells */
  partId?: number;
}

/**
 * Reihenfolge der Zuordnung: gespeicherte Zuordnung, dann freie Menge gleicher Teile (dieselbe Untergruppe zuerst, dann die kleinste Nummer), dann Alternativteile, zuletzt über die Menge hinaus.
 * Was übrig bleibt, fehlt in der EBOM. Sitzt an allen Orten einer Position inzwischen etwas anderes, ist es ein anderes Bauteil.
 */
export function align<L extends AlignLine>(lines: readonly L[], places: readonly Place[]): AlignResult<L>[] {
  const known = new Set(places.map(p => p.path)), bound = new Map<L, Place[]>(lines.map(l => [l, []])), wrong = new Map<L, Place[]>(), fresh = new Set<string>(), free: Place[] = [];
  const assigned = new Map(lines.flatMap(l => l.paths.map(p => [p, l] as const)));
  // Umgehängt innerhalb derselben Baugruppe: der alte Pfad ist weg, dieselbe Kennung taucht woanders auf
  const gone = groupBy([...assigned].filter(([path]) => !known.has(path)), ([path]) => lastOf(path));
  const fits = (l: L, p: Place) => p.parts.includes(l.partId) || p.parts.some(x => l.substitutes.includes(x));
  for (const p of places) {
    let line = assigned.get(p.path);
    if (!line) { line = gone.get(lastOf(p.path))?.shift()?.[1]; if (line) fresh.add(p.path); }
    if (!line) free.push(p);
    // Einem Modell ohne Bauteil glaubt der Abgleich, was jemand von Hand zugeordnet hat
    else if (!p.parts.length || fits(line, p)) bound.get(line)!.push(p);
    else (wrong.get(line) ?? wrong.set(line, []).get(line)!).push(p);
  }

  const spare = (l: L) => l.pieces === null ? Infinity : l.pieces - bound.get(l)!.length;
  const exact = groupBy(lines, l => l.partId), other = new Map<number, L[]>();
  for (const l of lines) for (const s of l.substitutes) (other.get(s) ?? other.set(s, []).get(s)!).push(l);
  const inGroup = new Map<L, Set<string>>();
  const nearest = (list: L[], p: Place) => {
    if (list.length < 2) return list[0];
    const group = parentOf(p.path), near = list.filter(l => (inGroup.get(l) ?? inGroup.set(l, new Set(bound.get(l)!.map(b => parentOf(b.path)))).get(l)!).has(group));
    return (near.length ? near : list).reduce((a, b) => b.findNo < a.findNo ? b : a);
  };
  const bind = (l: L, p: Place) => { bound.get(l)!.push(p); fresh.add(p.path); inGroup.get(l)?.add(parentOf(p.path)); };
  const rest: Place[] = [];
  for (const p of free) {
    const same = p.parts.flatMap(x => exact.get(x) ?? []), alternative = same.length ? [] : p.parts.flatMap(x => other.get(x) ?? []);
    const open = same.filter(l => spare(l) > 0), alsoOpen = p.parts.flatMap(x => other.get(x) ?? []).filter(l => spare(l) > 0);
    const line = nearest(open, p) ?? nearest(alsoOpen, p) ?? nearest(same, p) ?? nearest(alternative, p);
    if (line) bind(line, p); else rest.push(p);
  }
  // Ein getauschtes Teil, für das schon eine passende Position mit freier Menge da ist
  for (const [line, list] of wrong) {
    const keep = list.filter(p => { const to = nearest(p.parts.flatMap(x => exact.get(x) ?? []).filter(l => spare(l) > 0), p); if (to) bind(to, p); return !to; });
    if (keep.length) wrong.set(line, keep); else wrong.delete(line);
  }
  // Von Hand geteilte Position: überzählige Orte gehen an die andere Position desselben Teils
  for (const list of exact.values()) if (list.length > 1) for (const to of list) for (const from of list) {
    while (to.pieces !== null && from.pieces !== null && spare(to) > 0 && spare(from) < 0) bind(to, bound.get(from)!.pop()!);
  }

  const swapped = new Map<L, { partId: number; places: Place[] }>();
  for (const [line, list] of wrong) {
    if (bound.get(line)!.length) { rest.push(...list); continue; }
    const byPart = [...groupBy(list, p => p.parts[0]!)].sort((a, b) => b[1].length - a[1].length), [partId, most] = byPart[0]!;
    swapped.set(line, { partId, places: most });
    for (const [, few] of byPart.slice(1)) rest.push(...few);
  }
  // Kommt das neue Teil noch öfter vor, gehört es zum selben Tausch
  const target = new Map([...swapped.values()].map(s => [s.partId, s])), left = rest.filter(p => { const s = target.get(p.parts[0] ?? 0); if (s) { s.places.push(p); fresh.add(p.path); } return !s; });

  const order = new Map(places.map((p, i) => [p.path, i])), sorted = (list: Place[]) => list.length > 1 ? list.sort((a, b) => order.get(a.path)! - order.get(b.path)!) : list;
  const marked = (list: Place[]) => new Set(list.filter(p => fresh.has(p.path)).map(p => p.path));
  const rows = lines.map((line): AlignResult<L> => {
    const swap = swapped.get(line), own = sorted(swap?.places ?? bound.get(line)!);
    if (swap) return { deviation: 'other_part', line, places: own, unassigned: marked(own), partId: swap.partId };
    if (!own.length) return { deviation: line.geometryExpected ? 'only_ebom' : 'none', line, places: own, unassigned: new Set() };
    return { deviation: line.pieces !== null && Math.abs(line.pieces - own.length) > 1e-9 ? 'quantity' : 'none', line, places: own, unassigned: marked(own), partId: own.some(p => p.parts.includes(line.partId)) || !own[0]!.parts.length ? line.partId : own[0]!.parts[0]! };
  });
  for (const list of groupBy(sorted(left), p => p.parts[0] ?? -p.designId).values()) rows.push({ deviation: 'only_design', places: list, unassigned: new Set(list.map(p => p.path)), ...(list[0]!.parts.length && { partId: list[0]!.parts[0]! }) });
  return rows;
}
