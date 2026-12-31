// Bereitet die 2.000 Testformen im Hintergrund auf: gemeinsame Eckpunkte, drei Detailstufen, Streifen.
import { encodeTriangles, frameOf } from '../mesh/encode.ts';
import { buildLevels, simplifierReady } from '../mesh/levels.ts';
import { weld } from '../mesh/weld.ts';
import { BlockBuilder, place, ShapeTable } from '../engine/shapes.ts';
import { SHAPES, testShape } from './shapes.ts';

export interface Prepared { shapes: ShapeTable; data: Uint16Array<ArrayBuffer>; frames: Float64Array; radii: Float32Array }
const post = (message: unknown, transfer: Transferable[] = []): void => (self as unknown as Worker).postMessage(message, transfer);

self.onmessage = async () => {
  try {
    await simplifierReady();
    const block = new BlockBuilder(6_000_000), shapes = new ShapeTable(SHAPES), frames = new Float64Array(SHAPES * 4), radii = new Float32Array(SHAPES);
    for (let i = 0; i < SHAPES; i++) {
      const g = testShape(i), mesh = weld(g.attributes.position.array, g.attributes.normal.array, null), frame = frameOf(mesh.positions), levels = buildLevels(mesh);
      frames.set([frame.scale, ...frame.offset], i * 4);
      let r = 0; for (let k = 0; k < mesh.positions.length; k += 3) r = Math.max(r, Math.hypot(mesh.positions[k]!, mesh.positions[k + 1]!, mesh.positions[k + 2]!));
      radii[i] = r;
      levels.meshes.forEach((m, k) => { shapes.set(i, k, place(block, encodeTriangles(m, frame)), 0, levels.deviation[k]!); shapes.enable(i, k); });
      if (i % 50 === 49) post({ progress: (i + 1) / SHAPES });
    }
    const data = block.finish();
    post({ done: { shapes, data, frames, radii } satisfies Prepared }, [data.buffer]);
  } catch (e) { post({ error: e instanceof Error ? e.message : String(e) }); }
};
