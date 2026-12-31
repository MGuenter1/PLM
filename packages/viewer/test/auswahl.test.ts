// Auswahl per Klick, Kamera, Zustände und Vergleich, alles ohne Grafikkarte nachgerechnet.
import { beforeAll, describe, expect, it } from 'vitest';
import { basisOf, HOME, Orbit } from '../src/control/orbit.ts';
import type { Vec3 } from '../src/engine/math.ts';
import { GHOST, HIDDEN, SELECTED } from '../src/engine/parts.ts';
import { decodePack } from '../src/load/decode.ts';
import { inverseOf, pick, type Hit } from '../src/pick/ray.ts';
import { compareScenes } from '../src/scene/compare.ts';
import { Stage } from '../src/scene/stage.ts';
import type { Palette } from '../src/scene/state.ts';
import { at, drive, sample, type Item, type Sample } from '../demo/scene.ts';
import { box, plate, ring } from '../demo/solids.ts';

const LOOK: Palette = { select: [10, 92, 255], neutral: [200, 200, 200], added: [0, 160, 90], removed: [220, 40, 40], moved: [230, 160, 0] };
/** Ein fertig geladenes Modell, ohne Grafikkarte. */
async function stageOf(s: Sample): Promise<Stage> {
  const stage = new Stage(s.scene);
  for (const p of s.scene.packs) { const wanted = Int32Array.from(p.shapes), frames = new Float64Array(wanted.length * 4); wanted.forEach((k, i) => frames.set(stage.frames.subarray(k * 4, k * 4 + 4), i * 4)); stage.receive(await decodePack({ id: 0, buffer: s.packs.get(p.sha256)!, wanted, frames }), () => {}); }
  stage.state.apply(stage.parts, LOOK);
  return stage;
}
const nameOf = (stage: Stage, h: Hit | null): string | null => (h ? stage.model.scene.nodes.name[stage.nodeOf(h.part)!]! : null);
/** Szenenkoordinaten in die um die Mitte verschobenen des Viewers */
const rel = (stage: Stage, p: Vec3): Vec3 => [p[0] - stage.model.origin[0], p[1] - stage.model.origin[1], p[2] - stage.model.origin[2]];
let s: Sample, stage: Stage;
beforeAll(async () => { const d = drive(); s = await sample(d.root, d.solids); stage = await stageOf(s); });
const node = (name: string): number => s.scene.nodes.name.indexOf(name);

describe('Auswahl per Klick', () => {
  it('trifft das vorderste Teil und den genauen Punkt', () => {
    const top = pick(stage.pickScene(0, null), rel(stage, [0, 0, 500]), [0, 0, -1])!;
    expect(nameOf(stage, top)).toBe('Ritzel'); expect(top.normal[2]).toBeGreaterThan(0.9);
    const plate = pick(stage.pickScene(0, null), rel(stage, [80, 50, 500]), [0, 0, -1])!;
    expect(nameOf(stage, plate)).toBe('Grundplatte'); expect(plate.point[2] + stage.model.origin[2]).toBeCloseTo(12, 2); expect(plate.distance).toBeCloseTo(488, 2); expect(plate.normal[2]).toBeCloseTo(1, 6);
  });
  it('geht durch Bohrungen hindurch und trifft Referenzgeometrie nur auf Wunsch', () => {
    const through = rel(stage, [96, 0, 500]);
    expect(pick(stage.pickScene(0, null), through, [0, 0, -1])).toBeNull();
    expect(nameOf(stage, pick(stage.pickScene(0, null), through, [0, 0, -1], true))).toBe('Bauraum');
  });
  it('trifft im Schnitt die Deckfläche und dahinter liegende Teile, nie Abgeschnittenes', () => {
    const cut = Float32Array.from([0, -1, 0, 0 + stage.model.origin[1]]), scene = stage.pickScene(0, cut);                          // sichtbar bleibt y > 0
    const shaft = pick(scene, rel(stage, [30, -500, 58]), [0, 1, 0])!;
    expect(nameOf(stage, shaft)).toBe('Welle'); expect(shaft.triangle).toBe(-1); expect(shaft.point[1] + stage.model.origin[1]).toBeCloseTo(0, 6); expect(shaft.normal).toEqual([0, -1, 0]);
    const below = pick(scene, rel(stage, [30, -500, 30]), [0, 1, 0]);                                                               // unter der Welle ist Luft
    expect(below).toBeNull();
    expect(nameOf(stage, pick(stage.pickScene(0, null), rel(stage, [96, -500, 6]), [0, 1, 0]))).toBe('Grundplatte');
  });
  it('folgt der Explosion', () => {
    const n = node('Grundplatte'), b = stage.model.burst.subarray(n * 3, n * 3 + 3), f = 1.5, hit = pick(stage.pickScene(f, null), rel(stage, [80 + b[0]! * f, 50 + b[1]! * f, -500]), [0, 0, 1])!;
    expect(nameOf(stage, hit)).toBe('Grundplatte'); expect(hit.point[2] + stage.model.origin[2]).toBeCloseTo(b[2]! * f, 1);
  });
  it('rechnet auch gespiegelte und gedrehte Teile richtig zurück', async () => {
    const mirrored: Item = { name: 'Spiegel', children: [{ name: 'A', solid: 'p', at: [-1, 0, 0, 50, 0, 1, 0, 0, 0, 0, 1, 0] }, { name: 'B', solid: 'p', at: at(0, 0, 40, 'x', 30) }] };
    const m = await stageOf(await sample(mirrored, { p: plate([[0, 0], [30, 0], [0, 20]], [{ x: 6, y: 6, r: 2 }], 5) }));
    const a = pick(m.pickScene(0, null), rel(m, [45, 2, 100]), [0, 0, -1])!;
    expect(nameOf(m, a)).toBe('A'); expect(a.normal[2]).toBeCloseTo(1, 6);
    const inverse = inverseOf(m.parts, a.part, m.frames, 0), p = [0, 1, 2].map(r => inverse[r * 4]! * a.point[0] + inverse[r * 4 + 1]! * a.point[1] + inverse[r * 4 + 2]! * a.point[2] + inverse[r * 4 + 3]!);
    expect(p[0]).toBeCloseTo(5, 3); expect(p[1]).toBeCloseTo(2, 3); expect(p[2]).toBeCloseTo(5, 3);
  });
  it('findet in 10.000 Teilen immer das richtige und braucht weit unter 50 ms', async () => {
    const side = 22, solids = { a: box(20, 20, 20), b: ring(6, 11, 14), c: plate([[-12, -8], [12, -8], [12, 8], [-12, 8]], [{ x: 0, y: 0, r: 5 }], 6) }, keys = ['a', 'b', 'c'];
    const children = Array.from({ length: 10_000 }, (_, i): Item => ({ name: `T${i}`, solid: keys[i % 3]!, at: at((i % side) * 30, (Math.floor(i / side) % side) * 30, Math.floor(i / side / side) * 30, 'z', i * 7) }));
    const big = await stageOf(await sample({ name: 'Test', children }, solids)), scene = big.pickScene(0, null), inverse = new Float64Array(12), times: number[] = []; let hits = 0;
    let seed = 1; const random = (): number => (seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) + 0x9e3779b9 | 0, (seed >>> 0) / 2 ** 32);
    for (let k = 0; k < 200; k++) {
      const origin: Vec3 = [(random() - 0.5) * 2000, (random() - 0.5) * 2000, 1500], to: Vec3 = [(random() - 0.5) * 600, (random() - 0.5) * 600, (random() - 0.5) * 500], d: Vec3 = [to[0] - origin[0], to[1] - origin[1], to[2] - origin[2]], l = Math.hypot(...d), direction: Vec3 = [d[0] / l, d[1] / l, d[2] / l];
      const t = performance.now(), hit = pick(scene, origin, direction); times.push(performance.now() - t);
      // Gegenprobe ohne jede Abkürzung: jedes Dreieck jedes Teils
      let best = Infinity, part = -1;
      if (k < 12) {
        for (let i = 0; i < big.parts.count; i++) {
          const q = inverseOf(big.parts, i, big.frames, 0, inverse), { positions: P, indices: I } = big.solids[big.parts.shape[i]!]!.solid, at3 = (r: number, w: number, v: Vec3): number => q[r * 4]! * v[0] + q[r * 4 + 1]! * v[1] + q[r * 4 + 2]! * v[2] + w * q[r * 4 + 3]!, o = [0, 1, 2].map(r => at3(r, 1, origin)), e = [0, 1, 2].map(r => at3(r, 0, direction));
          for (let j = 0; j < I.length; j += 3) {
            const a = I[j]! * 3, b = I[j + 1]! * 3, c = I[j + 2]! * 3, u = [0, 1, 2].map(r => P[b + r]! - P[a + r]!), v = [0, 1, 2].map(r => P[c + r]! - P[a + r]!), h = [e[1]! * v[2]! - e[2]! * v[1]!, e[2]! * v[0]! - e[0]! * v[2]!, e[0]! * v[1]! - e[1]! * v[0]!], det = u[0]! * h[0]! + u[1]! * h[1]! + u[2]! * h[2]!;
            if (det === 0) continue;
            const w = [0, 1, 2].map(r => o[r]! - P[a + r]!), x = (w[0]! * h[0]! + w[1]! * h[1]! + w[2]! * h[2]!) / det; if (x < 0 || x > 1) continue;
            const g = [w[1]! * u[2]! - w[2]! * u[1]!, w[2]! * u[0]! - w[0]! * u[2]!, w[0]! * u[1]! - w[1]! * u[0]!], y = (e[0]! * g[0]! + e[1]! * g[1]! + e[2]! * g[2]!) / det; if (y < 0 || x + y > 1) continue;
            const z = (v[0]! * g[0]! + v[1]! * g[1]! + v[2]! * g[2]!) / det; if (z > 0 && z < best) { best = z; part = i; }
          }
        }
        expect(hit?.part ?? -1).toBe(part); if (hit) expect(hit.distance).toBeCloseTo(best, 3);
      }
      if (hit) hits++;
    }
    times.sort((a, b) => a - b); console.log(`Auswahl in 10.000 Teilen: Median ${times[100]!.toFixed(2)} ms, langsamster von 200 ${times[199]!.toFixed(2)} ms, ${hits} Treffer`);
    expect(hits).toBeGreaterThan(150); expect(times[190]!).toBeLessThan(50);
  });
});

describe('Kamera', () => {
  const orbit = (): Orbit => { const o = new Orbit(); o.width = 800; o.height = 500; o.radius = 100; o.set({ ...HOME, distance: 500, target: [10, 20, 30] }); return o; };
  const near = (a: ArrayLike<number>, b: ArrayLike<number>, digits = 6): void => { for (let k = 0; k < b.length; k++) expect(a[k]!).toBeCloseTo(b[k]!, digits); };
  it('hält beim Drehen den gegriffenen Punkt fest', () => {
    const o = orbit(), p: Vec3 = [40, -10, 50], before = o.project(p); o.rotate(0.7, -0.3, p); const after = o.project(p);
    near([after.x, after.y, after.depth], [before.x, before.y, before.depth]);
    expect(o.eye.up[2]).toBeGreaterThan(0);
  });
  it('hält beim Zoomen den Punkt unter dem Zeiger fest', () => { const o = orbit(), p: Vec3 = [40, -10, 50], before = o.project(p); o.zoom(0.4, p); const after = o.project(p); near([after.x, after.y], [before.x, before.y]); expect(after.depth).toBeCloseTo(before.depth * 0.4, 6); });
  it('schiebt genau so weit wie der Zeiger', () => { const o = orbit(), p: Vec3 = [40, -10, 50], before = o.project(p); o.pan(37, -21, before.depth); const after = o.project(p); near([after.x - before.x, after.y - before.y], [37, -21]); });
  it('kippt nie über Kopf und kommt nie durch das Ziel hindurch', () => { const o = orbit(); o.rotate(0, 9); expect(o.pose.pitch).toBeCloseTo(Math.PI / 2, 9); o.rotate(0, -9); expect(o.pose.pitch).toBeCloseTo(-Math.PI / 2, 9); o.zoom(1e-9); expect(o.pose.distance).toBeGreaterThan(0); });
  it('gibt jede Kamera unverändert zurück, auch senkrecht von oben und unten', () => {
    const o = orbit();
    for (const pose of [{ yaw: 1, pitch: 0.3 }, { yaw: -2.5, pitch: Math.PI / 2 }, { yaw: 0.4, pitch: -Math.PI / 2 }]) { o.set({ ...pose, distance: 77, target: [1, 2, 3] }); const e = o.eye, back = o.poseOf(e); o.set(back); near(o.eye.position, e.position); near(o.eye.up, e.up); near(o.eye.target, e.target); }
  });
  it('passt ein Teil so ein, dass alle Ecken im Bild sind und es das Bild gut füllt', () => {
    const o = orbit(), lo: Vec3 = [-30, -80, 5], hi: Vec3 = [90, 20, 40];
    for (const yaw of [0, 1, 2.5]) for (const pitch of [-1, 0, 0.6, 1.5]) {
      o.set(o.fitting(lo, hi, { yaw, pitch })); let wide = 0;
      for (let k = 0; k < 8; k++) { const p = o.project([k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]]); wide = Math.max(wide, Math.abs(p.x / 400 - 1), Math.abs(p.y / 250 - 1)); }
      expect(wide).toBeLessThan(1); expect(wide).toBeGreaterThan(0.85);
    }
  });
  it('fliegt auf dem kürzeren Weg und kommt genau an', () => {
    const o = orbit(); o.set({ yaw: 3, pitch: 0, distance: 10, target: [0, 0, 0] }); o.fly({ yaw: -3, pitch: 0.5, distance: 20, target: [1, 1, 1] }, 1000, 300);
    o.step(1150, 16); expect(Math.abs(o.pose.yaw)).toBeGreaterThan(3); while (o.step(1300, 16)) { /* bis zum Ende */ }
    near(basisOf(o.pose).back, basisOf({ yaw: -3, pitch: 0.5 }).back); expect(o.moving).toBe(false);
  });
  it('rollt nach dem Mausrad aus und bleibt dann stehen', () => { const o = orbit(); o.wheel(-0.4, [0, 0, 0]); let n = 0; while (o.step(n * 16, 16) && n < 200) n++; expect(n).toBeLessThan(40); expect(o.pose.distance).toBeLessThan(500); expect(o.moving).toBe(false); });
});

describe('Zustände', () => {
  const flagsOf = (name: string): number => stage.parts.flags[stage.model.from[node(name)]!]!, colorOf = (name: string): number[] => Array.from(stage.parts.color.subarray(stage.model.from[node(name)]! * 4, stage.model.from[node(name)]! * 4 + 4));
  const apply = (): boolean => stage.state.apply(stage.parts, LOOK);
  it('zeigt Referenzgeometrie durchscheinend', () => { expect(flagsOf('Bauraum') & GHOST).toBe(GHOST); expect(flagsOf('Welle') & GHOST).toBe(0); });
  it('wählt mit einer Baugruppe alle ihre Teile', () => {
    stage.state.select([node('Kugellager')]); expect(apply()).toBe(false);
    const n = node('Kugellager'), chosen = Array.from(stage.parts.flags).filter(f => f & SELECTED).length; expect(chosen).toBe(11); expect(stage.model.to[n]! - stage.model.from[n]!).toBe(11);
    expect(colorOf('Außenring')).toEqual([10, 92, 255, 0]);
    stage.state.select([]); apply(); expect(colorOf('Außenring')).toEqual([0xb9, 0xbe, 0xc6, 255]);
  });
  it('blendet aus, isoliert und stellt einzeln wieder her', () => {
    stage.state.show([node('Lagerung links')], false); expect(apply()).toBe(true); expect(flagsOf('Kugellager') & HIDDEN).toBe(HIDDEN); expect(flagsOf('Welle') & HIDDEN).toBe(0);
    stage.state.isolate([node('Welle')]); apply(); expect(flagsOf('Welle') & GHOST).toBe(0); expect(flagsOf('Zahnrad') & GHOST).toBe(GHOST);
    stage.state.isolate(null); apply(); expect(flagsOf('Zahnrad') & GHOST).toBe(0); expect(flagsOf('Kugellager') & HIDDEN).toBe(HIDDEN);
    stage.state.show('all', true); apply(); expect(flagsOf('Kugellager') & HIDDEN).toBe(0); expect(flagsOf('Bauraum') & GHOST).toBe(GHOST);
  });
  it('färbt ein: Die Farbe tief in der Struktur gewinnt, der Rest wird neutral', () => {
    stage.state.colorize(new Map([[node('Lagerung links'), '#ff0000'], [node('Lagerbock'), '#00ff00']])); apply();
    expect(colorOf('Lagerbock').slice(0, 3)).toEqual([0, 255, 0]); expect(colorOf('Außenring').slice(0, 3)).toEqual([255, 0, 0]); expect(colorOf('Welle').slice(0, 3)).toEqual([200, 200, 200]);
    stage.state.colorize(null); apply(); expect(colorOf('Lagerbock').slice(0, 3)).toEqual([0x2f, 0x6f, 0xdd]);
  });
  it('hebt hervor, ohne die Auswahl zu ändern', () => {
    expect(stage.state.hover(node('Zahnrad'))).toBe(true); expect(stage.state.hover(node('Zahnrad'))).toBe(false); expect(apply()).toBe(false); expect(colorOf('Zahnrad')[3]).toBeLessThan(255);
    stage.state.hover(null); apply(); expect(colorOf('Zahnrad')).toEqual([0xd9, 0xa4, 0x41, 255]);
  });
});

describe('Vergleich zweier Stände', () => {
  it('findet neue, entfallene, verschobene und geänderte Teile und nichts sonst', async () => {
    const d = drive(), right = d.root.children![2]!, drivetrain = d.root.children![3]!;
    right.children = right.children!.filter(c => c.name !== 'Schraube 2');                                                           // entfallen
    drivetrain.children![1]!.at = at(0, 0, -8);                                                                                      // 2 mm verschoben
    d.root.children!.push({ name: 'Passfeder', solid: 'feder', at: at(0, 0, 90) }); d.solids['feder'] = box(6, 20, 6);               // neu
    const old = await sample(d.root, d.solids);
    const x = compareScenes(old.scene, s.scene), names = (scene: Sample, list: number[]): string[] => list.map(i => scene.scene.nodes.name[i]!);
    expect(names(old, x.added)).toEqual(['Passfeder']); expect(names(s, x.removed)).toEqual(['Schraube 2']); expect(names(old, x.moved.map(m => m.node))).toEqual(['Zahnrad']); expect(x.moved[0]!.distance).toBeCloseTo(2, 6); expect(x.changed).toEqual([]);
    expect(x.same + x.added.length + x.moved.length).toBe(old.scene.nodes.shape.filter(k => k >= 0).length);

    // Auf der Bühne liegen beide Stände übereinander: Die fehlende Schraube kommt dazu, das Zahnrad doppelt.
    const now = await stageOf(old), n = now.parts.count, result = now.compare(s.scene)!;
    expect(now.parts.count).toBe(n + 2); expect(result.missing).toEqual([]); expect(now.nodeOf(n)).toBeNull();
    now.state.apply(now.parts, LOOK);
    expect(Array.from(now.parts.color.subarray(n * 4, n * 4 + 3))).toEqual([220, 40, 40]); expect(now.parts.flags[n + 1]! & GHOST).toBe(GHOST); expect(now.parts.flags[0]! & GHOST).toBe(GHOST);
    now.compare(null); now.state.apply(now.parts, LOOK); expect(now.parts.count).toBe(n); expect(now.parts.flags[0]! & GHOST).toBe(0);
  });
});
