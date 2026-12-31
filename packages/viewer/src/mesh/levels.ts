// Drei Detailstufen einer Form berechnen. Der Browser braucht das für Testdaten und für die Vorschau ohne Server.
import { MeshoptSimplifier } from 'meshoptimizer/simplifier';
import type { Mesh } from './weld.ts';

/** Erlaubte Abweichung der Stufen 1 und 2, bezogen auf die größte Kantenlänge des Hüllquaders. */
export const LEVEL_ERROR = [0, 0.01, 0.03] as const;
export interface Levels { meshes: [Mesh, Mesh, Mesh]; deviation: [number, number, number] }

export const simplifierReady = (): Promise<void> => MeshoptSimplifier.ready;

/** Vereinfacht so weit, wie es die Abweichung erlaubt. Ebene Flächen und Kanten behalten ihre Schattierung, damit beim Wechsel der Stufe nichts flackert. */
export function buildLevels(mesh: Mesh): Levels {
  const extent = MeshoptSimplifier.getScale(mesh.positions, 3), same = MeshoptSimplifier.generatePositionRemap(mesh.positions, 3), meshes: Mesh[] = [mesh], deviation = [0, 0, 0];
  for (let level = 1; level < 3; level++) {
    const [indices, error] = MeshoptSimplifier.simplifyWithAttributes(mesh.indices, mesh.positions, 3, mesh.normals, 3, [0.1, 0.1, 0.1], null, 0, LEVEL_ERROR[level]!, ['Prune', 'Permissive']);
    // Ganz verschwinden darf eine Form nie.
    const usable = indices.length >= 12 || mesh.indices.length < 12;
    meshes.push(usable ? restoreNormals(mesh, indices, same) : meshes[level - 1]!);
    deviation[level] = usable ? Math.max(error * extent, deviation[level - 1]!) : deviation[level - 1]!;
  }
  return { meshes: meshes as Levels['meshes'], deviation: deviation as Levels['deviation'] };
}
/** Entfernt Ecken, die kein Dreieck mehr benutzt. */
export function compact(mesh: Mesh): Mesh {
  const map = new Int32Array(mesh.positions.length / 3).fill(-1), indices = new Uint32Array(mesh.indices.length);
  let n = 0;
  for (let i = 0; i < indices.length; i++) { const v = mesh.indices[i]!; if (map[v]! < 0) map[v] = n++; indices[i] = map[v]!; }
  const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3);
  for (let v = 0; v < map.length; v++) { const to = map[v]!; if (to >= 0) for (let a = 0; a < 3; a++) { positions[to * 3 + a] = mesh.positions[v * 3 + a]!; normals[to * 3 + a] = mesh.normals[v * 3 + a]!; } }
  return { positions, normals, indices };
}

/**
 * Beim Vereinfachen landen Ecken einer ebenen Fläche mitunter auf der Richtung der Nachbarfläche. Jede Dreiecksecke bekommt deshalb
 * unter allen ursprünglichen Richtungen an ihrem Punkt die, die am besten zum Dreieck passt.
 */
export function restoreNormals(mesh: Mesh, indices: Uint32Array, same: Uint32Array): Mesh {
  const { positions: P, normals: N } = mesh, count = same.length, start = new Uint32Array(count + 1), members = new Uint32Array(count);
  for (let v = 0; v < count; v++) start[same[v]! + 1]!++;
  for (let v = 0; v < count; v++) start[v + 1]! += start[v]!;
  const fill = start.slice(0, count);
  for (let v = 0; v < count; v++) members[fill[same[v]!]!++] = v;
  const out: number[] = [], normals: number[] = [], result: number[] = [], known = new Int32Array(count).fill(-1);
  const push = (v: number, x: number, y: number, z: number): number => { out.push(P[v * 3]!, P[v * 3 + 1]!, P[v * 3 + 2]!); normals.push(x, y, z); return out.length / 3 - 1; };
  for (let t = 0; t < indices.length; t += 3) {
    const a = indices[t]! * 3, b = indices[t + 1]! * 3, c = indices[t + 2]! * 3;
    const ux = P[b]! - P[a]!, uy = P[b + 1]! - P[a + 1]!, uz = P[b + 2]! - P[a + 2]!, vx = P[c]! - P[a]!, vy = P[c + 1]! - P[a + 1]!, vz = P[c + 2]! - P[a + 2]!;
    let x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx; const l = Math.hypot(x, y, z);
    if (l === 0) continue;
    x /= l; y /= l; z /= l;
    for (let k = 0; k < 3; k++) {
      const group = same[indices[t + k]!]!;
      let best = -1, score = 0.5;
      for (let i = start[group]!; i < start[group + 1]!; i++) { const v = members[i]!, d = N[v * 3]! * x + N[v * 3 + 1]! * y + N[v * 3 + 2]! * z; if (d > score) { score = d; best = v; } }
      if (best < 0) result.push(push(indices[t + k]!, x, y, z));
      else { if (known[best]! < 0) known[best] = push(best, N[best * 3]!, N[best * 3 + 1]!, N[best * 3 + 2]!); result.push(known[best]!); }
    }
  }
  return { positions: Float32Array.from(out), normals: Float32Array.from(normals), indices: Uint32Array.from(result) };
}
