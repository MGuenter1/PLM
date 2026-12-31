// 3D-Beispieldaten vom Datenträger, für Server, Skripte und Tests. Die Vorschau holt sie über das Netz.
import { readFile } from 'node:fs/promises';
import type { AssetIndex, Assets } from './assets.ts';

const at = (file: string) => new URL(`../assets/${file}`, import.meta.url);
export async function diskAssets(): Promise<Assets> {
  return { index: JSON.parse(await readFile(at('index.json'), 'utf8')) as AssetIndex, read: async file => new Uint8Array(await readFile(at(file))) };
}
