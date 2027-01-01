// Beschriftung über dem Bild: Kommentarpunkte als Knöpfe, Maße als Linien mit Zahl. Liegt als eigene Ebene über der Zeichenfläche.
import type { Vec3 } from '../engine/math.ts';

export interface Marker { id: number; label: string; at: Vec3 }
export interface Figure {
  /** Linienzüge in Szenenlage */
  lines: Vec3[][];
  dots?: Vec3[];
  label?: { at: Vec3; text: string };
  /** Vorschau unter dem Zeiger, erster Griff oder fertiges Maß */
  kind: 'hover' | 'first' | 'result';
}
export type Project = (p: Vec3) => { x: number; y: number; depth: number };
const SVG = 'http://www.w3.org/2000/svg';
const STYLE = `
.plm3d{position:absolute;overflow:hidden;pointer-events:none;font:500 12px/1.35 system-ui,sans-serif;--ink:#14171c;--paper:#fff;--accent:#0a4fe6}
.plm3d[data-theme=dark]{--ink:#f2f4f7;--paper:#14171c;--accent:#7ea6ff}
.plm3d svg{position:absolute;inset:0;width:100%;height:100%;overflow:hidden}
.plm3d path{fill:none;stroke-linecap:round;stroke-linejoin:round}
.plm3d .halo{stroke:var(--paper);stroke-width:5;opacity:.85}.plm3d .line{stroke:var(--ink);stroke-width:1.75}
.plm3d .hover .line,.plm3d .first .line{stroke:var(--accent);stroke-width:2.5}
.plm3d circle{fill:var(--ink);stroke:var(--paper);stroke-width:1.5}.plm3d .hover circle,.plm3d .first circle{fill:var(--accent)}
.plm3d output{position:absolute;left:0;top:0;white-space:nowrap;padding:3px 8px;border-radius:6px;background:var(--ink);color:var(--paper);font-variant-numeric:tabular-nums}
.plm3d output.hover{background:var(--paper);color:var(--ink);box-shadow:0 0 0 1px color-mix(in srgb,var(--ink) 18%,transparent)}
.plm3d button{position:absolute;left:0;top:0;min-width:24px;height:24px;margin:0;padding:0 7px;border:2px solid var(--paper);border-radius:12px 12px 12px 2px;background:var(--accent);color:var(--paper);font:600 12px/1 system-ui,sans-serif;cursor:pointer;pointer-events:auto;box-shadow:0 1px 4px rgb(0 0 0/.3);transition:opacity .15s}
.plm3d button.behind{opacity:.4}.plm3d button:hover,.plm3d button:focus-visible{opacity:1;outline:2px solid var(--ink);outline-offset:1px}`;

const styled = new WeakSet<Document>();
export class Overlay {
  readonly root: HTMLDivElement;
  readonly #svg: SVGSVGElement; readonly #onMarker: (id: number) => void;
  #markers: { item: Marker; button: HTMLButtonElement }[] = []; #figures: { figure: Figure; group: SVGGElement; halo: SVGPathElement; line: SVGPathElement; dots: SVGCircleElement[]; label: HTMLOutputElement | null }[] = [];

  constructor(canvas: HTMLCanvasElement, onMarker: (id: number) => void) {
    const doc = canvas.ownerDocument; this.#onMarker = onMarker;
    this.root = doc.createElement('div'); this.root.className = 'plm3d'; this.#svg = doc.createElementNS(SVG, 'svg'); this.#svg.setAttribute('aria-hidden', 'true');
    this.root.append(this.#svg); canvas.after(this.root);
    // Als übernommenes Stylesheet: So stört auch eine strenge Sicherheitsregel gegen eingebettete Stile nicht.
    if (!styled.has(doc)) { const sheet = new (doc.defaultView ?? window).CSSStyleSheet(); sheet.replaceSync(STYLE); doc.adoptedStyleSheets = [...doc.adoptedStyleSheets, sheet]; styled.add(doc); }
  }
  /** Legt die Ebene genau über die Zeichenfläche. */
  place(canvas: HTMLCanvasElement): void { const s = this.root.style; s.left = `${canvas.offsetLeft + canvas.clientLeft}px`; s.top = `${canvas.offsetTop + canvas.clientTop}px`; s.width = `${canvas.clientWidth}px`; s.height = `${canvas.clientHeight}px`; }
  setTheme(theme: 'light' | 'dark'): void { this.root.dataset['theme'] = theme; }

  setMarkers(items: Marker[]): void {
    const old = new Map(this.#markers.map(m => [m.item.id, m.button]));
    this.#markers = items.map(item => {
      const button = old.get(item.id) ?? this.root.ownerDocument.createElement('button'); old.delete(item.id);
      button.type = 'button'; button.textContent = item.label; button.setAttribute('aria-label', item.label); button.onclick = () => this.#onMarker(item.id);
      if (!button.isConnected) this.root.append(button);
      return { item, button };
    });
    for (const b of old.values()) b.remove();
  }
  get markers(): readonly Marker[] { return this.#markers.map(m => m.item); }
  /** Punkte, die hinter dem Modell liegen, treten zurück. */
  setBehind(behind: (p: Vec3) => boolean): void { for (const m of this.#markers) m.button.classList.toggle('behind', behind(m.item.at)); }

  setFigures(figures: Figure[]): void {
    for (const f of this.#figures) { f.group.remove(); f.label?.remove(); }
    const doc = this.root.ownerDocument;
    this.#figures = figures.map(figure => {
      const group = doc.createElementNS(SVG, 'g'), halo = doc.createElementNS(SVG, 'path'), line = doc.createElementNS(SVG, 'path'), dots = (figure.dots ?? []).map(() => { const c = doc.createElementNS(SVG, 'circle'); c.setAttribute('r', '4'); return c; });
      group.setAttribute('class', figure.kind); halo.setAttribute('class', 'halo'); line.setAttribute('class', 'line'); group.append(halo, line, ...dots); this.#svg.append(group);
      let label: HTMLOutputElement | null = null;
      if (figure.label) { label = doc.createElement('output'); label.className = figure.kind; label.textContent = figure.label.text; this.root.append(label); }
      return { figure, group, halo, line, dots, label };
    });
  }
  /** Rückt alles an seinen Ort im Bild. */
  update(project: Project): void {
    for (const { item, button } of this.#markers) { const p = project(item.at); button.style.display = p.depth > 0 ? '' : 'none'; button.style.transform = `translate(${p.x.toFixed(1)}px,${(p.y - 24).toFixed(1)}px)`; }
    for (const { figure, halo, line, dots, label } of this.#figures) {
      const path = figure.lines.map(l => { let pen = 'M'; return l.map(q => { const p = project(q); if (p.depth <= 0) { pen = 'M'; return ''; } const s = `${pen}${p.x.toFixed(1)} ${p.y.toFixed(1)}`; pen = 'L'; return s; }).join(''); }).join('');
      halo.setAttribute('d', path); line.setAttribute('d', path);
      dots.forEach((c, i) => { const p = project(figure.dots![i]!); c.setAttribute('visibility', p.depth > 0 ? 'visible' : 'hidden'); c.setAttribute('cx', p.x.toFixed(1)); c.setAttribute('cy', p.y.toFixed(1)); });
      if (label) { const p = project(figure.label!.at); label.style.display = p.depth > 0 ? '' : 'none'; label.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px) translate(${figure.kind !== 'hover' ? '-50%,-50%' : `${p.x > this.root.clientWidth - 200 ? 'calc(-100% - 14px)' : '14px'},${p.y > this.root.clientHeight - 60 ? 'calc(-100% - 14px)' : '14px'}`})`; }
    }
  }
  dispose(): void { this.root.remove(); }
}
