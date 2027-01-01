// Was die 3D-Aufbereitung liefert. Die Fachlogik kennt nur diese Form, nicht die Programme dahinter.
import type { Features, Label, Scene } from '@plm/contracts';

export interface RawChild { model: number; name: string; /** Kennung des Einbauorts in der Datei, leer = keine */ id: string; transform: number[]; color?: string }
export interface RawModel { name: string; /** Nummer des Produkts in der Datei, leer = keine */ number: string; /** eigenes Feld „Teilenummer“ aus Blender oder 3MF */ partNumber?: string; shape: number; color?: string; children: RawChild[] }
export interface Lod { level: 0 | 1 | 2; sha256: string; at: number; triangles: number; bytes: number; deviation: number }
/** Fertig aufbereitete Form. `ready` fehlt, wenn es sie schon gab: dann liegen Pakete und Bild bereits im Speicher. */
export interface ShapeResult { hash: string; volume: number | null; area: number; centroid: number[]; bbox: number[]; exact: boolean; ready?: { lods: Lod[]; thumbnail: string; features: Features | null } }
/** Dieselbe Form wie eine frühere der Datei, nur anders gelegen. `at` legt die frühere auf diese, 12 Zahlen zeilenweise. */
export interface Twin { shape: number; at: number[] }
export interface Converted { root: number; models: RawModel[]; shapes: (ShapeResult | null)[]; /** zu jeder Form ihr Vorbild, null = keins */ twins?: (Twin | null)[]; hasStructure: boolean; notes: Label[] }

export type Unit = 'mm' | 'cm' | 'm' | 'inch';
export type Step = 'read' | 'mesh' | 'prepare' | 'save';
export interface ConvertOptions {
  unit?: Unit;
  /** Welche dieser Formen gibt es schon? */
  known(hashes: string[]): Promise<ReadonlySet<string>>;
  save(bytes: Uint8Array, media: string): Promise<string>;
  progress(share: number, step: Step): Promise<void> | void;
}
export interface SourceInfo { name: string; format: string; size: number; sha256: string }
/** Liest eine Datei und legt Pakete und Bilder ab. Erwartete Fehler kommen als `ProblemError` mit verständlichem Text. */
export interface Converter {
  convert(file: SourceInfo, options: ConvertOptions): Promise<Converted>;
  /** Vorschaubild einer Baugruppe als PNG, null = nichts zu sehen */
  picture(scene: Scene, load: (sha256: string) => Promise<Uint8Array>): Promise<Uint8Array | null>;
}
