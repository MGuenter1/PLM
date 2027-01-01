// Exaktes Messen mit Merkmalen aus einer echten STEP-Datei: Zylinderstift 8 × 30 und Rillenkugellager 6205 aus dem Getriebe SG-200.
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Measurement } from '@plm/core/runtime';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import { HOME, Orbit } from '../../../packages/viewer/src/control/orbit.ts';
import { decodePack } from '../../../packages/viewer/src/load/decode.ts';
import { MeasureTool } from '../../../packages/viewer/src/measure/tool.ts';
import { pick } from '../../../packages/viewer/src/pick/ray.ts';
import { Stage } from '../../../packages/viewer/src/scene/stage.ts';

type Vec3 = [number, number, number];
let s: TestSystem;
beforeAll(async () => { s = await startSystem(); });
afterAll(() => s.stop());

async function open(number: string) {
  const who = { userId: s.user['dev:konstruktion'] }, [d] = await s.db.query<{ id: number }>('select latest_revision_id as id from design where number = $1', [number]), scene = await s.app.call('scene', { id: d!.id, body: {} }, who), stage = new Stage(scene), tool = new MeasureTool();
  for (const p of scene.packs) {
    const wanted = Int32Array.from(p.shapes), frames = new Float64Array(wanted.length * 4), bytes = await new Response(await s.files.get(p.sha256)).arrayBuffer();
    wanted.forEach((k, i) => { if (k >= 0) frames.set(stage.frames.subarray(k * 4, k * 4 + 4), i * 4); });
    stage.receive(await decodePack({ id: 0, buffer: bytes, wanted, frames }), () => {});
  }
  tool.reset(stage, id => s.app.call('features', { id, body: {} }, who));
  return async (kind: Measurement['kind'], ...points: [Vec3, Vec3][]) => {
    tool.start(kind);
    let m: Measurement | null = null;
    for (const [target, from] of points) {
      const o = stage.model.origin, t = target.map((v, i) => v - o[i]!) as Vec3, l = Math.hypot(...from), orbit = new Orbit();
      orbit.width = 1200; orbit.height = 900;
      orbit.set({ ...HOME, ...orbit.poseOf({ position: t.map((v, i) => v + from[i]! / l * 200) as Vec3, target: t, up: Math.abs(from[2]) / l > .95 ? [0, 1, 0] : [0, 0, 1], fov: 30 }) });
      const view = stage.pickScene(0, null);
      m = await tool.click({ hit: (dx, dy) => { const r = orbit.ray(600 + dx, 450 + dy); return pick(view, r.origin, r.direction); }, ray: orbit.ray(600, 450), pixels: orbit.pixels, explode: 0 });
    }
    tool.take();
    return m;
  };
}
const near = (m: Measurement | null, value: number) => { expect(m?.exact).toBe(true); expect(Math.abs(m!.value - value), `${m!.value} statt ${value}`).toBeLessThan(.001); };

it('misst am Zylinderstift Radius und Länge auf 0,001 mm', async () => {
  const measure = await open('M-100213');
  near(await measure('radius', [[0, -4, 3], [0, -1, 0]]), 4);
  near(await measure('distance', [[1, 1, 15], [.1, -.1, 1]], [[1, 1, -15], [.1, -.1, -1]]), 30);
});
it('misst am Kugellager Außendurchmesser und Breite auf 0,001 mm', async () => {
  const measure = await open('M-100311');
  near(await measure('radius', [[1, -26, 0], [0, -1, 0]]), 26);
  near(await measure('distance', [[7.5, 0, 24.5], [1, 0, 0]], [[-7.5, 0, 24.5], [-1, 0, 0]]), 15);
});
