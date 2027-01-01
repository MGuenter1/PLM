// Vorschaubild einer Baugruppe aus ihrer Szene. Die gröbste Stufe reicht für ein kleines Bild.
import type { Scene } from '@plm/contracts';
import { readGlb, type GlbMesh } from '@plm/viewer/glb';
import { NEUTRAL, picture, type Drawn } from './picture.ts';

export async function scenePicture(scene: Scene, load: (sha256: string) => Promise<Uint8Array>): Promise<Uint8Array | null> {
  const parts = scene.nodes.shape.reduce((n, s) => n + (s >= 0 ? 1 : 0), 0);
  if (!parts) return null;
  const level = parts > 60 ? 2 : 1, meshes = new Map<number, GlbMesh>(), wanted = new Set(scene.nodes.shape);
  for (const pack of scene.packs) {
    if (pack.level !== level || !pack.shapes.some(s => wanted.has(s))) continue;
    const bytes = await load(pack.sha256);
    for (const m of await readGlb(bytes.slice().buffer as ArrayBuffer, name => wanted.has(pack.shapes[Number.parseInt(name, 10)] ?? -1))) if (!m.lines) meshes.set(pack.shapes[Number.parseInt(m.name, 10)]!, m);
  }
  const { nodes } = scene, world: number[][] = [], items: Drawn[] = [], hidden = new Set(nodes.reference), all = nodes.shape.every((s, i) => s < 0 || hidden.has(i));
  nodes.parent.forEach((parent, i) => {
    const b = nodes.transform.slice(i * 12, i * 12 + 12), a = parent < 0 ? null : world[parent]!, m: number[] = [];
    if (a) for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) m.push(a[r]! * b[c]! + a[r + 1]! * b[4 + c]! + a[r + 2]! * b[8 + c]! + (c === 3 ? a[r + 3]! : 0));
    world.push(a ? m : b);
    const mesh = meshes.get(nodes.shape[i]!);
    if (mesh && (all || !hidden.has(i))) items.push({ positions: mesh.positions, normals: mesh.normals, indices: mesh.indices, color: nodes.color[i] ?? NEUTRAL, matrix: world[i], open: true });
  });
  return items.length ? picture(items) : null;
}
