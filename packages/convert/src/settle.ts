// Ein Szenenbaum mit beliebigen Lagen wird zu Modellen und Einbauorten: gleiche Modelle nur einmal, Maßstab und Spiegelung in der Form statt in der Lage.
import type { Label } from '@plm/contracts';
import { facet, measureMesh } from './mesh.ts';
import { fileErrors, LIMITS, type RawFile, type RawModel, type RawShape } from './types.ts';

export interface LooseMesh { name?: string; positions: Float32Array; normals: Float32Array | null; indices: Uint32Array; /** umschließt einen Körper, auch wenn die Ecken der Flächen nicht genau aufeinanderliegen */ tight?: boolean }
/** Knoten der Datei. `matrix` ist zeilenweise 3×4, schon in mm und mit Z nach oben. */
export interface Loose { name: string; /** Name des Modells, wenn er vom Einbauort abweicht */ model?: string; id?: string; number?: string; partNumber?: string; matrix: readonly number[]; mesh?: number; color?: string; children: Loose[] }

const tidy = (v: number) => Math.round(v * 1e9) / 1e9 + 0;
/** Blender hängt an Kopien .001 an, viele CAD-Systeme :1 oder <1> */
export const baseName = (name: string): string => name.replace(/(\.\d{3,}|:\d+|<\d+>|\s\(\d+\))$/, '').trim() || name;

/** Zerlegt den linearen Teil in eine reine Drehung und den Rest aus Maßstab, Scherung und Spiegelung. */
function split(a: readonly number[]): { turn: number[]; rest: number[] } {
  const col = (c: number) => [a[c]!, a[3 + c]!, a[6 + c]!], dot = (u: number[], v: number[]) => u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!, unit = (u: number[]) => { const l = Math.hypot(...u); return l > 1e-12 ? u.map(v => v / l) : null; };
  const x = unit(col(0)) ?? [1, 0, 0], y0 = col(1), y = unit(y0.map((v, i) => v - dot(y0, x) * x[i]!)) ?? (Math.abs(x[0]!) < .9 ? unit([0, -x[2]!, x[1]!]) : unit([-x[1]!, x[0]!, 0]))!, z = [x[1]! * y[2]! - x[2]! * y[1]!, x[2]! * y[0]! - x[0]! * y[2]!, x[0]! * y[1]! - x[1]! * y[0]!];
  const turn = [x[0]!, y[0]!, z[0]!, x[1]!, y[1]!, z[1]!, x[2]!, y[2]!, z[2]!], rest: number[] = [];
  for (const row of [x, y, z]) for (let c = 0; c < 3; c++) rest.push(dot(row, col(c)));
  return { turn: turn.map(tidy), rest: rest.map(v => Math.round(v * 1e6) / 1e6 + 0) };
}
const times = (a: readonly number[], b: readonly number[]) => { const o: number[] = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o.push(a[r * 3]! * b[c]! + a[r * 3 + 1]! * b[3 + c]! + a[r * 3 + 2]! * b[6 + c]!); return o; };
const PLAIN = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function settle(tops: Loose[], meshes: LooseMesh[], title: string, notes: Label[] = []): RawFile {
  const models: RawModel[] = [], shapes: (RawShape | null)[] = [], byKey = new Map<string, number>(), shapeOf = new Map<string, number>();
  let nodes = 0;
  // Manche Programme schreiben ein Netz für jede Kopie neu. Gleicher Inhalt zählt als dasselbe Netz.
  const twins = new Map<string, number[]>(), equal = (a: ArrayLike<number>, b: ArrayLike<number>) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };
  const same = meshes.map((m, i) => {
    let sum = 0;
    for (const v of m.positions) sum += v;
    const key = `${m.positions.length}|${m.indices.length}|${sum}`, list = twins.get(key) ?? twins.set(key, []).get(key)!, twin = list.find(t => equal(meshes[t]!.positions, m.positions) && equal(meshes[t]!.indices, m.indices));
    if (twin !== undefined) return twin;
    list.push(i);
    return i;
  });
  const shape = (own: number, rest: number[]): number => {
    const mesh = same[own]!;
    const key = `${mesh}|${rest.join()}`, known = shapeOf.get(key);
    if (known !== undefined) return known;
    const m = meshes[mesh]!, plain = rest.every((v, i) => v === PLAIN[i]);
    let positions = m.positions, normals = m.normals, indices = m.indices;
    if (!plain) {
      const [a, b, c, d, e, f, g, h, i] = rest as [number, number, number, number, number, number, number, number, number], det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
      positions = new Float32Array(m.positions.length);
      for (let k = 0; k < positions.length; k += 3) { const x = m.positions[k]!, y = m.positions[k + 1]!, z = m.positions[k + 2]!; positions[k] = a * x + b * y + c * z; positions[k + 1] = d * x + e * y + f * z; positions[k + 2] = g * x + h * y + i * z; }
      if (m.normals) {
        // Richtungen drehen mit der Transponierten der Umkehrung, Vorzeichen folgt der Spiegelung
        const s = det < 0 ? -1 : 1, n = [e * i - f * h, f * g - d * i, d * h - e * g, c * h - b * i, a * i - c * g, b * g - a * h, b * f - c * e, c * d - a * f, a * e - b * d].map(v => v * s), N = m.normals;
        normals = new Float32Array(N.length);
        for (let k = 0; k < N.length; k += 3) { const v = [0, 3, 6].map(r => n[r]! * N[k]! + n[r + 1]! * N[k + 1]! + n[r + 2]! * N[k + 2]!), l = Math.hypot(...v) || 1; normals[k] = v[0]! / l; normals[k + 1] = v[1]! / l; normals[k + 2] = v[2]! / l; }
      }
      if (det < 0) { indices = m.indices.slice(); for (let t = 0; t < indices.length; t += 3) { const q = indices[t + 1]!; indices[t + 1] = indices[t + 2]!; indices[t + 2] = q; } }
    }
    const f = facet(positions, normals, indices);
    shapes.push(f.indices.length ? { ...measureMesh(f.positions, f.indices, f.closed || m.tight === true), positions: f.positions, normals: f.normals, indices: f.indices, lines: f.lines, exact: false, features: null } : null);
    shapeOf.set(key, shapes.length - 1);
    return shapes.length - 1;
  };
  const model = (m: RawModel): number => { const key = JSON.stringify([m.partNumber, m.number, m.name, m.shape, m.color, m.children.map(c => [c.model, c.transform, c.color])]), known = byKey.get(key); if (known !== undefined) return known; models.push(m); byKey.set(key, models.length - 1); return models.length - 1; };

  /** Kinder zuerst, damit gleiche Unterbaugruppen als gleich erkannt werden */
  const visit = (n: Loose, parentRest: number[], depth: number): RawModel['children'][number] | null => {
    if (++nodes > LIMITS.nodes || depth > LIMITS.depth) throw fileErrors.tooLarge();
    const M = n.matrix, linear = times(parentRest, [M[0]!, M[1]!, M[2]!, M[4]!, M[5]!, M[6]!, M[8]!, M[9]!, M[10]!]), { turn, rest } = split(linear);
    const at = [0, 3, 6].map(r => tidy(parentRest[r]! * M[3]! + parentRest[r + 1]! * M[7]! + parentRest[r + 2]! * M[11]!));
    const name = n.name.trim() || n.model?.trim() || 'Ohne Namen', title = n.model?.trim() || baseName(name), info = { number: n.number ?? '', ...(n.partNumber && { partNumber: n.partNumber }) };
    const children = n.children.map(c => visit(c, rest, depth + 1)).filter(c => c !== null);
    let index: number;
    if (n.mesh !== undefined) {
      const s = shape(n.mesh, rest);
      if (shapes[s] === null && !children.length) return null;
      if (children.length) children.unshift({ model: model({ name: title, number: '', shape: s, ...(n.color && { color: n.color }), children: [] }), name, id: '', transform: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0] });
      index = model({ name: title, ...info, shape: children.length ? -1 : s, ...(n.color && !children.length && { color: n.color }), children });
    } else if (children.length) index = model({ name: title, ...info, shape: -1, children });
    else return null;   // leere Hilfsobjekte, Kameras, Lichter
    return { model: index, name, id: n.id ?? '', transform: [turn[0]!, turn[1]!, turn[2]!, at[0]!, turn[3]!, turn[4]!, turn[5]!, at[1]!, turn[6]!, turn[7]!, turn[8]!, at[2]!] };
  };
  const top = tops.map(t => visit(t, PLAIN, 0)).filter(c => c !== null), only = top.length === 1 ? top[0]! : null;
  if (!top.length || !shapes.some(Boolean)) throw fileErrors.empty();
  // Ein einziger oberster Knoten ist selbst das Modell. Wo er im Raum der Datei lag, spielt keine Rolle.
  const root = only ? only.model : model({ name: title, number: '', shape: -1, children: top });
  return { root, models, shapes, hasStructure: models[root]!.children.length > 0, notes };
}
