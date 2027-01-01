// STEP und IGES ohne OpenCASCADE-Dienst, für die Vorschau im Browser: occt-import-js liefert Netze, aber jede Kopie einzeln an ihrem Ort und ohne Lage, Nummern und exakte Flächen.
// Gleiche Formen und ihre Lagen werden hier aus den Netzen zurückgerechnet, Nummern und Anzahl der Einbauorte aus dem Text der STEP-Datei.
import { settle, type Loose, type LooseMesh } from '../settle.ts';
import { fileErrors, LIMITS, type RawFile } from '../types.ts';

export interface SimpleMesh { name: string; color?: number[]; attributes: { position: { array: ArrayLike<number> }; normal?: { array: ArrayLike<number> } }; index: { array: ArrayLike<number> } }
export interface SimpleNode { name: string; meshes: number[]; children: SimpleNode[] }
export interface SimpleResult { success: boolean; root?: SimpleNode; meshes?: SimpleMesh[] }

interface Use { id: string; name: string; product: string }
interface Products { root: string; named: Map<string, { number: string; name: string }>; uses: Map<string, Use[]> }
const plain = (s: string) => s.replace(/\\X2\\([0-9A-F]+)\\X0\\/g, (_, h: string) => h.replace(/.{4}/g, x => String.fromCharCode(parseInt(x, 16)))).replace(/\\X\\([0-9A-F]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))).replaceAll("''", "'");
/** Liest nur Produkte und Einbauorte aus dem Text der STEP-Datei, null = kein eindeutiger Aufbau */
function stepProducts(bytes: Uint8Array): Products | null {
  const text = new TextDecoder().decode(bytes), S = String.raw`\s*'((?:[^']|'')*)'\s*`, O = String.raw`\s*(?:'(?:[^']|'')*'|\$)\s*`, product = new Map<string, { number: string; name: string }>(), formation = new Map<string, string>(), named: Products['named'] = new Map(), uses: Products['uses'] = new Map();
  const all = (pattern: string) => text.matchAll(new RegExp(pattern, 'g'));
  for (const m of all(String.raw`(#\d+)\s*=\s*PRODUCT\s*\(${S},${S},`)) product.set(m[1]!, { number: plain(m[2]!).trim(), name: plain(m[3]!).trim() || plain(m[2]!).trim() });
  for (const m of all(String.raw`(#\d+)\s*=\s*PRODUCT_DEFINITION_FORMATION\w*\s*\(${O},${O},\s*(#\d+)`)) formation.set(m[1]!, m[2]!);
  for (const m of all(String.raw`(#\d+)\s*=\s*PRODUCT_DEFINITION(?:_WITH_ASSOCIATED_DOCUMENTS)?\s*\(${O},${O},\s*(#\d+)`)) { const p = product.get(formation.get(m[2]!) ?? ''); if (p) named.set(m[1]!, { name: p.name, number: p.number === p.name ? '' : p.number }); }
  const below = new Set<string>();
  for (const m of all(String.raw`NEXT_ASSEMBLY_USAGE_OCCURRENCE\s*\(${S},${S},${O},\s*(#\d+)\s*,\s*(#\d+)`)) {
    if (!named.has(m[3]!) || !named.has(m[4]!)) return null;
    (uses.get(m[3]!) ?? uses.set(m[3]!, []).get(m[3]!)!).push({ id: plain(m[1]!), name: plain(m[2]!).trim(), product: m[4]! }); below.add(m[4]!);
  }
  const roots = [...named.keys()].filter(k => !below.has(k));
  return roots.length === 1 ? { root: roots[0]!, named, uses } : null;
}
/** Verteilt die Netze in ihrer Reihenfolge auf die Einbauorte. Teile aus mehreren Körpern liefern mehrere Netze ohne Namen. Geht es nicht glatt auf, null. */
function share(p: Products, names: string[]): number[][] | null {
  const leaves: string[] = [];
  const walk = (k: string, depth: number): boolean => { const u = p.uses.get(k); if (!u) return leaves.push(k) <= LIMITS.nodes; return depth < LIMITS.depth && u.every(c => walk(c.product, depth + 1)); };
  if (!walk(p.root, 0)) return null;
  const count = <T>(list: T[]) => { const m = new Map<T, number>(); for (const v of list) m.set(v, (m.get(v) ?? 0) + 1); return m; }, have = count(names), want = count(leaves.map(k => p.named.get(k)!.name)), bodies = new Map<string, number>();
  for (const [name, n] of want) { const h = have.get(name); if (h === undefined) continue; if (h % n) return null; bodies.set(name, h / n); }
  // Abschnitte zwischen benannten Netzen: bleibt darin nur ein unbekanntes Teil, ist seine Zahl an Körpern klar
  for (let more = true; more;) {
    more = false; let m = 0, run: string[] = [];
    const close = (end: number): boolean => { const open = new Set(run.filter(n => !bodies.has(n))); if (open.size !== 1) return open.size === 0 || end < 0; const [name] = open, rest = end - m - run.reduce((s, n) => s + (bodies.get(n) ?? 0), 0), n = run.filter(x => x === name).length; if (rest <= 0 || rest % n) return false; bodies.set(name!, rest / n); more = true; return true; };
    for (const k of [...leaves, null]) {
      const name = k && p.named.get(k)!.name;
      if (name !== null && !have.has(name)) { run.push(name); continue; }
      let end = m; while (end < names.length && names[end] === '') end++;
      if (run.length && !close(end) && new Set(run).size === 1) return null;
      m = end; run = []; if (name !== null) m += bodies.get(name)!;
    }
  }
  const out: number[][] = []; let m = 0;
  for (const k of leaves) { const name = p.named.get(k)!.name, n = bodies.get(name); if (!n) return null; const ids = Array.from({ length: n }, (_, i) => m + i); if (ids.some(i => names[i] !== (have.has(name) ? name : ''))) return null; out.push(ids); m += n; }
  return m === names.length ? out : null;
}

type Vec = [number, number, number];
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], unit = (a: Vec): Vec => { const l = Math.hypot(...a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; }, dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const at = (P: ArrayLike<number>, i: number): Vec => [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!];
/** Drei weit auseinanderliegende Ecken spannen die Lage auf */
function corners(P: Float32Array): [number, number, number] {
  let b = 0, c = 0, best = -1;
  for (let i = 0; i < P.length / 3; i++) { const d = Math.hypot(...sub(at(P, i), at(P, 0))); if (d > best) { best = d; b = i; } }
  best = -1; const u = sub(at(P, b), at(P, 0));
  for (let i = 0; i < P.length / 3; i++) { const d = Math.hypot(...cross(u, sub(at(P, i), at(P, 0)))); if (d > best) { best = d; c = i; } }
  return [0, b, c];
}
/** Lage, die das Netz A auf B legt, oder null. Ecken müssen in derselben Reihenfolge stehen, das tun Kopien derselben Form. */
function placement(A: Float32Array, B: Float32Array, [o, p, q]: [number, number, number]): number[] | null {
  const frame = (P: Float32Array): [Vec, Vec, Vec] => { const x = unit(sub(at(P, p), at(P, o))), z = unit(cross(x, sub(at(P, q), at(P, o)))); return [x, cross(z, x), z]; }, F = frame(A), G = frame(B), a0 = at(A, o), b0 = at(B, o), M: number[] = [];
  for (let r = 0; r < 3; r++) { const row = [0, 1, 2].map(c => G[0][r]! * F[0][c]! + G[1][r]! * F[1][c]! + G[2][r]! * F[2][c]!) as Vec; M.push(...row, b0[r]! - dot(row, a0)); }
  let size = 0; for (const v of B) size = Math.max(size, Math.abs(v));
  const slack = 2e-3 + size * 2e-6;
  for (let i = 0; i < A.length; i += 3) for (let r = 0; r < 3; r++) if (Math.abs(M[r * 4]! * A[i]! + M[r * 4 + 1]! * A[i + 1]! + M[r * 4 + 2]! * A[i + 2]! + M[r * 4 + 3]! - B[i + r]!) > slack) return null;
  return M.map((v, i) => round(v, i % 4));
}
/** Die Netze haben einfache Genauigkeit, Rauschen dahinter wird abgeschnitten */
const round = (v: number, column: number) => { const f = column === 3 ? 1e4 : 1e6; return Math.round(v * f) / f + 0; };
const same = (a: ArrayLike<number>, b: ArrayLike<number>) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
/** IGES-Flächen sind einzeln vernetzt und berühren sich nur ungefähr. Umschließen sie einen Körper, heben sich ihre Richtungen auf. */
function tight(P: Float32Array, I: Uint32Array): boolean {
  const sum: Vec = [0, 0, 0]; let area = 0;
  for (let t = 0; t < I.length; t += 3) { const a = at(P, I[t]!), n = cross(sub(at(P, I[t + 1]!), a), sub(at(P, I[t + 2]!), a)); area += Math.hypot(...n); for (let r = 0; r < 3; r++) sum[r]! += n[r]!; }
  return area > 0 && Math.hypot(...sum) < area * 1e-3;
}
const hex = (c: number[]) => `#${c.slice(0, 3).map(v => Math.round(255 * (v <= .0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - .055)).toString(16).padStart(2, '0')).join('')}`;
const chain = (a: number[], b: number[]): number[] => { const o: number[] = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) o.push(round(a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0), c)); return o; };
/** Umkehrung einer Lage aus Drehung und Versatz */
const turnBack = (m: number[]): number[] => { const o: number[] = []; for (let r = 0; r < 3; r++) o.push(m[r]!, m[4 + r]!, m[8 + r]!, -(m[r]! * m[3]! + m[4 + r]! * m[7]! + m[8 + r]! * m[11]!)); return o; };
const STILL = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];

export function readSimpleCad(result: SimpleResult, bytes: Uint8Array, format: 'step' | 'iges', title: string): RawFile {
  if (!result.success || !result.root) throw fileErrors.unreadable(format.toUpperCase());
  const source = result.meshes ?? [];
  const meshes: (LooseMesh & { corners: [number, number, number] })[] = [], byKey = new Map<string, number[]>();
  /** Fügt Körper eines Teils zusammen und sucht ein vorhandenes Netz, das nur anders liegt */
  const placed = (ids: number[]): { mesh: number; matrix: number[] } => {
    const parts = ids.map(i => source[i]!), count = (pick: (m: SimpleMesh) => ArrayLike<number>) => parts.reduce((n, m) => n + pick(m).length, 0), positions = new Float32Array(count(m => m.attributes.position.array)), indices = new Uint32Array(count(m => m.index.array)), shaded = parts.every(m => m.attributes.normal), normals = shaded ? new Float32Array(positions.length) : null;
    let v = 0, t = 0;
    for (const m of parts) { const P = m.attributes.position.array; positions.set(P, v); normals?.set(m.attributes.normal!.array, v); for (let i = 0; i < m.index.array.length; i++) indices[t++] = m.index.array[i]! + v / 3; v += P.length; }
    const key = `${positions.length}|${indices.length}`, list = byKey.get(key) ?? byKey.set(key, []).get(key)!;
    for (const k of list) if (same(meshes[k]!.indices, indices)) { const matrix = placement(meshes[k]!.positions, positions, meshes[k]!.corners); if (matrix) return { mesh: k, matrix }; }
    // Die Form liegt um ihre eigene Mitte, damit sie auch beim nächsten Einlesen an anderer Stelle dieselbe ist
    const lo: Vec = [Infinity, Infinity, Infinity], hi: Vec = [-Infinity, -Infinity, -Infinity];
    positions.forEach((x, i) => { const a = i % 3; lo[a] = Math.min(lo[a]!, x); hi[a] = Math.max(hi[a]!, x); });
    const mid = lo.map((l, a) => Math.round((l + hi[a]!) * 500) / 1000) as Vec;
    for (let i = 0; i < positions.length; i++) positions[i]! -= mid[i % 3]!;
    list.push(meshes.push({ positions, normals, indices, tight: tight(positions, indices), corners: corners(positions) }) - 1);
    return { mesh: meshes.length - 1, matrix: [1, 0, 0, mid[0], 0, 1, 0, mid[1], 0, 0, 1, mid[2]] };
  };
  const part = (ids: number[]) => { const color = source[ids[0]!]!.color; return { ...placed(ids), ...(color && { color: hex(color) }), children: [] as Loose[] }; };
  const products = format === 'step' ? stepProducts(bytes) : null, shared = products && share(products, source.map(m => m.name.trim()));
  let tops: Loose[], next = 0;
  if (shared) {
    /** Jedes Oberteil einmal, mit der Lage seines ersten Netzes. Weitere Einbauorte übernehmen den Inhalt und unterscheiden sich nur in der Lage. */
    const known = new Map<string, { children: Loose[]; first: number[] }>();
    const visit = (k: string): { loose: Loose; first: number[] } => {
      const p = products.named.get(k)!, info = { name: p.name, model: p.name, ...(p.number && { number: p.number }) }, uses = products.uses.get(k);
      if (!uses) { const own = part(shared[next++]!); return { loose: { ...info, ...own }, first: own.matrix }; }
      const inside = uses.map(u => { const v = visit(u.product); return { first: v.first, loose: { ...v.loose, name: u.name || v.loose.name, id: u.id } }; }), first = inside[0]!.first, before = known.get(k);
      if (before) return { loose: { ...info, matrix: chain(first, turnBack(before.first)), children: before.children }, first };
      const children = inside.map(c => c.loose); known.set(k, { children, first });
      return { loose: { ...info, matrix: STILL, children }, first };
    };
    tops = [visit(products.root).loose];
  } else {
    // Aufbau so, wie ihn occt-import-js liefert
    const visit = (n: SimpleNode): Loose => {
      if (!n.children.length && (n.meshes.length === 1 || n.meshes.length && n.meshes.every(i => source[i]!.name === n.name))) return { name: n.name, ...part(n.meshes) };
      let body = 0;
      return { name: n.name, matrix: STILL, children: [...n.children.map(visit), ...n.meshes.map(i => ({ name: source[i]!.name.trim() || `${n.name || title} Körper ${++body}`, ...part([i]) }))] };
    };
    const root = visit(result.root);
    tops = root.name.trim() || !root.children.length ? [root] : root.children;
  }
  return settle(tops, meshes, title, [{ de: 'In der Vorschau werden STEP und IGES vereinfacht gelesen: Maße stammen aus dem Netz und sind nicht exakt, mehrere Körper in einer IGES-Gruppe bleiben ein Teil.', en: 'The preview reads STEP and IGES in a simplified way: dimensions come from the mesh and are not exact, several bodies in one IGES group stay one part.' }]);
}
/** Ältere Programme schreiben Umlaute nach der Codepage von Windows statt nach der Norm. Vor dem Lesen wird daraus UTF-8. */
export function asUtf8(bytes: Uint8Array): Uint8Array { try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return bytes; } catch { return new TextEncoder().encode(new TextDecoder('windows-1252').decode(bytes)); } }
