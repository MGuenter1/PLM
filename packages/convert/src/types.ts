// Zwischenstand einer gelesenen 3D-Datei, für alle Formate gleich. Maße in mm, Z zeigt nach oben.
import type { Features, Label } from '@plm/contracts';
import type { RawModel, Unit } from '@plm/core/converted';

export type { Converted, ConvertOptions, Lod, RawChild, RawModel, ShapeResult, Step, Unit } from '@plm/core/converted';
export interface RawShape {
  /** null = kein geschlossener Körper */
  volume: number | null; area: number; centroid: number[]; bbox: number[]; exact: boolean; features: Features | null;
  positions: Float32Array; normals: Float32Array; indices: Uint32Array;
  /** Sichtbare Kanten als Streckenenden, Nummern beziehen sich auf `positions` */
  lines: Uint32Array;
  /** Weitere Kennzahlen für die Formkennung ohne Einheit, etwa zwischen -1 und 1. Ganze Zahlen zählen genau. */
  print: number[];
}
export interface RawFile { root: number; models: RawModel[]; shapes: (RawShape | null)[]; hasStructure: boolean; notes: Label[] }

export const UNIT_MM: Record<Unit, number> = { mm: 1, cm: 10, m: 1000, inch: 25.4 };
export interface SourceFile { name: string; format: string; bytes: Uint8Array }

/** Erwarteter Fehler beim Lesen. Der Text geht so an den Benutzer. */
export class FileError extends Error {
  readonly text: { de: string; en: string };
  readonly code: 'validation' | 'too_large' | 'unavailable';
  constructor(de: string, en: string, code: 'validation' | 'too_large' | 'unavailable' = 'validation') { super(de); this.name = 'FileError'; this.text = { de, en }; this.code = code; }
}
export const fileErrors = {
  empty: () => new FileError('Die Datei enthält keine 3D-Formen.', 'The file contains no 3D shapes.'),
  unreadable: (format: string) => new FileError(`Die Datei ließ sich nicht als ${format} lesen. Sie ist beschädigt oder hat ein anderes Format.`, `The file could not be read as ${format}. It is damaged or has a different format.`),
  tooLarge: () => new FileError('Die Datei ist für die Umwandlung zu groß. Bitte die Baugruppe in kleinere Dateien teilen.', 'The file is too large to convert. Please split the assembly into smaller files.', 'too_large'),
};
/** Mehr Einbauorte oder Dreiecke nimmt kein Leser an, sonst reicht eine kleine, bösartige Datei für den ganzen Speicher. */
export const LIMITS = { nodes: 250_000, triangles: 60_000_000, depth: 60 } as const;
