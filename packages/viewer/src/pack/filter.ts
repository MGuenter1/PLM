import { readGlb } from '../load/glb.ts';
import { writeGlb } from './build.ts';
import { MeshoptEncoder } from 'meshoptimizer/encoder';

/** Nimmt Formen aus einem Anzeigepaket heraus. Die übrigen behalten ihre Stelle, deshalb passt die Szene weiter dazu. */
export async function withoutShapes(data: ArrayBuffer, hidden: readonly number[]): Promise<Uint8Array<ArrayBuffer>> {
  await MeshoptEncoder.ready;
  const drop = new Set(hidden);
  return writeGlb(await readGlb(data, name => !drop.has(Number(/^\d+(?=:)/.exec(name)?.[0] ?? -1))));
}
