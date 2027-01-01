// Gleiche Formen, die nur anders liegen. Viele Programme schreiben jedes Teil fertig an seinen Ort, dann steht derselbe Reifen sechsmal mit anderen Zahlen in der Datei.
// Gespiegelte Teile zählen nicht als gleich: eine linke und eine rechte Tür sind zwei Bauteile.
import type { Twin } from '@plm/core/converted';
import type { RawShape } from './types.ts';

type Vec = [number, number, number];
interface Spot { kind: string; /** Fläche, Radius oder 0: muss beim Gegenstück gleich sein */ value: number; at: Vec; slack: number }
interface Look { spots: Spot[]; center: Vec; size: number; grid: Map<string, number[]>; cell: number }

const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: Vec): Vec => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, far = (a: Vec, b: Vec) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const close = (a: number, b: number, share: number) => Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * share + 1e-9;
/** Mehr Punkte oder Versuche lohnen nicht: dann bleiben die Teile einzeln */
const MOST_SPOTS = 200_000, MOST_TRIES = 3000;

/** Merkmale, an denen sich eine Lage festmachen und prüfen lässt */
function look(s: RawShape): Look | null {
  const b = s.bbox, size = Math.max(1e-3, Math.hypot(b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!)), fine = 2e-3 + size * 2e-5, P = s.positions, spots: Spot[] = [];
  const corner = (i: number): Vec => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
  if (s.exact && s.features) {
    for (const f of s.features.faces) {
      if (f.kind === 'plane' && f.origin) { spots.push({ kind: 'plane', value: f.area ?? 0, at: f.origin as Vec, slack: fine }); continue; }
      // Mitte der vernetzten Fläche. Die Vernetzung darf sich etwas unterscheiden, die Fläche selbst nicht.
      const mid: Vec = [0, 0, 0]; let sum = 0;
      for (let t = f.triangles[0]!; t < f.triangles[0]! + f.triangles[1]!; t++) { const [x, y, z] = [0, 1, 2].map(k => corner(s.indices[t * 3 + k]!)) as [Vec, Vec, Vec], area = Math.hypot(...cross(sub(y, x), sub(z, x))); sum += area; for (let k = 0; k < 3; k++) mid[k]! += area * (x[k]! + y[k]! + z[k]!) / 3; }
      if (sum > 0) spots.push({ kind: f.kind, value: f.area ?? 0, at: mid.map(v => v / sum) as Vec, slack: .02 + size * 2e-3 });
    }
    for (const e of s.features.edges) {
      // Wo ein geschlossener Kreis anfängt, ist Zufall
      if (e.kind === 'circle' && e.center) spots.push({ kind: 'circle', value: e.radius ?? 0, at: e.center as Vec, slack: fine });
      if (e.start && e.end && far(e.start as Vec, e.end as Vec) > fine) for (const at of [e.start, e.end]) spots.push({ kind: 'corner', value: 0, at: at as Vec, slack: fine });
    }
  } else {
    const seen = new Set<string>();
    for (let i = 0; i < P.length / 3; i++) { const at = corner(i), key = at.map(v => Math.round(v * 1e3)).join(); if (seen.has(key)) continue; seen.add(key); spots.push({ kind: 'corner', value: 0, at, slack: fine }); if (spots.length > MOST_SPOTS) return null; }
  }
  if (!spots.length || spots.length > MOST_SPOTS) return null;
  const cell = spots.reduce((n, p) => Math.max(n, p.slack), 0) * 2, grid = new Map<string, number[]>();
  spots.forEach((p, i) => { const key = p.at.map(v => Math.floor(v / cell)).join(); (grid.get(key) ?? grid.set(key, []).get(key)!).push(i); });
  return { spots, center: s.centroid as Vec, size, grid, cell };
}
const alike = (a: Spot, b: Spot) => a.kind === b.kind && close(a.value, b.value, 1e-4);

/** Landet jedes Merkmal von A auf einem gleichen von B? */
function covers(A: Look, B: Look, turn: number[]): boolean {
  const [cx, cy, cz] = A.center;
  for (const p of A.spots) {
    const x = p.at[0] - cx, y = p.at[1] - cy, z = p.at[2] - cz, q = [0, 1, 2].map(r => turn[r * 3]! * x + turn[r * 3 + 1]! * y + turn[r * 3 + 2]! * z + B.center[r]!) as Vec, [i, j, k] = q.map(v => Math.floor(v / B.cell)) as Vec;
    let hit = false;
    for (let a = -1; a <= 1 && !hit; a++) for (let b = -1; b <= 1 && !hit; b++) for (let c = -1; c <= 1 && !hit; c++) hit = B.grid.get(`${i + a},${j + b},${k + c}`)?.some(n => alike(p, B.spots[n]!) && far(q, B.spots[n]!.at) <= p.slack) ?? false;
    if (!hit) return false;
  }
  return true;
}
const STILL = [1, 0, 0, 0, 1, 0, 0, 0, 1];
/** Drehung, die A auf B legt, oder null. Zuerst der häufigste Fall: nur verschoben. */
function turnBetween(A: Look, B: Look): number[] | null {
  if (A.spots.length !== B.spots.length) return null;
  const fits = (turn: number[]) => covers(A, B, turn) && covers(B, A, [0, 3, 6, 1, 4, 7, 2, 5, 8].map(i => turn[i]!));
  if (fits(STILL)) return STILL;
  // Zwei seltene Merkmale weit weg von der Mitte spannen die Lage auf
  const reach = (l: Look, p: Spot) => far(p.at, l.center), slack = 2e-3 + A.size * 2e-5, firm = (l: Look) => l.spots.filter(p => p.slack < .02 + l.size * 2e-3 && reach(l, p) > l.size * .1), a = firm(A), b = firm(B);
  const sameReach = (p: Spot, q: Spot) => alike(p, q) && Math.abs(reach(A, p) - reach(B, q)) <= slack * 2;
  const rare = (a.length > 400 ? [...a].sort((p, q) => reach(A, q) - reach(A, p)).slice(0, 400) : a).map(p => ({ p, hits: b.filter(q => sameReach(p, q)) })).sort((x, y) => x.hits.length - y.hits.length || reach(A, y.p) - reach(A, x.p)), first = rare[0];
  if (!first?.hits.length) return null;
  const u = unit(sub(first.p.at, A.center)), second = rare.find(r => Math.hypot(...cross(u, sub(r.p.at, A.center))) > A.size * .1);
  if (!second) return null;
  const frame = (o: Vec, p: Vec, q: Vec): [Vec, Vec, Vec] => { const x = unit(sub(p, o)), z = unit(cross(x, sub(q, o))); return [x, cross(z, x), z]; }, F = frame(A.center, first.p.at, second.p.at), gap = far(first.p.at, second.p.at);
  let tries = 0;
  for (const p of first.hits) for (const q of second.hits) {
    if (Math.abs(far(p.at, q.at) - gap) > slack * 3) continue;
    if (++tries > MOST_TRIES) return null;
    const G = frame(B.center, p.at, q.at), turn: number[] = [];
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) { const v = G[0][r]! * F[0][c]! + G[1][r]! * F[1][c]! + G[2][r]! * F[2][c]!; turn.push(Math.abs(v) < 1e-5 ? 0 : Math.abs(Math.abs(v) - 1) < 1e-9 ? Math.sign(v) : v); }
    if (fits(turn)) return turn;
  }
  return null;
}

/** Zu jeder Form die erste gleiche in der Datei, samt der Lage, die diese auf sie legt. null = es gibt keine frühere. */
export function findTwins(shapes: readonly (RawShape | null)[]): (Twin | null)[] {
  const looks = new Map<number, Look | null>(), of = (i: number) => { let l = looks.get(i); if (l === undefined) looks.set(i, l = look(shapes[i]!)); return l; }, shelves = new Map<string, number[]>();
  return shapes.map((s, i) => {
    if (!s) return null;
    // Gleiche liegen in der Fläche höchstens ein Fach auseinander
    const share = s.exact ? 1e-5 : 1e-3, shelf = Math.round(Math.log(Math.max(s.area, 1e-9)) / share), sort = (n: number) => `${s.exact ? `e${s.print[0]}` : 'n'}|${n}`;
    for (const j of [-1, 0, 1].flatMap(d => shelves.get(sort(shelf + d)) ?? []).sort((a, b) => a - b)) {
      const t = shapes[j]!;
      if (!close(s.area, t.area, share) || (s.volume === null) !== (t.volume === null) || !close(s.volume ?? 0, t.volume ?? 0, share)) continue;
      const A = of(j), B = of(i), turn = A && B && turnBetween(A, B);
      if (turn) return { shape: j, at: [0, 1, 2].flatMap(r => { const row = turn.slice(r * 3, r * 3 + 3); return [...row, B.center[r]! - row.reduce((n, v, c) => n + v * A.center[c]!, 0)]; }).map(v => Math.round(v * 1e9) / 1e9 + 0) };
    }
    (shelves.get(sort(shelf)) ?? shelves.set(sort(shelf), []).get(sort(shelf))!).push(i);
    return null;
  });
}
