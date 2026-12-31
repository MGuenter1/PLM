// Was der Benutzer am Modell eingestellt hat: ausgeblendet, isoliert, durchscheinend, gewählt, eingefärbt.
// Daraus entstehen je Teil ein Zustand und eine Farbe. Alles ist unabhängig voneinander und lässt sich einzeln zurücknehmen.
import type { NodeKey } from '@plm/core/runtime';
import { GHOST, HIDDEN, HOVERED, SELECTED, type PartTable } from '../engine/parts.ts';
import { parseColor, type SceneModel } from './model.ts';

type Rgb = readonly [number, number, number];
export interface Palette { select: Rgb; /** Teile ohne Farbe beim Einfärben, Unverändertes beim Vergleichen */ neutral: Rgb; added: Rgb; removed: Rgb; moved: Rgb }
/** Ergebnis eines Vergleichs je Teil */
export const SAME = 0, ADDED = 1, REMOVED = 2, MOVED = 3, BEFORE = 4;           // BEFORE = frühere Lage eines verschobenen Teils

export class PartState {
  readonly model: SceneModel; readonly count: number;
  readonly #hidden: Uint8Array; readonly #ghost: Uint8Array; readonly #selected: Uint8Array;
  #isolated: Uint8Array | null = null; #colors: ReadonlyMap<NodeKey, string> | null = null; #hover: NodeKey | null = null; #compare: Uint8Array | null = null;
  readonly #base: Uint8Array;
  selection: NodeKey[] = [];

  constructor(model: SceneModel) {
    const n = model.nodeOf.length, colors = model.colors();
    this.model = model; this.count = n; this.#hidden = new Uint8Array(n); this.#ghost = new Uint8Array(n); this.#selected = new Uint8Array(n); this.#base = new Uint8Array(n * 3);
    for (let p = 0; p < n; p++) this.#base.set(colors.subarray(model.nodeOf[p]! * 3, model.nodeOf[p]! * 3 + 3), p * 3);
    this.#mark(this.#ghost, model.scene.nodes.reference, 1);                     // Referenzgeometrie, zum Beispiel ein Bauraum
  }
  #mark(target: Uint8Array, nodes: Iterable<NodeKey>, value: number): void { for (const k of nodes) if (k >= 0 && k < this.model.count) target.fill(value, this.model.from[k], this.model.to[k]); }

  select(nodes: readonly NodeKey[]): void { this.selection = [...new Set(nodes)].filter(k => k >= 0 && k < this.model.count); this.#selected.fill(0); this.#mark(this.#selected, this.selection, 1); }
  /** Liefert true, wenn sich etwas ändert. */
  hover(node: NodeKey | null): boolean { if (node === this.#hover) return false; this.#hover = node; return true; }
  show(nodes: readonly NodeKey[] | 'all', visible: boolean): void { if (nodes === 'all') this.#hidden.fill(visible ? 0 : 1); else this.#mark(this.#hidden, nodes, visible ? 0 : 1); }
  isolate(nodes: readonly NodeKey[] | null): void { if (nodes) { this.#isolated ??= new Uint8Array(this.count); this.#isolated.fill(0); this.#mark(this.#isolated, nodes, 1); } else this.#isolated = null; }
  ghost(nodes: readonly NodeKey[], on: boolean): void { this.#mark(this.#ghost, nodes, on ? 1 : 0); }
  colorize(colors: ReadonlyMap<NodeKey, string> | null): void { this.#colors = colors; }
  compare(status: Uint8Array | null): void { this.#compare = status; }
  get isolated(): boolean { return this.#isolated !== null; }

  /** Schreibt Zustand und Farbe aller Teile. Liefert true, wenn sich geändert hat, was fest zu sehen ist. */
  apply(parts: PartTable, look: Palette): boolean {
    const { flags } = parts, { model } = this, status = this.#compare, own = this.#base, hover = this.#hover, h0 = hover === null ? 0 : model.from[hover] ?? 0, h1 = hover === null ? 0 : model.to[hover] ?? 0;
    let paint: Uint8Array | null = null, changed = false, regroup = false;
    if (this.#colors) {
      paint = new Uint8Array(this.count * 3); for (let p = 0; p < this.count; p++) paint.set(look.neutral, p * 3);
      // Eltern zuerst: Eine eigene Farbe tief in der Struktur gewinnt.
      for (const k of model.order) { const c = this.#colors.get(k), rgb = c === undefined ? null : parseColor(c); if (rgb) for (let p = model.from[k]!; p < model.to[k]!; p++) paint.set(rgb, p * 3); }
    }
    for (let p = 0; p < parts.count; p++) {
      const mine = p < this.count, s = status?.[p] ?? SAME, before = flags[p]!, selected = mine && this.#selected[p]! === 1, hovered = mine && p >= h0 && p < h1;
      const hidden = mine && this.#hidden[p]! === 1, faint = (mine && (this.#ghost[p]! === 1 || (this.#isolated !== null && this.#isolated[p]! === 0))) || (status !== null && (s === SAME || s === BEFORE));
      const next = (before & ~(HIDDEN | GHOST | SELECTED | HOVERED)) | (hidden ? HIDDEN : 0) | (faint ? GHOST : 0) | (selected ? SELECTED : 0) | (hovered ? HOVERED : 0);
      if (next !== before) { const d = next ^ before; if (d & (HIDDEN | GHOST)) changed = true; if (d & (HIDDEN | GHOST | SELECTED)) regroup = true; flags[p] = next; }
      const from: ArrayLike<number> = paint ?? own, c: Rgb = s === ADDED ? look.added : s === REMOVED ? look.removed : s === MOVED || s === BEFORE ? look.moved : mine && status === null ? [from[p * 3]!, from[p * 3 + 1]!, from[p * 3 + 2]!] : look.neutral;
      let r = c[0], g = c[1], b = c[2], a = 255;
      if (selected) { [r, g, b] = look.select; a = hovered ? 40 : 0; }
      else if (hovered) { r += (look.select[0] - r) * 0.45; g += (look.select[1] - g) * 0.45; b += (look.select[2] - b) * 0.45; a = 190; }
      const o = p * 4, C = parts.color;
      if (C[o] !== (r | 0) || C[o + 1] !== (g | 0) || C[o + 2] !== (b | 0) || C[o + 3] !== a) parts.setColor(p, r | 0, g | 0, b | 0, a);
    }
    if (regroup) parts.touchFlags();
    return changed;
  }
}
