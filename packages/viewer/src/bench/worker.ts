// Bereitet die 2.000 Testformen im Hintergrund auf: gemeinsame Eckpunkte, drei Detailstufen, Streifen.
import { encodeTriangles, frameOf } from '../mesh/encode.ts';
import { buildLevels, simplifierReady } from '../mesh/levels.ts';
import { weld } from '../mesh/weld.ts';
import { ShapeTable, VertexStore } from '../engine/shapes.ts';
import { SHAPES, testShape } from './shapes.ts';

export interface Prepared { shapes: ShapeTable; data: Uint16Array<ArrayBuffer>; used: number; frames: Float64Array; radii: Float32Array }
const post = (message: unknown, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(message, transfer);

self.onmessage = async () => {
  try {
    await simplifierReady();
    const store = new VertexStore(), shapes = new ShapeTable(SHAPES), frames = new Float64Array(SHAPES * 4), radii = new Float32Array(SHAPES);
    store.reserve(6_000_000);
    for (let i = 0; i < SHAPES; i++) {
      const g = testShape(i), mesh = weld(g.attributes.position.array, g.attributes.normal.array, null), frame = frameOf(mesh.positions), levels = buildLevels(mesh);
      frames.set([frame.scale, ...frame.offset], i * 4);
      let r = 0; for (let k = 0; k < mesh.positions.length; k += 3) r = Math.max(r, Math.hypot(mesh.positions[k]!, mesh.positions[k + 1]!, mesh.positions[k + 2]!));
      radii[i] = r;
      levels.meshes.forEach((m, k) => shapes.set(i, k, store, encodeTriangles(m, frame), levels.deviation[k]!));
      if (i % 50 === 49) post({ progress: (i + 1) / SHAPES });
    }
    const data = store.data.slice(0, Math.ceil(store.used / 4096) * 4096 * 4);
    post({ done: { shapes, data, used: store.used, frames, radii } satisfies Prepared }, [data.buffer]);
  } catch (e) { post({ error: e instanceof Error ? e.message : String(e) }); }
};
