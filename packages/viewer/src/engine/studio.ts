// Vorberechnetes Licht: Für jede Flächenrichtung aus Sicht der Kamera steht fest, wie hell sie ist und was sie spiegelt.
// Rot = Streulicht, Grün = weicher Glanz, Blau = Randlicht. Das Licht wandert mit der Kamera, wie in CAD-Programmen üblich.
import { normalize, type Vec3 } from './math.ts';

interface Light { direction: Vec3; diffuse: number; gloss: number; sharp: number }
const LIGHTS: Light[] = [
  { direction: normalize([-0.45, 0.75, 0.62]), diffuse: 0.62, gloss: 1.15, sharp: 14 },
  { direction: normalize([0.85, 0.25, 0.45]), diffuse: 0.2, gloss: 0.45, sharp: 8 },
  { direction: normalize([0.1, 0.95, -0.35]), diffuse: 0.16, gloss: 0.8, sharp: 10 },
  { direction: normalize([-0.9, -0.15, 0.2]), diffuse: 0.08, gloss: 0.22, sharp: 6 },
];
export const STUDIO_SIZE = 128;
export function studioTable(size = STUDIO_SIZE): Uint8Array {
  const out = new Uint8Array(size * size * 4), step = (a: number, b: number, x: number): number => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let x = ((i + 0.5) / size - 0.5) / 0.49, y = ((j + 0.5) / size - 0.5) / 0.49;
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    const z = Math.sqrt(Math.max(0, 1 - x * x - y * y)), rx = 2 * z * x, ry = 2 * z * y, rz = 2 * z * z - 1;
    let diffuse = 0.2 + 0.13 * (y * 0.5 + 0.5), gloss = 0.1 + 0.42 * step(-0.25, 0.75, ry) + 0.1 * step(0.1, -0.6, ry);
    for (const { direction: d, diffuse: a, gloss: g, sharp } of LIGHTS) {
      diffuse += a * Math.max(0, (d[0] * x + d[1] * y + d[2] * z + 0.18) / 1.18);
      gloss += g * Math.exp(sharp * (d[0] * rx + d[1] * ry + d[2] * rz - 1));
    }
    const rim = (1 - z) ** 4, o = (j * size + i) * 4;
    out[o] = Math.min(255, diffuse / 2 * 255); out[o + 1] = Math.min(255, gloss * (1 + 0.8 * rim) / 2.4 * 255); out[o + 2] = Math.min(255, rim * 255); out[o + 3] = 255;
  }
  return out;
}
