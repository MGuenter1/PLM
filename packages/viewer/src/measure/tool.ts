// Das Messwerkzeug: zeigt unter dem Zeiger, was gefangen wird, sammelt einen oder zwei Griffe und liefert das Maß.
import type { Features } from '@plm/contracts';
import type { Measurement } from '@plm/core/runtime';
import type { Figure } from '../control/overlay.ts';
import { add, cross, normalize, scale, type Vec3 } from '../engine/math.ts';
import type { Stage } from '../scene/stage.ts';
import { evaluate, needsTwo, type Element, type Kind, type Result } from './elements.ts';
import { ShapeGeometry } from './geometry.ts';
import { hitNear, snap, type Probe } from './snap.ts';

const WORDS = {
  de: { point: 'Ecke', line: 'Kante', circle: 'Kreis', curve: 'Kurve', plane: 'Ebene', cylinder: 'Zylinder', cone: 'Kegel', sphere: 'Kugel', surface: 'Fläche' },
  en: { point: 'Vertex', line: 'Edge', circle: 'Circle', curve: 'Curve', plane: 'Plane', cylinder: 'Cylinder', cone: 'Cone', sphere: 'Sphere', surface: 'Surface' },
};
const language = (): 'de' | 'en' => (typeof document !== 'undefined' && document.documentElement.lang.startsWith('en') ? 'en' : 'de');
/** Zahl mit Einheit. Geschätztes trägt "≈" und weniger Stellen. */
export function format(value: number, unit: 'mm' | 'deg', exact: boolean, lang = language()): string {
  const digits = unit === 'deg' ? (exact ? 3 : 1) : exact ? 3 : value < 10 ? 2 : 1;
  return `${exact ? '' : '≈ '}${new Intl.NumberFormat(lang, { maximumFractionDigits: digits }).format(value)}${unit === 'mm' ? ' mm' : '°'}`;
}

export class MeasureTool {
  mode: Kind | null = null;
  figures: Figure[] = [];
  changed = false;
  #stage: Stage | null = null; #fetch: ((geometryId: number) => Promise<Features>) | null = null;
  readonly #shapes = new Map<number, { geometry: ShapeGeometry; ready: Promise<ShapeGeometry> }>();
  #hover: Element | null = null; #first: Element | null = null; #results: { figure: Figure }[] = []; #done: Measurement[] = []; #turn = 0; #explode = 0;
  /** meldet dem Viewer, dass etwas neu zu zeigen ist */
  notify: () => void = () => {};

  reset(stage: Stage, fetch: (geometryId: number) => Promise<Features>): void { this.#stage = stage; this.#fetch = fetch; this.#shapes.clear(); this.#clear(); }
  start(mode: Kind | null): void { this.mode = mode; this.#hover = this.#first = null; if (!mode) this.#results = []; this.#show(); }
  /** Esc: erst den begonnenen Griff verwerfen, dann die Maße. Liefert false, wenn nichts zu tun war. */
  cancel(): boolean { if (this.#first) { this.#first = null; this.#show(); return true; } if (this.#results.length) { this.#results = []; this.#show(); return true; } return false; }
  take(): Measurement[] { const d = this.#done; this.#done = []; return d; }
  #clear(): void { this.#hover = this.#first = null; this.#results = []; this.#done = []; this.#show(); }

  /** Flächen und Kanten einer Form. Exakte Merkmale kommen einmal vom Server, bis dahin hilft das Netz. */
  #shape(k: number): { geometry: ShapeGeometry; ready: Promise<ShapeGeometry> } {
    const stage = this.#stage!, solid = stage.solids[k] ?? null, mesh = stage.edges[k] ?? null, grid = stage.frames[k * 4]!, known = this.#shapes.get(k);
    if (known && known.geometry.solid === solid?.solid && known.geometry.mesh === mesh) return known;
    const make = (f: Features | null): ShapeGeometry => new ShapeGeometry(solid, mesh, f, grid), entry = { geometry: make(null), ready: Promise.resolve(null as unknown as ShapeGeometry) };
    entry.ready = stage.exact[k] && this.#fetch ? this.#fetch(stage.geometry[k]!).then(f => { entry.geometry = make(f); return entry.geometry; }, () => entry.geometry) : Promise.resolve(entry.geometry);
    this.#shapes.set(k, entry); return entry;
  }
  async #find(probe: Probe): Promise<Element | null> {
    const mode = this.mode, stage = this.#stage; if (!mode || !stage) return null;
    const hit = hitNear(probe); if (!hit) return null;
    const geometry = await this.#shape(stage.parts.shape[hit.part]!).ready;
    return mode === this.mode && stage === this.#stage ? snap(stage, geometry, hit, probe, mode) : null;
  }
  async hover(probe: Probe | null): Promise<void> {
    const turn = ++this.#turn, e = probe ? await this.#find(probe) : null;
    if (turn !== this.#turn || !this.mode || (!e && !this.#hover)) return;
    this.#explode = probe?.explode ?? this.#explode; this.#hover = e; this.#pixel = probe && e ? this.#millimetres(probe, e) : 1; this.#show();
  }
  async click(probe: Probe): Promise<Measurement | null> {
    this.#turn++; const e = await this.#find(probe), mode = this.mode;
    if (!e || !mode) return null;
    this.#explode = probe.explode; this.#pixel = this.#millimetres(probe, e);
    if (needsTwo(mode) && !this.#first) { this.#first = e; this.#hover = null; this.#show(); return null; }
    const a = needsTwo(mode) ? this.#first! : e, b = needsTwo(mode) ? e : null, r = evaluate(mode, a, b);
    this.#first = this.#hover = null;
    if (r) {
      const o = this.#stage!.model.origin, m: Measurement = { kind: mode, value: r.value, unit: r.unit, exact: r.exact, points: r.points.map(p => add(p, o)) };
      this.#results.push({ figure: this.#resultFigure(mode, r, a, b) }); this.#done.push(m); this.#show(); return m;
    }
    this.#show(); return null;
  }

  // ---------- Darstellung ----------
  #pixel = 1;
  #millimetres(probe: Probe, e: Element): number { const d = Math.hypot(...[0, 1, 2].map(k => e.at[k]! + e.shift[k]! - probe.ray.origin[k]!)); return d / probe.pixels; }
  #show(): void { this.figures = [...this.#results.map(r => r.figure), ...(this.#first ? [this.#outline(this.#first, 'first')] : []), ...(this.#hover ? [this.#outline(this.#hover, 'hover')] : [])]; this.changed = true; this.notify(); }
  #outline(e: Element, kind: 'hover' | 'first'): Figure {
    const move = (p: Vec3): Vec3 => add(p, e.shift), w = WORDS[language()][e.kind], lines: Vec3[][] = [], dots: Vec3[] = [], px = this.#pixel;
    const text = e.kind === 'line' ? `${w} ${format(e.length!, 'mm', e.exact)}` : e.radius !== undefined ? `${w} Ø ${format(e.radius * 2, 'mm', e.exact)}` : e.kind === 'curve' ? `${w} ${format(e.length!, 'mm', e.exact)}` : e.exact || e.kind === 'point' ? w : `≈ ${w}`;
    if (e.path.length) lines.push(e.path.map(move));
    if (e.kind === 'point') dots.push(move(e.point)); else if (e.kind === 'circle' || e.kind === 'sphere') dots.push(move(e.point));
    if (e.kind === 'plane' || e.kind === 'surface' || e.kind === 'cone') { if (e.direction && e.kind === 'plane') { const u = normalize(cross(e.direction, Math.abs(e.direction[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0])), v = cross(e.direction, u), s = 11 * px; lines.push(([[-1, -1], [1, -1], [1, 1], [-1, 1], [-1, -1]] as const).map(([i, j]) => move(add(e.at, add(scale(u, i * s), scale(v, j * s)))))); } else dots.push(move(e.at)); }
    if (e.kind === 'cylinder') lines.push(ringOf(e).map(move));
    return { kind, lines, dots, label: { at: move(e.at), text } };
  }
  #resultFigure(mode: Kind, r: Result, a: Element, b: Element | null): Figure {
    const points = r.points.map((p, i) => add(p, (r.owner[i] === 1 ? b! : a).shift)), mid = (p: Vec3, q: Vec3): Vec3 => scale(add(p, q), 0.5);
    if (mode === 'length') { const path = a.path.map(p => add(p, a.shift)), m = path.length % 2 ? path[(path.length - 1) / 2]! : mid(path[path.length / 2 - 1]!, path[path.length / 2]!); return { kind: 'result', lines: [path], dots: points, label: { at: m, text: format(r.value, 'mm', r.exact) } }; }
    if (mode === 'radius') return { kind: 'result', lines: [points, a.kind === 'cylinder' ? ringOf(a).map(p => add(p, a.shift)) : a.path.map(p => add(p, a.shift))], dots: points, label: { at: mid(points[0]!, points[1]!), text: `R ${format(r.value, 'mm', r.exact)} · Ø ${format(r.value * 2, 'mm', r.exact)}` } };
    if (mode === 'angle') return { kind: 'result', lines: [points, ...[a, b!].filter(e => e.path.length).map(e => e.path.map(p => add(p, e.shift)))], dots: points, label: { at: mid(points[0]!, points[1]!), text: format(r.value, 'deg', r.exact) } };
    return { kind: 'result', lines: [points], dots: points, label: { at: mid(points[0]!, points[1]!), text: format(r.value, 'mm', r.exact) } };
  }
}
/** Kreis um einen Zylinder in Höhe des Zeigers */
function ringOf(e: Element): Vec3[] {
  const n = e.direction!, h = add(e.point, scale(n, n[0] * (e.at[0] - e.point[0]) + n[1] * (e.at[1] - e.point[1]) + n[2] * (e.at[2] - e.point[2]))), u = normalize([e.at[0] - h[0], e.at[1] - h[1], e.at[2] - h[2]]), v = cross(n, u);
  return Array.from({ length: 49 }, (_, k) => { const a = k / 48 * 2 * Math.PI; return add(h, add(scale(u, Math.cos(a) * e.radius!), scale(v, Math.sin(a) * e.radius!))); });
}
