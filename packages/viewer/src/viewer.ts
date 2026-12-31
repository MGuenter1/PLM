// Der 3D-Viewer: verbindet Laden, Zeichnen, Kamera und Bedienung. Gezeichnet wird nur, wenn sich etwas ändert.
// In Bewegung hält der Regler die Bildrate, im Stand entsteht aus mehreren Aufnahmen ein ruhiges Bild in voller Güte.
import type { Features, Scene } from '@plm/contracts';
import type { Camera, CreateViewer, FrameStats, Measurement, NodeKey, Viewer, ViewerEvents } from '@plm/core/runtime';
import { attachInput } from './control/input.ts';
import { HOME, Orbit } from './control/orbit.ts';
import { Overlay } from './control/overlay.ts';
import { Engine, type FrameInfo, type Look, type Shade } from './engine/engine.ts';
import { gpuName, type GL } from './engine/gl.ts';
import { Governor } from './engine/governor.ts';
import { add, sub, type Vec3 } from './engine/math.ts';
import { OcclusionMap } from './engine/occlusion.ts';
import { ShapeTable, VertexStore } from './engine/shapes.ts';
import { PartTable } from './engine/parts.ts';
import { summarize } from './engine/stats.ts';
import { GpuTimer } from './engine/timer.ts';
import { Decoder, loadPacks, planPacks } from './load/loader.ts';
import { MeasureTool } from './measure/tool.ts';
import type { Probe } from './measure/snap.ts';
import { pick, type Hit } from './pick/ray.ts';
import { Stage } from './scene/stage.ts';
import { THEMES, type Theme } from './theme.ts';

type Io = { fetchPack(sha256: string): Promise<ArrayBuffer>; fetchFeatures(geometryId: number): Promise<Features> };
type Listeners = { [E in keyof ViewerEvents]?: Set<ViewerEvents[E]> };

const STORE = 'plm.3d.stufe', SHOTS = 24;
/** So lange nach der letzten Bewegung gilt das Bild noch als bewegt. */
const SETTLE = 90;
/** Erst ab so vielen Teilen lohnt es sich, Verdecktes zu suchen. */
const MANY = 400;

class View3D implements Viewer {
  readonly #canvas: HTMLCanvasElement; readonly #gl: GL; #engine: Engine; #timer: GpuTimer; readonly #orbit = new Orbit(); readonly #overlay: Overlay; readonly #governor: Governor; readonly #decoder = new Decoder(); readonly #tool = new MeasureTool();
  readonly #listeners: Listeners = {}; readonly #stop = new AbortController(); readonly #detach: () => void;
  #theme: Theme; #stage: Stage | null = null; #io: Io | null = null; #loading: AbortController | null = null; #comparing: AbortController | null = null; #other: Scene | null = null;
  #explode = 0; #planes: { normal: Vec3; offset: number }[] = []; #cuts: Float32Array | null = null; #placing = false; #markers: Parameters<Viewer['markers']>[0] = [];
  #frame = 0; #last = 0; #movingUntil = -1; #wasMoving = false; #resized = true; #fitted = true; #disposed = false; #lost = false;
  /** Was am Stand noch zu tun ist: ein ganzes Bild, dann Aufnahmen sammeln */
  #still: 'draw' | 'blend' | 'gather' | 'done' = 'draw'; #changed = true; #repaint = false; #busy = 0; #fence: WebGLSync | null = null;
  #hoverAt: { x: number; y: number } | null = null; #external: NodeKey | null = null; #hovered: NodeKey | null = null;
  readonly #calm: (() => void)[] = [];
  #deltas: number[] = []; #info: FrameInfo = { drawCalls: 0, triangles: 0, vertices: 0, parts: 0, width: 0, height: 0, listMs: 0, level: 0 }; #reported = 0;

  constructor(canvas: HTMLCanvasElement, { targetFps = 60, theme = 'light' }: NonNullable<Parameters<CreateViewer>[1]> = {}) {
    const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' });
    if (!gl) throw new Error('Dieser Browser oder diese Grafikkarte kann keine 3D-Ansicht zeigen (WebGL 2 fehlt).');
    this.#canvas = canvas; this.#gl = gl; this.#theme = THEMES[theme]; this.#governor = new Governor(targetFps, recall());
    this.#engine = new Engine(gl); this.#timer = new GpuTimer(gl); this.#engine.occlusion = new OcclusionMap(this.#engine);
    this.#overlay = new Overlay(canvas, id => this.#emit('marker', id)); this.#overlay.setTheme(theme);
    if (!canvas.hasAttribute('tabindex')) canvas.tabIndex = 0;
    canvas.style.touchAction = 'none';
    this.#detach = attachInput(canvas, this.#orbit, {
      hit: (x, y) => this.#pick(x, y)?.point ?? null, click: (x, y, more) => this.#click(x, y, more), double: (x, y) => this.#double(x, y),
      hover: (x, y) => { this.#hoverAt = { x, y }; this.#request(); }, leave: () => { this.#hoverAt = null; this.#hover(null); if (this.#tool.mode) void this.#tool.hover(null); }, key: k => this.#key(k), moved: () => { this.#fitted = false; this.#moved(); },
    });
    const signal = this.#stop.signal, observer = new ResizeObserver(() => { this.#resized = true; this.#request(); });
    observer.observe(canvas); signal.addEventListener('abort', () => observer.disconnect());
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); this.#lost = true; cancelAnimationFrame(this.#frame); this.#frame = 0; this.#loading?.abort(); this.#comparing?.abort(); }, { signal });
    canvas.addEventListener('webglcontextrestored', () => this.#restore(), { signal });
    this.#tool.notify = () => this.#request();
    this.#request();
  }

  // ---------- Laden ----------
  async load(scene: Scene, io: Io): Promise<void> {
    this.#loading?.abort(); this.#comparing?.abort(); this.#comparing = this.#other = null;
    const stage = new Stage(scene); this.#stage = stage; this.#io = io;
    this.#explode = 0; this.#planes = []; this.#cuts = null; this.#external = this.#hovered = null; this.#markers = []; this.#overlay.setMarkers([]); this.#tool.reset(stage, io.fetchFeatures);
    stage.state.apply(stage.parts, this.#theme.palette); this.#attach(); this.#orbit.set({ ...HOME, distance: 1, target: [0, 0, 0] }); this.#fitted = this.#resized = true; this.#redraw();
    await this.#fetch(stage, scene, stage.sizes(), k => k, this.#loading = new AbortController());
  }
  /** Übergibt Tabellen und Speicher an die Zeichnung. */
  #attach(): void { const s = this.#stage!; this.#engine.setScene(s.store, s.shapes, s.parts, s.sphere(this.#explode)); this.#orbit.center = this.#engine.sphere.center; this.#orbit.radius = this.#engine.sphere.radius; }
  async #fetch(stage: Stage, scene: Scene, size: ArrayLike<number>, shapeOf: (shape: number) => number, control: AbortController): Promise<void> {
    const plan = planPacks(scene, size, this.#budget() - stage.store.bytes), frames = new Float64Array(scene.shapes.length * 4), { signal } = control;
    for (let s = 0; s < scene.shapes.length; s++) if (size[s]! > 0) frames.set(stage.frames.subarray(shapeOf(s) * 4, shapeOf(s) * 4 + 4), s * 4);
    stage.store.reserve(plan.packs.reduce((n, p) => n + p.shapes.reduce((m, s) => m + (s < 0 ? 0 : scene.shapes[s]!.triangles[p.level]!), 0), 0) * 1.6 / 4096 + plan.packs.length);
    let arrived = (): void => {}; const waiting = { count: 0 };
    await loadPacks({
      plan, frames, decoder: this.#decoder, fetchPack: this.#io!.fetchPack, signal, onProgress: (loaded, total) => { if (!signal.aborted) this.#emit('progress', loaded, total); },
      onPack: d => { waiting.count++; stage.receive(d, () => { waiting.count--; this.#redraw(); if (!waiting.count) arrived(); }, shapeOf); this.#request(); },
    }).finally(async () => {
      if (signal.aborted) return;
      if (waiting.count) await new Promise<void>(done => { arrived = done; signal.addEventListener('abort', () => done(), { once: true }); this.#request(); });
      if (this.#loading === control) this.#loading = null;
      if (this.#comparing === control) this.#comparing = null;
      this.#engine.occlusion?.reset(stage.parts.count); this.#redraw();
    });
  }
  /** Grenze für den Grafikspeicher in Byte. Wie viel wirklich da ist, verrät der Browser nicht. */
  #budget(): number { const memory = (navigator as { deviceMemory?: number }).deviceMemory ?? 8, rows = this.#gl.getParameter(this.#gl.MAX_TEXTURE_SIZE) as number; return Math.min((memory <= 2 ? 128 : memory <= 4 ? 256 : 768) * 2 ** 20, rows * 4096 * 8 * 0.95); }
  /** Der Browser hatte die Grafikkarte entzogen und gibt sie zurück: alles neu aufbauen, Zustände bleiben. */
  #restore(): void {
    this.#lost = false; this.#fence = null; this.#engine = new Engine(this.#gl); this.#timer = new GpuTimer(this.#gl); this.#engine.occlusion = new OcclusionMap(this.#engine);
    const stage = this.#stage, other = this.#other;
    if (stage) {
      stage.forget(); stage.parts.dispose(this.#gl); this.#attach();
      void this.#fetch(stage, stage.model.scene, stage.sizes(), k => k, this.#loading = new AbortController()).then(() => { if (other) this.compare(other); }).catch(() => {});
    }
    this.#redraw();
  }

  // ---------- Zustände ----------
  select(nodes: NodeKey[]): void { this.#select(nodes, 'api'); }
  #select(nodes: NodeKey[], source: 'click' | 'api'): void { if (!this.#stage) return; this.#stage.state.select(nodes); this.#changedState(); this.#emit('select', [...this.#stage.state.selection], source); }
  highlight(node: NodeKey | null): void { this.#external = node; if (this.#stage?.state.hover(node ?? this.#hovered)) this.#changedState(); }
  #hover(node: NodeKey | null): void { if (node === this.#hovered) return; this.#hovered = node; if (this.#stage?.state.hover(node ?? this.#external)) this.#changedState(); this.#emit('hover', node); }
  show(nodes: NodeKey[] | 'all', visible: boolean): void { this.#stage?.state.show(nodes, visible); this.#changedState(); }
  isolate(nodes: NodeKey[] | null): void { this.#stage?.state.isolate(nodes); this.#changedState(); }
  ghost(nodes: NodeKey[], on: boolean): void { this.#stage?.state.ghost(nodes, on); this.#changedState(); }
  colorize(colors: Map<NodeKey, string> | null): void { this.#stage?.state.colorize(colors); this.#changedState(); }
  /** Übernimmt geänderte Zustände in die Tabelle der Teile. Auch vor jedem Klick, damit er nichts trifft, was gerade ausgeblendet wurde. */
  #applyState(): void {
    const stage = this.#stage; if (!this.#changed || !stage) return;
    this.#changed = false; this.#repaint = true;
    if (stage.state.apply(stage.parts, this.#theme.palette)) this.#engine.occlusion?.reset(stage.parts.count);
  }
  #changedState(): void { this.#changed = true; this.#request(); }

  section(planes: { normal: [number, number, number]; offset: number }[]): void {
    this.#planes = planes.map(({ normal, offset }) => { const l = Math.hypot(...normal) || 1; return { normal: [normal[0] / l, normal[1] / l, normal[2] / l], offset: offset / l }; });
    // Eine Spur tiefer schneiden: Liegt eine Fläche genau in der Ebene, ist damit entschieden, welches Teil dort zu sehen ist.
    const o = this.#stage?.model.origin ?? [0, 0, 0], hair = this.#engine.sphere.radius * 3e-5;
    this.#cuts = planes.length ? Float32Array.from(this.#planes.flatMap(({ normal: n, offset }) => [...n, offset - (n[0] * o[0] + n[1] * o[1] + n[2] * o[2]) - hair])) : null;
    this.#moved();
  }
  explode(factor: number): void {
    if (factor === this.#explode || !this.#stage) return;
    this.#explode = factor; this.#engine.sphere = this.#stage.sphere(factor); this.#orbit.center = this.#engine.sphere.center; this.#orbit.radius = this.#engine.sphere.radius;
    if (this.#fitted) this.#fit(null, false);
    this.#overlayItems(); this.#moved();
  }
  compare(other: Scene | null): void {
    const stage = this.#stage;
    this.#comparing?.abort(); this.#comparing = null; this.#other = other;
    if (!stage) return;
    const result = stage.compare(other); this.#attach(); this.#changedState();
    if (!result || !other || !result.missing.length) return;
    const size = new Float64Array(other.shapes.length), own = stage.sizes(); for (const s of result.missing) size[s] = own[result.shapeOf(s)]!;
    void this.#fetch(stage, other, size, result.shapeOf, this.#comparing = new AbortController()).catch(() => {});
  }

  // ---------- Kamera ----------
  fit(nodes?: NodeKey[]): void { this.#fit(nodes ?? null, true); this.#fitted = !nodes; }
  #fit(nodes: readonly NodeKey[] | null, animate: boolean): void {
    const box = this.#stage?.boxOf(nodes, this.#explode);
    if (!box) return;
    const pose = this.#orbit.fitting(box.lo, box.hi);
    if (animate && !calm()) this.#orbit.fly(pose, performance.now()); else this.#orbit.set(pose);
    this.#moved();
  }
  camera(): Camera { const e = this.#orbit.eye, o = this.#origin(); return { position: add(e.position, o), target: add(e.target, o), up: e.up, fov: e.fov }; }
  setCamera(c: Camera, animate = false): void {
    const o = this.#origin(), pose = this.#orbit.poseOf({ position: sub(c.position, o), target: sub(c.target, o), up: c.up, fov: c.fov });
    this.#orbit.fov = c.fov; this.#fitted = false;
    if (animate && !calm()) this.#orbit.fly(pose, performance.now()); else this.#orbit.set(pose);
    this.#moved();
  }
  #origin(): Vec3 { return this.#stage?.model.origin ?? [0, 0, 0]; }

  // ---------- Bedienung ----------
  #pick(x: number, y: number): Hit | null {
    if (!this.#stage) return null;
    this.#applyState();
    const { origin, direction } = this.#orbit.ray(x, y), scene = this.#stage.pickScene(this.#explode, this.#cuts);
    return pick(scene, origin, direction) ?? pick(scene, origin, direction, true);
  }
  /** Knoten unter einem Punkt des Bildes */
  #nodeAt(x: number, y: number): NodeKey | null { const h = this.#pick(x, y); return h ? this.#stage!.nodeOf(h.part) : null; }
  #click(x: number, y: number, more: boolean): void {
    if (!this.#stage) return;
    if (this.#tool.mode) { void this.#tool.click(this.#probe(x, y)); return; }
    const hit = this.#pick(x, y), node = hit ? this.#stage.nodeOf(hit.part) : null;
    if (this.#placing) { if (hit && node !== null) this.#emit('place', node, this.#toNode(node, hit.point)); return; }
    const now = this.#stage.state.selection;
    this.#select(more ? (node === null ? now : now.includes(node) ? now.filter(k => k !== node) : [...now, node]) : node === null ? [] : [node], 'click');
  }
  #double(x: number, y: number): void { if (this.#tool.mode || this.#placing) { this.#click(x, y, false); return; } const node = this.#nodeAt(x, y); this.#fit(node === null ? null : [node], true); this.#fitted = node === null; }
  #key(key: string): boolean {
    if (!this.#stage) return false;
    if (key === 'f' || key === 'F') { const s = this.#stage.state.selection; this.fit(s.length ? s : undefined); return true; }
    if (key === 'Escape') { if (this.#tool.cancel()) return true; if (!this.#stage.state.selection.length) return false; this.#select([], 'click'); return true; }
    return false;
  }
  measure(mode: Measurement['kind'] | null): void { this.#tool.start(mode); this.#cursor(); this.#hover(null); }
  placeMarker(on: boolean): void { this.#placing = on; this.#cursor(); }
  #cursor(): void { this.#canvas.style.cursor = this.#tool.mode || this.#placing ? 'crosshair' : ''; }
  markers(items: Parameters<Viewer['markers']>[0]): void { this.#markers = items; this.#overlayItems(); this.#request(); }
  #overlayItems(): void {
    if (!this.#stage) return;
    this.#overlay.setMarkers(this.#markers.filter(m => m.node >= 0 && m.node < this.#stage!.model.count).map(m => ({ id: m.id, label: m.label, at: this.#toScene(m.node, m.point) })));
    this.#overlay.update(p => this.#orbit.project(p)); this.#behind();
  }
  /** Punkt am Knoten (mm im eigenen Maßsystem des Teils) in die Szene des Viewers und zurück */
  #toScene(node: NodeKey, p: Readonly<Vec3>): Vec3 { const { world: W, burst: B } = this.#stage!.model, w = node * 12; return [0, 1, 2].map(r => W[w + r * 4]! * p[0] + W[w + r * 4 + 1]! * p[1] + W[w + r * 4 + 2]! * p[2] + W[w + r * 4 + 3]! + B[node * 3 + r]! * this.#explode) as Vec3; }
  #toNode(node: NodeKey, p: Readonly<Vec3>): Vec3 {
    const { world: W, burst: B } = this.#stage!.model, w = node * 12, a = W[w]!, b = W[w + 1]!, c = W[w + 2]!, d = W[w + 4]!, e = W[w + 5]!, f = W[w + 6]!, g = W[w + 8]!, h = W[w + 9]!, i = W[w + 10]!, k = 1 / (a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g) || 1e-30);
    const q = [0, 1, 2].map(r => p[r]! - W[w + r * 4 + 3]! - B[node * 3 + r]! * this.#explode) as Vec3;
    return [((e * i - f * h) * q[0] + (c * h - b * i) * q[1] + (b * f - c * e) * q[2]) * k, ((f * g - d * i) * q[0] + (a * i - c * g) * q[1] + (c * d - a * f) * q[2]) * k, ((d * h - e * g) * q[0] + (b * g - a * h) * q[1] + (a * e - b * d) * q[2]) * k];
  }
  #probe(x: number, y: number): Probe { this.#applyState(); return { hit: (dx, dy) => { const scene = this.#stage!.pickScene(this.#explode, this.#cuts), r = this.#orbit.ray(x + dx, y + dy); return pick(scene, r.origin, r.direction); }, ray: this.#orbit.ray(x, y), pixels: this.#orbit.pixels, explode: this.#explode }; }

  // ---------- Zeichnen ----------
  #request(): void { if (!this.#frame && !this.#disposed && !this.#lost) this.#frame = requestAnimationFrame(t => this.#tick(t)); }
  /** Die Ansicht bewegt sich: zügig zeichnen, danach in voller Güte. */
  #moved(): void { this.#movingUntil = performance.now() + SETTLE; this.#request(); }
  #redraw(): void { this.#still = 'draw'; this.#request(); }

  #tick(now: number): void {
    this.#frame = 0;
    const delta = this.#last ? now - this.#last : 0, engine = this.#engine, stage = this.#stage; this.#last = now;
    if (this.#resized) this.#resize();
    if (this.#orbit.step(now, delta)) this.#movingUntil = now + SETTLE;
    if (this.#hoverAt && stage) { const { x, y } = this.#hoverAt; this.#hoverAt = null; if (this.#tool.mode) void this.#tool.hover(this.#probe(x, y)); else this.#hover(this.#nodeAt(x, y)); }
    if (this.#tool.changed) { this.#tool.changed = false; this.#overlay.setFigures(this.#tool.figures); this.#overlay.update(p => this.#orbit.project(p)); for (const m of this.#tool.take()) this.#emit('measure', m); }
    this.#applyState();
    if (this.#repaint && stage) {
      this.#repaint = false;
      if (this.#still === 'gather' || this.#still === 'done') { engine.hold(); this.#still = 'blend'; }
    }
    const moving = now < this.#movingUntil, loading = !!this.#loading || !!this.#comparing;
    engine.uploadBudget = moving ? 48 : 512; if (!moving) engine.upload();
    if (moving) this.#drawMoving(delta); else this.#drawStill(loading);
    if (this.#wasMoving !== moving || moving || this.#still === 'draw') this.#overlay.update(p => this.#orbit.project(p));
    if (this.#wasMoving && !moving) { this.#report(now, true); this.#behind(); }
    this.#wasMoving = moving;
    if (moving || this.#still !== 'done' || engine.store.pending || this.#orbit.moving || this.#idle(loading)) this.#request(); else { this.#last = 0; for (const done of this.#calm.splice(0)) done(); }
  }
  #resize(): void {
    const c = this.#canvas, ratio = Math.min(devicePixelRatio || 1, 2), w = Math.max(1, Math.round(c.clientWidth * ratio)), h = Math.max(1, Math.round(c.clientHeight * ratio));
    this.#resized = false; this.#orbit.width = Math.max(1, c.clientWidth); this.#orbit.height = Math.max(1, c.clientHeight); this.#overlay.place(c);
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    if (this.#fitted && this.#stage) { const box = this.#stage.boxOf(null, this.#explode); if (box) this.#orbit.set(this.#orbit.fitting(box.lo, box.hi)); }
    this.#still = 'draw';
  }
  #look(over: Pick<Look, 'scale' | 'samples' | 'maxError' | 'minSize' | 'occlusion'> & { edges: number | null }): Look {
    const t = this.#theme, { edges, ...rest } = over, ratio = this.#canvas.height / Math.max(1, this.#canvas.clientHeight);
    return { ...rest, background: t.background, explode: this.#explode, cuts: this.#cuts, edges: edges === null ? null : { size: edges * ratio, color: t.edge }, ghost: t.ghost, through: t.through };
  }
  #drawMoving(delta: number): void {
    const g = this.#governor, q = g.quality;
    if (!this.#wasMoving) { g.pause(); this.#deltas.length = 0; } else if (delta > 0) { this.#timer.latest === undefined ? g.frame(delta) : g.frame(delta, this.#timer.latest); this.#deltas.push(delta); if (this.#deltas.length > 120) this.#deltas.shift(); }
    this.#timer.begin();
    this.#info = this.#engine.render(this.#orbit.eye, this.#look({ scale: q.scale, samples: 4, maxError: q.maxError, minSize: q.minSize, occlusion: true, edges: g.level > 4 ? null : 40 }));
    this.#timer.end(); this.#still = 'draw';
    if (this.#last - this.#reported > 500) this.#report(this.#last, false);
  }
  #drawStill(loading: boolean): void {
    const engine = this.#engine, gl = this.#gl, look = (): Look => this.#look({ scale: 1, samples: 4, maxError: 1, minSize: 0, occlusion: false, edges: 10 });
    if (this.#still === 'done') return;
    if (this.#still === 'draw' || !engine.still.supported) { this.#info = engine.render(this.#orbit.eye, look()); this.#still = loading || !engine.still.supported ? 'done' : 'gather'; this.#busy = 0; return; }
    // Erst weitersammeln, wenn die vorige Aufnahme fertig ist: So reagiert der Viewer sofort, sobald sich etwas bewegt.
    if (this.#fence) { if (gl.clientWaitSync(this.#fence, 0, 0) === gl.TIMEOUT_EXPIRED) { if (++this.#busy < 600) return; } gl.deleteSync(this.#fence); this.#fence = null; }
    const k = engine.still.count, blend = this.#still === 'blend';
    this.#info = engine.refine(this.#orbit.eye, look(), this.#shade(), blend ? [0.6, 0.85, 1][k] ?? 1 : (k + 1) / 8);
    this.#fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0); gl.flush();
    // Auf sehr langsamen Geräten genügen weniger Aufnahmen.
    if (engine.still.count >= (this.#busy > 60 ? 8 : SHOTS)) this.#still = 'done';
  }
  #shade(): Shade { return { radius: Math.min(this.#engine.sphere.radius * 0.16, this.#orbit.pose.distance * Math.tan(this.#orbit.fov * Math.PI / 360) * 0.16), strength: this.#theme.shade }; }
  /** Nutzt die Ruhe, um herauszufinden, was von außen nie zu sehen ist. */
  #idle(loading: boolean): boolean { const o = this.#engine.occlusion; return !loading && !!o && !this.#cuts && !!this.#stage && this.#stage.parts.count > MANY && o.step(2, this.#explode); }
  /** Punkte hinter dem Modell treten zurück. Das prüft der Viewer nur im Stand. */
  #behind(): void {
    if (!this.#overlay.markers.length) return;
    const scene = this.#stage?.pickScene(this.#explode, this.#cuts), eye = this.#orbit.eye.position;
    if (scene) this.#overlay.setBehind(p => { const d = sub(p, eye), l = Math.hypot(...d), h = pick(scene, eye, [d[0] / l, d[1] / l, d[2] / l]); return !!h && h.distance < l - this.#orbit.radius * 0.004; });
  }
  #report(now: number, last: boolean): void { this.#reported = now; if (last) remember(this.#governor.level); if (this.#listeners.stats?.size) this.#emit('stats', this.stats()); }
  stats(): FrameStats { const { fps, p95 } = summarize(this.#deltas), i = this.#info; return { fps, frameMsP95: p95, drawCalls: i.drawCalls, triangles: i.triangles, vertices: i.vertices, pixelRatio: i.height / Math.max(1, this.#canvas.clientHeight), level: i.level, gpu: gpuName(this.#gl) }; }

  async snapshot(width: number, height: number): Promise<Blob> {
    const limit = Math.min(4096, this.#gl.getParameter(this.#gl.MAX_TEXTURE_SIZE) as number), w = Math.max(1, Math.min(limit, Math.round(width))), h = Math.max(1, Math.min(limit, Math.round(height)));
    this.#applyState();
    if (this.#resized) this.#resize();
    this.#engine.uploadBudget = Infinity;
    // Anderes Seitenverhältnis: Der Ausschnitt der Ansicht bleibt vollständig im Bild.
    const eye = this.#orbit.eye, own = this.#orbit.width / this.#orbit.height, fov = w / h < own ? Math.atan(Math.tan(eye.fov * Math.PI / 360) * own / (w / h)) * 360 / Math.PI : eye.fov;
    const look = this.#look({ scale: 1, samples: 0, maxError: 0.5, minSize: 0, occlusion: false, edges: 0 }), pixels = this.#engine.capture({ ...eye, fov }, { ...look, edges: { size: 8, color: this.#theme.edge } }, this.#shade(), w, h);
    this.#redraw();
    const canvas = this.#canvas.ownerDocument.createElement('canvas'); canvas.width = w; canvas.height = h; canvas.getContext('2d')!.putImageData(new ImageData(pixels, w, h), 0, 0);
    return new Promise((done, fail) => canvas.toBlob(b => (b ? done(b) : fail(new Error('Das Bild konnte nicht erzeugt werden.'))), 'image/png'));
  }

  // ---------- Sonstiges ----------
  /** Wartet, bis alles geladen ist und das Bild in voller Güte steht. Für Bildvergleiche. */
  async settled(): Promise<void> { do await new Promise<void>(done => { this.#calm.push(done); this.#request(); }); while (this.#loading || this.#comparing); }
  setTheme(theme: 'light' | 'dark'): void { this.#theme = THEMES[theme]; this.#overlay.setTheme(theme); this.#changedState(); this.#redraw(); }
  on<E extends keyof ViewerEvents>(event: E, fn: ViewerEvents[E]): () => void { const set = (this.#listeners[event] ??= new Set() as never) as Set<ViewerEvents[E]>; set.add(fn); return () => { set.delete(fn); }; }
  #emit<E extends keyof ViewerEvents>(event: E, ...args: Parameters<ViewerEvents[E]>): void { for (const fn of [...((this.#listeners[event] ?? []) as Iterable<(...a: Parameters<ViewerEvents[E]>) => void>)]) fn(...args); }
  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true; cancelAnimationFrame(this.#frame); this.#loading?.abort(); this.#comparing?.abort(); this.#stop.abort(); this.#detach(); this.#overlay.dispose(); this.#decoder.dispose();
    this.#engine.setScene(new VertexStore(), new ShapeTable(0), new PartTable(0), { center: [0, 0, 0], radius: 1 }); this.#engine.dispose(); this.#stage = null;
  }
}

const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
function recall(): number { try { return Number(localStorage.getItem(STORE)) || 0; } catch { return 0; } }
function remember(level: number): void { try { localStorage.setItem(STORE, String(level)); } catch { /* ohne Speicher beginnt der Regler eben oben */ } }

export const createViewer: CreateViewer = (canvas, opts) => new View3D(canvas, opts);
export { HOME };
