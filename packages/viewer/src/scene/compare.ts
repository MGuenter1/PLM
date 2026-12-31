// Vergleicht zwei Modellstände. Teile gehören zusammen, wenn der Weg der Einbauort-Kennungen von oben bis zum Teil derselbe ist.
import type { Scene } from '@plm/contracts';
import type { NodeKey } from '@plm/core/runtime';
import { SceneModel } from './model.ts';

export interface SceneDifference {
  /** nur im gezeigten Stand */ added: NodeKey[];
  /** nur im anderen Stand, Nummern des anderen Stands */ removed: NodeKey[];
  /** andere Lage */ moved: { node: NodeKey; other: NodeKey; /** Weg der Mitte in mm */ distance: number }[];
  /** gleiche Stelle, andere Form */ changed: { node: NodeKey; other: NodeKey }[];
  same: number;
}

export function pathsOf(scene: Scene, model: SceneModel): Map<string, NodeKey> {
  const out = new Map<string, NodeKey>(), N = scene.nodes, path = new Array<string>(model.count);
  for (const i of model.order) {
    const p = N.parent[i]!, root = p < 0 || p >= model.count || p === i;
    path[i] = root ? '' : `${path[p]!}/${N.uid[i]!}`;                             // die oberste Baugruppe selbst zählt nicht mit
    if (N.shape[i]! >= 0) { let key = path[i]!; for (let k = 2; out.has(key); k++) key = `${path[i]!}#${k}`; out.set(key, i); }
  }
  return out;
}

/** "tolerance" in mm: So weit dürfen Ecken des Teils auseinanderliegen und trotzdem als gleich gelten. */
export function compareScenes(now: Scene, before: Scene, tolerance = 0.005, a = new SceneModel(now), b = new SceneModel(before, a.origin)): SceneDifference {
  const mine = pathsOf(now, a), theirs = pathsOf(before, b), out: SceneDifference = { added: [], removed: [], moved: [], changed: [], same: 0 };
  for (const [key, i] of mine) {
    const j = theirs.get(key);
    if (j === undefined) { out.added.push(i); continue; }
    const s = now.shapes[now.nodes.shape[i]!]!, t = before.shapes[before.nodes.shape[j]!]!;
    if (s.geometryId !== t.geometryId) { out.changed.push({ node: i, other: j }); continue; }
    // Größter Weg einer Ecke des Hüllquaders: erfasst Verschiebung und Drehung zugleich.
    const x = s.bbox, A = a.world, B = b.world; let far = 0, middle = 0;
    for (let k = 0; k <= 8; k++) {
      const p = k === 8 ? [(x[0]! + x[3]!) / 2, (x[1]! + x[4]!) / 2, (x[2]! + x[5]!) / 2] : [x[k & 1 ? 3 : 0]!, x[k & 2 ? 4 : 1]!, x[k & 4 ? 5 : 2]!]; let d = 0;
      for (let r = 0; r < 3; r++) { const u = i * 12 + r * 4, v = j * 12 + r * 4, e = (A[u]! - B[v]!) * p[0]! + (A[u + 1]! - B[v + 1]!) * p[1]! + (A[u + 2]! - B[v + 2]!) * p[2]! + A[u + 3]! - B[v + 3]!; d += e * e; }
      if (k === 8) middle = Math.sqrt(d); else far = Math.max(far, d);
    }
    if (Math.sqrt(far) > tolerance) out.moved.push({ node: i, other: j, distance: middle }); else out.same++;
  }
  for (const [key, j] of theirs) if (!mine.has(key)) out.removed.push(j);
  return out;
}
