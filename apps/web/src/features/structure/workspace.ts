// Was alle drei Spalten des Arbeitsplatzes gemeinsam kennen: das Produkt, beide Strukturen, die eine Auswahl und der Zugang zum 3D-Modell.
import { createContext, use } from 'react';
import type { AlignmentTree, EbomTree, Output, Scene } from '@plm/contracts';
import type { Viewer } from '@plm/core/runtime';
import type { Edits } from './edits.ts';
import type { Forest, Links } from './forest.ts';

export const TABS = ['design', 'ebom', 'abgleich', 'vergleich'] as const;
export type TabKey = (typeof TABS)[number];
/** Eine Auswahl für Baum, 3D und Angaben. `ebom` ist eine Zeile (-1 = keine), `scene` sind Einbauorte im 3D-Modell, `row` eine Zeile des Abgleichs. */
export interface Selection { ebom: number; scene: readonly number[]; row?: string | undefined; /** Zeile im Vergleich */ compare?: number | undefined }
export const NOTHING: Selection = { ebom: -1, scene: [] };
/** Eine Baugruppe, deren Positionen man bearbeitet */
export interface Assembly { /** Zeile der EBOM, -1 = das Produkt selbst */ node: number; partId: number; revisionId: number; number: string; name: string; /** Status und Recht erlauben Änderungen */ open: boolean }

export interface Workspace {
  detail: Output<'partGet'>; rule: string; tree: EbomTree; scene: Scene | undefined; ebom: Forest; design: Forest | undefined; links: Links | undefined; alignment: AlignmentTree | undefined;
  tab: TabKey; openTab(tab: TabKey): void;
  selection: Selection; select(next: Selection): void;
  /** Auswahl aus einer Zeile der EBOM oder aus Einbauorten, die andere Seite ergänzt sich */
  pickLine(node: number): void; pickPlaces(nodes: readonly number[]): void;
  /** Treffer des Filters in beiden Strukturen, undefined ohne Filter */
  found: { revisions: ReadonlySet<number> } | undefined;
  assembly(node: number): Assembly; edits: Edits; mayDesign: boolean;
  viewer: Viewer | null; setViewer(viewer: Viewer | null): void;
}
const Context = createContext<Workspace | null>(null);
export const WorkspaceProvider = Context.Provider;
export function useWorkspace(): Workspace { const w = use(Context); if (!w) throw new Error('Arbeitsplatz fehlt'); return w; }
