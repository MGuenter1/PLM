// Messen: Aus exakten Merkmalen kommen exakte Maße, ohne sie gute Schätzungen, die auch so gekennzeichnet sind.
import type { Features } from '@plm/contracts';
import type { Measurement } from '@plm/core/runtime';
import { beforeAll, describe, expect, it } from 'vitest';
import { HOME, Orbit } from '../src/control/orbit.ts';
import type { Vec3 } from '../src/engine/math.ts';
import { decodePack } from '../src/load/decode.ts';
import type { Probe } from '../src/measure/snap.ts';
import { format, MeasureTool } from '../src/measure/tool.ts';
import { pick } from '../src/pick/ray.ts';
import { Stage } from '../src/scene/stage.ts';
import { at, sample, type Item, type Sample } from '../demo/scene.ts';
import { ball, box, plate, ring, type Solid } from '../demo/solids.ts';

async function toolFor(s: Sample): Promise<{ stage: Stage; tool: MeasureTool }> {
  const stage = new Stage(s.scene), tool = new MeasureTool();
  for (const p of s.scene.packs) { const wanted = Int32Array.from(p.shapes), frames = new Float64Array(wanted.length * 4); wanted.forEach((k, i) => frames.set(stage.frames.subarray(k * 4, k * 4 + 4), i * 4)); stage.receive(await decodePack({ id: 0, buffer: s.packs.get(p.sha256)!, wanted, frames }), () => {}); }
  tool.reset(stage, async id => s.features.get(id) as Features);
  return { stage, tool };
}
/** Zeigt aus Richtung "from" auf einen Punkt der Szene. */
function aim(stage: Stage, target: Vec3, from: Vec3, explode = 0, distance = 260): Probe {
  const o = stage.model.origin, orbit = new Orbit(), t = target.map((v, i) => v - o[i]!) as Vec3, l = Math.hypot(...from);
  orbit.width = 1200; orbit.height = 900; orbit.set({ ...HOME, ...orbit.poseOf({ position: t.map((v, i) => v + from[i]! / l * distance) as Vec3, target: t, up: Math.abs(from[2]) / l > 0.95 ? [0, 1, 0] : [0, 0, 1], fov: 30 }) });
  const scene = stage.pickScene(explode, null);
  return { hit: (dx, dy) => { const r = orbit.ray(600 + dx, 450 + dy); return pick(scene, r.origin, r.direction); }, ray: orbit.ray(600, 450), pixels: orbit.pixels, explode };
}
async function measure({ stage, tool }: { stage: Stage; tool: MeasureTool }, kind: Measurement['kind'], ...points: [Vec3, Vec3][]): Promise<Measurement | null> {
  tool.start(kind); let m: Measurement | null = null; for (const [p, from] of points) m = await tool.click(aim(stage, p, from)); tool.take(); return m;
}
const TOP: Vec3 = [0.2, -0.3, 1], RAD = Math.PI / 180;
// Platte 100 × 60 × 12 mit zwei Bohrungen, ein Ring, eine Kugel, ein Quader um 30 Grad gedreht, eine doppelt so große Platte
const SOLIDS: Record<string, Solid> = { platte: plate([[-50, -30], [50, -30], [50, 30], [-50, 30]], [{ x: -30, y: 0, r: 6.25 }, { x: 25.4, y: 10, r: 4.1 }], 12), ring: ring(8, 13.5, 20), kugel: ball(9.5), quader: box(20, 30, 10) };
const ROOT: Item = { name: 'Messprobe', children: [
  { name: 'Platte', solid: 'platte' }, { name: 'Ring', solid: 'ring', at: at(0, 100, 0) }, { name: 'Kugel', solid: 'kugel', at: at(100, 100, 5) },
  { name: 'Quader', solid: 'quader', at: at(-100, 100, 0, 'x', 30) }, { name: 'Groß', solid: 'platte', at: [2, 0, 0, 300, 0, 2, 0, 0, 0, 0, 2, 0] },
] };

for (const exact of [true, false]) describe(exact ? 'mit Merkmalen aus der Datei' : 'nur aus dem Netz geschätzt', () => {
  let t: Awaited<ReturnType<typeof toolFor>>; const near = exact ? 0.0005 : 0.06;
  beforeAll(async () => { t = await toolFor(await sample(ROOT, SOLIDS, { exact })); });
  const check = (m: Measurement | null, value: number, tolerance = near): void => { expect(m).not.toBeNull(); expect(m!.exact).toBe(exact); expect(Math.abs(m!.value - value), `${m!.value} statt ${value}`).toBeLessThan(tolerance); };

  it('Radius von Bohrung, Außenfläche, Kugel und verdoppeltem Teil', async () => {
    check(await measure(t, 'radius', [[-30 + 6.25, 0, 12], TOP]), 6.25);
    check(await measure(t, 'radius', [[13.5 * Math.cos(-1), 100 + 13.5 * Math.sin(-1), 10], [Math.cos(-1), Math.sin(-1), 0.2]]), 13.5);
    check(await measure(t, 'radius', [[100, 100 - 9.5, 5], [0, -1, 0]]), 9.5);
    check(await measure(t, 'radius', [[300 + 2 * (-30 + 6.25), 0, 24], TOP]), 12.5, exact ? 0.0005 : 0.12);
  });
  it('Länge von Kante und Kreis', async () => {
    check(await measure(t, 'length', [[10, -30, 12], TOP]), 100);
    check(await measure(t, 'length', [[50, -30, 6], [1, -1, 0.3]]), 12);
    check(await measure(t, 'length', [[-30, 6.25, 12], TOP]), 2 * Math.PI * 6.25, exact ? 0.0005 : 0.3);
  });
  it('Abstand von Kreismitten, Achsen, Ebenen, Kanten und Ecken', async () => {
    check(await measure(t, 'distance', [[-30 + 6.25, 0, 12], TOP], [[25.4, 10 - 4.1, 12], TOP]), Math.hypot(55.4, 10));
    check(await measure(t, 'distance', [[0, 0, 12], TOP], [[0, 5, 0], [0.2, 0.1, -1]]), 12);
    check(await measure(t, 'distance', [[10, -30, 12], TOP], [[-10, 30, 12], TOP]), 60);
    check(await measure(t, 'distance', [[-50, -30, 12], TOP], [[50, 30, 12], TOP]), Math.hypot(100, 60));
    check(await measure(t, 'distance', [[0, 0, 12], TOP], [[100, 100 - 9.5, 5], [0, -1, 0]]), 7);              // Kugelmitte zur Oberseite
  });
  it('Winkel zwischen Flächen und Kanten verschiedener Teile', async () => {
    const top: Vec3 = [-100, 100 + -Math.sin(30 * RAD) * 10, Math.cos(30 * RAD) * 10];
    check(await measure(t, 'angle', [[0, 0, 12], TOP], [top, [0, -0.5, 0.8]]), 30, exact ? 0.0005 : 0.1);
    check(await measure(t, 'angle', [[0, 0, 12], TOP], [[20, -30, 6], [0, -1, 0.1]]), 90, exact ? 0.0005 : 0.1);
  });
});

it('misst jede Bohrung und jeden Kreis des Beispiels wie in den Merkmalen', async () => {
  const t = await toolFor(await sample(ROOT, SOLIDS)); let checked = 0;
  for (const e of SOLIDS['platte']!.features.edges) if (e.kind === 'circle' && e.center![2]! > 0) { const m = await measure(t, 'radius', [[e.center![0]! + e.radius!, e.center![1]!, e.center![2]!], TOP]); expect(Math.abs(m!.value - e.radius!)).toBeLessThan(1e-9); checked++; }
  expect(checked).toBe(2);
});
it('misst in der Explosionsansicht die wahre Lage', async () => {
  const { stage, tool } = await toolFor(await sample(ROOT, SOLIDS)), b = stage.model.burst, n = (name: string): number => stage.model.scene.nodes.name.indexOf(name), away = (name: string, p: Vec3): Vec3 => p.map((v, i) => v + b[n(name) * 3 + i]!) as Vec3;
  tool.start('distance'); await tool.click(aim(stage, away('Platte', [0, 0, 12]), TOP, 1)); const m = await tool.click(aim(stage, away('Ring', [10.75, 100, 20]), TOP, 1));
  expect(m!.value).toBeCloseTo(8, 6);
});
it('ein angefangenes Maß lässt sich verwerfen', async () => {
  const { stage, tool } = await toolFor(await sample(ROOT, SOLIDS));
  tool.start('distance'); await tool.click(aim(stage, [0, 0, 12], TOP)); expect(tool.cancel()).toBe(true); expect(tool.cancel()).toBe(false);
  expect(await tool.click(aim(stage, [0, 0, 12], TOP))).toBeNull();
});
it('Schätzungen sind als solche beschriftet', () => { expect(format(12.3456, 'mm', true, 'de')).toBe('12,346 mm'); expect(format(12.3456, 'mm', false, 'de')).toBe('≈ 12,3 mm'); expect(format(30, 'deg', true, 'en')).toBe('30°'); });
