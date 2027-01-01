// Kennung einer Form: gleiche Form in einer neuen Datei bekommt dieselbe Kennung und wird nur einmal gespeichert und aufbereitet.
import type { RawShape } from './types.ts';

const hex = (data: ArrayBuffer) => Array.from(new Uint8Array(data), b => b.toString(16).padStart(2, '0')).join('');
export const sha256 = async (bytes: Uint8Array): Promise<string> => hex(await crypto.subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>));

const relative = (v: number) => v === 0 ? 0 : Number(v.toPrecision(5)), steps = (v: number, scale: number) => Math.round(v / scale * 1e5) + 0;
/** Zahlen auf fünf Stellen, bezogen auf die Größe des Teils. Rechenrauschen zwischen zwei Exporten verschwindet darin. */
export async function shapeHash(s: RawShape): Promise<string> {
  const b = s.bbox, size = Math.max(b[3]! - b[0]!, b[4]! - b[1]!, b[5]! - b[2]!, 1e-6), far = Math.max(size, ...s.centroid.map(Math.abs));
  // Der Hüllquader eines vernetzten Bogens schwankt mit der Vernetzung. Bei exakten Formen sagen Schwerpunkt und Momente genug.
  return sha256(new TextEncoder().encode(JSON.stringify([s.exact ? 'exakt' : 'netz', s.volume === null ? null : relative(s.volume), relative(s.area), s.centroid.map(v => steps(v, far)), s.exact ? [] : b.map(v => steps(v, far)), s.print.map(v => Number.isInteger(v) ? v : steps(v, 1))])));
}
