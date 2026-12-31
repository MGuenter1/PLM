// Der Regler wird mit einer nachgebildeten Grafikkarte geprüft: Bildzeit = fester Anteil + Anteil je Bildpunkt + Anteil je Dreieck, gerundet auf den Bildschirmtakt.
import { describe, expect, it } from 'vitest';
import { Governor, LADDER, type Quality } from '../src/engine/governor.ts';
import { summarize } from '../src/engine/stats.ts';

interface Load { fixed: number; pixels: number; triangles: number }
const gpu = (l: Load, q: Quality): number => l.fixed + l.pixels * q.scale ** 2 + l.triangles * (2 / q.maxError) ** 0.7;
/** Lässt den Regler eine Zeit lang laufen und liefert die Bildzeiten. */
function play(g: Governor, load: Load, seconds: number, { hz = 60, timer = false, cpu = 0 } = {}): number[] {
  const out: number[] = [], tick = 1000 / hz;
  for (let t = 0; t < seconds * 1000;) { const work = gpu(load, g.quality), d = Math.max(1, Math.ceil(Math.max(work, cpu) / tick - 0.02)) * tick; out.push(d); t += d; g.frame(d, timer ? work : undefined); }
  return out;
}

describe.each([false, true])('Regler, Messwert der Grafikkarte bekannt: %s', timer => {
  it('lässt die volle Güte, wenn der Rechner sie schafft', () => {
    const g = new Governor(); play(g, { fixed: 3, pixels: 6, triangles: 3 }, 10, { timer });
    expect(g.level).toBe(0);
  });
  it.each([
    ['Bildpunkte', { fixed: 3, pixels: 24, triangles: 1 }], ['Dreiecke', { fixed: 2, pixels: 1, triangles: 24 }], ['beidem', { fixed: 4, pixels: 16, triangles: 14 }],
  ])('erreicht 60 Bilder je Sekunde bei Überlast durch %s', (_, load) => {
    const g = new Governor(); play(g, load, 5, { timer });
    const { fps, p95 } = summarize(play(g, load, 20, { timer }));
    expect(p95).toBeLessThanOrEqual(16.7); expect(fps).toBeGreaterThan(57);
    // Eine Stufe besser würde nicht reichen: Es bleibt keine Güte liegen.
    if (g.level > 0) expect(gpu(load, LADDER[g.level - 1]!)).toBeGreaterThan(16.7 * 0.74);
  });
  it('kommt nach kurzer Überlast zur vollen Güte zurück', () => {
    const g = new Governor(); play(g, { fixed: 3, pixels: 30, triangles: 3 }, 4, { timer });
    expect(g.level).toBeGreaterThan(0);
    play(g, { fixed: 3, pixels: 5, triangles: 2 }, 30, { timer });
    expect(g.level).toBe(0);
  });
  it('verschlechtert das Bild nicht, wenn es gar nicht an der Grafikkarte liegt', () => {
    const g = new Governor(), light = { fixed: 2, pixels: 2, triangles: 2 }; play(g, light, 6, { timer, cpu: 25 });
    expect(g.level).toBe(0);
    let coarse = 0, all = 0; for (let k = 0; k < 60; k++) { play(g, light, 1, { timer, cpu: 25 }); all++; if (g.level > 0) coarse++; }
    expect(coarse / all).toBeLessThan(0.15);
  });
  it('greift auch auf einem völlig überforderten Rechner', () => {
    const g = new Governor(), load = { fixed: 40, pixels: 500, triangles: 200 }; play(g, load, 8, { timer });
    expect(g.level).toBeGreaterThanOrEqual(LADDER.length - 2);
  });
  it('hält auf einem Bildschirm mit 120 Hz die 60 als Untergrenze', () => {
    const g = new Governor(); play(g, { fixed: 3, pixels: 7, triangles: 3 }, 5, { hz: 120, timer });
    expect(g.level).toBe(0);
    const h = new Governor(), load = { fixed: 3, pixels: 25, triangles: 2 }; play(h, load, 5, { hz: 120, timer });
    expect(summarize(play(h, load, 10, { hz: 120, timer })).p95).toBeLessThanOrEqual(16.7);
  });
});
it('übergeht eine einzelne Unterbrechung', () => {
  const g = new Governor(); for (let i = 0; i < 100; i++) g.frame(i === 50 ? 3000 : 16.7);
  expect(g.level).toBe(0);
});
