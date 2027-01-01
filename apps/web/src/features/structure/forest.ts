// Rechnen mit großen Strukturen: sichtbare Zeilen, Pfade, Verbindung zwischen EBOM und 3D-Modell.
// Reine Rechnung ohne React, damit sie sich mit 50.000 Zeilen prüfen und messen lässt. Knoten stehen immer als Baum hintereinander: erst die Baugruppe, direkt danach alles darunter.
import type { AlignmentRow, EbomTree, Scene } from '@plm/contracts';

/** `base` ist die Oberzeile der ersten Ebene: -1 in der EBOM, 0 in der Szene, denn dort steht das Produkt selbst als Knoten */
export interface Forest { parent: ArrayLike<number>; base: number; key(node: number): string | number }
export const ebomForest = (tree: EbomTree): Forest => ({ parent: tree.nodes.parent, base: -1, key: n => tree.nodes.lineId[n]! });
export const sceneForest = (scene: Scene): Forest => ({ parent: scene.nodes.parent, base: 0, key: n => scene.nodes.uid[n]! });

/** Welche Zeilen offen sind: `all` gilt für alle, die nicht in `except` stehen. So bleibt „Alles aufklappen“ auch bei 50.000 Zeilen klein. */
export interface Open { all: boolean; except: ReadonlySet<string> }
export const CLOSED: Open = { all: false, except: new Set() };
export const isOpen = (open: Open, path: string): boolean => open.all !== open.except.has(path);
export function toggled(open: Open, paths: readonly string[], to?: boolean): Open {
  const except = new Set(open.except);
  for (const p of paths) { const now = open.all !== except.has(p), want = to ?? !now; if (want === now) continue; if (!except.delete(p)) except.add(p); }
  return { all: open.all, except };
}

/** Kennungen von der obersten Ebene bis zum Knoten. Übersteht ein Neuladen, die Nummer des Knotens nicht. */
export function pathOf({ parent, base, key }: Forest, node: number): string {
  const out: (string | number)[] = [];
  for (let n = node; n > base; n = parent[n]!) out.push(key(n));
  return out.reverse().join('.');
}
/** Alle Baugruppen über einem Knoten, als Pfade */
export function pathsAbove(forest: Forest, node: number): string[] {
  const parts = pathOf(forest, node).split('.');
  return parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('.'));
}
export function findPath({ parent, base, key }: Forest, path: string): number {
  if (!path) return -1;
  const wanted = path.split('.');
  for (let n = base + 1, at = base, depth = 0; n < parent.length; n++) if (parent[n] === at && String(key(n)) === wanted[depth]) { if (++depth === wanted.length) return n; at = n; }
  return -1;
}

export interface Rows { node: Int32Array; level: Uint16Array; /** 0 = keine Unterzeilen, 1 = zu, 2 = offen */ fold: Uint8Array; count: number; /** Zeile zu einem Knoten, -1 = gerade nicht zu sehen */ rowOf(node: number): number }
/** Zeilen, deren Oberzeilen alle offen sind. Mit `keep` nur diese Knoten, dann steht alles darüber offen, solange es niemand zuklappt. */
export function visibleRows(forest: Forest, open: Open, keep?: Uint8Array): Rows {
  const { parent, base, key } = forest, n = parent.length, node = new Int32Array(Math.max(0, n - base - 1)), level = new Uint16Array(node.length), fold = new Uint8Array(node.length);
  let count = 0;
  // Offene Oberzeilen des Zweigs, in dem wir gerade sind
  const stack: number[] = [base], names: string[] = [''];
  for (let i = base + 1; i < n; i++) {
    const up = parent[i]!;
    while (stack.length > 1 && stack.at(-1) !== up) { stack.pop(); names.pop(); }
    if (stack.at(-1) !== up || (keep && !keep[i])) continue;
    const more = parent[i + 1] === i;
    node[count] = i; level[count] = stack.length;
    if (more) {
      const before = names.at(-1)!, name = before ? `${before}.${key(i)}` : String(key(i)), on = isOpen(open, name);
      fold[count] = on ? 2 : 1;
      if (on) { stack.push(i); names.push(name); }
    }
    count++;
  }
  return { node, level, fold, count, rowOf(x) { let lo = 0, hi = count - 1; while (lo <= hi) { const mid = (lo + hi) >> 1, v = node[mid]!; if (v === x) return mid; if (v < x) lo = mid + 1; else hi = mid - 1; } return -1; } };
}
/** Treffer und alles, was darüber steht */
export function withParents({ parent, base }: Forest, hit: (node: number) => boolean): { keep: Uint8Array; hits: number } {
  const keep = new Uint8Array(parent.length);
  let hits = 0;
  for (let i = parent.length - 1; i > base; i--) { if (hit(i)) { hits++; keep[i] = 1; } if (keep[i] && parent[i]! >= 0) keep[parent[i]!] = 1; }
  return { keep, hits };
}

/** Der Knoten steht nicht in der EBOM. Die oberste Baugruppe selbst ist ROOT. */
export const NONE = -2, ROOT = -1;
export interface Links { /** je Knoten der Szene die Zeile der EBOM */ ebomOf: Int32Array; /** alle Einbauorte einer Zeile */ places(node: number): number[] }
/**
 * Verbindet beide Strukturen über die Bauteile: Ein Einbauort gehört zur Zeile desselben Teils in derselben Baugruppe. Reine Gliederung im 3D-Modell zählt dabei nicht als Ebene.
 * Steht ein Teil in zwei Positionen derselben Baugruppe, entscheidet erst die Zuordnung aus dem Abgleich, siehe `exactPlaces`.
 */
export function linkStructures(tree: EbomTree, scene: Scene): Links {
  const { parent, partId, reference } = scene.nodes, n = parent.length, ebomOf = new Int32Array(n).fill(NONE), { nodes: N, parts: P } = tree, left = new Uint8Array(n);
  for (const r of reference) left[r] = 1;
  const width = P.id.length + 1, slots = new Map<number, number>(P.id.map((id, i) => [id, i])), lines = new Map<number, number>();
  for (let i = N.part.length - 1; i >= 0; i--) lines.set((N.parent[i]! + 1) * width + N.part[i]!, i);
  ebomOf[0] = ROOT;
  for (let i = 1; i < n; i++) {
    if (left[i]) continue;
    const up = ebomOf[parent[i]!]!, part = partId[i];
    if (up === NONE) continue;
    if (part == null) { ebomOf[i] = up; continue; }
    const slot = slots.get(part);
    ebomOf[i] = slot === undefined ? NONE : lines.get((up + 1) * width + slot) ?? NONE;
  }
  // Gliederung trägt die Zeile ihrer Baugruppe nur zum Weiterreichen
  const own = (i: number) => i > 0 && partId[i] != null && ebomOf[i]! >= 0, start = new Int32Array(N.part.length + 1);
  for (let i = 0; i < n; i++) if (own(i)) start[ebomOf[i]! + 1]!++;
  for (let i = 0; i < N.part.length; i++) start[i + 1]! += start[i]!;
  const fill = start.slice(), list = new Int32Array(start.at(-1)!);
  for (let i = 0; i < n; i++) if (own(i)) list[fill[ebomOf[i]!]!++] = i;
  return { ebomOf, places: x => x === ROOT ? [0] : x < 0 || x >= N.part.length ? [] : Array.from(list.subarray(start[x], start[x + 1])) };
}

/** Letzter Knoten unter `node`, denn alles darunter steht direkt dahinter */
function endOf(parent: ArrayLike<number>, node: number): number { let i = node + 1; while (i < parent.length && parent[i]! >= node) i++; return i; }
/** Folgt Kennungen ab einer Baugruppe. -1, wenn es den Einbauort in dieser Szene nicht gibt. */
export function followUids(scene: Scene, from: number, uids: readonly string[]): number {
  const { parent, uid } = scene.nodes, end = endOf(parent, from);
  let at = from, depth = 0;
  for (let i = from + 1; i < end && depth < uids.length; i++) if (parent[i] === at && uid[i] === uids[depth]) { at = i; depth++; }
  return depth === uids.length ? at : -1;
}
/** Einbauorte einer Zeile des Abgleichs in jedem Exemplar der Baugruppe */
export function placesOf(scene: Scene, assemblyPartId: number, row: Pick<AlignmentRow, 'positionPaths'>): number[] {
  const { partId } = scene.nodes, out: number[] = [];
  for (let i = 0; i < partId.length; i++) if (partId[i] === assemblyPartId) for (const path of row.positionPaths) { const at = followUids(scene, i, path); if (at >= 0) out.push(at); }
  return out;
}
