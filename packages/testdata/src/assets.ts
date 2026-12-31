import type { Static } from '@sinclair/typebox';
import type { Shape } from '@plm/contracts';

/** Eine Form des Beispielgetriebes, einmal erzeugt von `scripts/sg200-assets.ts` */
export interface ShapeInfo extends Omit<Static<typeof Shape>, 'geometryId'> { key: string; hash: string; volume: number; area: number; centroid: number[]; thumbnail: string }
export interface AssetIndex { shapes: ShapeInfo[]; packs: { level: 0 | 1 | 2; file: string; sha256: string; bytes: number }[]; files: { file: string; sha256: string; bytes: number; media: string }[] }
/** Wie ein Umfeld die Beispieldateien liest: Server und Tests vom Datenträger, die Vorschau über das Netz */
export interface Assets { index: AssetIndex; read(file: string): Promise<Uint8Array> }
