// Zeichnet ein Bild: Sichtbares auswählen, je Größenklasse ein Zeichenbefehl, zusammenfassen, anzeigen.
// Reihenfolge: feste Teile, ihre Kanten, Gewähltes hinter anderen Teilen, Durchscheinendes.
import { CLASS_SIZES } from '../mesh/encode.ts';
import { DrawList, frustumPlanes, type ListOptions, type View } from './draw-list.ts';
import { createProgram, createTexture, type GL, type Program } from './gl.ts';
import { lookAt, multiply, perspective, type Mat4, type Vec3 } from './math.ts';
import { PartTable } from './parts.ts';
import { CAP_FRAGMENT, COUNT_FRAGMENT, EDGE_FRAGMENT, FLAT_FRAGMENT, PART_VERTEX, SCREEN_VERTEX, SIMPLE_FRAGMENT } from './shaders.ts';
import { EDGE_LEVEL, ShapeTable, VertexStore } from './shapes.ts';
import { STUDIO_SIZE, studioTable } from './studio.ts';
import { Counter, Screen, Still, Targets, type Color } from './targets.ts';
import type { OcclusionMap } from './occlusion.ts';

export interface Eye { position: Vec3; target: Vec3; up: Vec3; fov: number }
export interface Look {
  /** Anteil der vollen Auflösung */
  scale: number;
  samples: number;
  maxError: number; minSize: number;
  occlusion: boolean;
  background: Color;
  explode?: number;
  /** Schnittebenen zu vier Zahlen: Normale und Abstand. Sichtbar bleibt Normale · Punkt <= Abstand. */
  cuts?: Float32Array | null;
  /** Kanten für Teile ab "size" Bildpunkten */
  edges?: { size: number; color: readonly [number, number, number, number] } | null;
  /** Deckkraft durchscheinender Teile von vorn und am Rand */
  ghost?: readonly [number, number];
  /** Farbe und Deckkraft, mit der gewählte Teile durch andere hindurch zu sehen sind */
  through?: readonly [number, number, number, number] | null;
  material?: Material;
}
/** Fläche, auf die gerade gezeichnet wird */
interface Surface { width: number; height: number; usedWidth: number; usedHeight: number; bind(): void }
/** Schattierung in Ecken und Fugen des Standbilds: Umkreis in mm und Stärke */
export interface Shade { radius: number; strength: number }
/** Austauschbares Licht. Die Testseite vergleicht damit das einfache Licht mit dem des Prototyps. */
export interface Material { name: string; fragment: string; prepare(gl: GL, program: Program, engine: Engine): void }
export interface FrameInfo { drawCalls: number; triangles: number; vertices: number; parts: number; width: number; height: number; listMs: number; /** die Stufe, die die meisten Teile haben */ level: 0 | 1 | 2 }

/** Mehr durchscheinende Teile als hier zeichnet der Viewer nur noch die vorderste Schicht, sonst wird es Nebel. */
const GHOST_LAYERS = 1500;
/** Gleichmäßig verteilte Versätze innerhalb eines Bildpunkts */
const halton = (i: number, base: number): number => { let f = 1, r = 0; for (let k = i; k > 0; k = Math.floor(k / base)) { f /= base; r += f * (k % base); } return r; };

export class Engine {
  readonly gl: GL;
  readonly screen: Screen; readonly targets: Targets; readonly still: Still; readonly counter: Counter;
  store = new VertexStore();
  shapes = new ShapeTable(0);
  parts = new PartTable(0);
  sphere = { center: [0, 0, 0] as Vec3, radius: 1 };
  occlusion: OcclusionMap | null = null;
  /** höchstens so viele Texturzeilen je Bild nachladen */
  uploadBudget = Infinity;
  readonly viewMatrix: Mat4 = new Float32Array(16); readonly projection: Mat4 = new Float32Array(16); readonly viewProjection: Mat4 = new Float32Array(16); readonly viewRotation = new Float32Array(9);
  readonly view: View = { planes: new Float32Array(24), eye: [0, 0, 0], pixels: 1 };
  readonly #programs = new Map<string, Program>(); readonly #list = new DrawList(); readonly #arrays: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer };
  readonly #studio: WebGLTexture; readonly #simple: Material; readonly #info: FrameInfo = { drawCalls: 0, triangles: 0, vertices: 0, parts: 0, width: 0, height: 0, listMs: 0, level: 0 };

  constructor(gl: GL) {
    this.gl = gl; this.screen = new Screen(gl); this.targets = new Targets(this.screen); this.still = new Still(this.screen); this.counter = new Counter(gl); this.#arrays = this.instanceArrays();
    this.#studio = createTexture(gl, { width: STUDIO_SIZE, height: STUDIO_SIZE, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR, data: studioTable() });
    this.#simple = {
      name: 'simple', fragment: SIMPLE_FRAGMENT,
      prepare: (g, p) => { g.activeTexture(g.TEXTURE3); g.bindTexture(g.TEXTURE_2D, this.#studio); g.uniform1i(p.uniform('uStudio'), 3); g.uniformMatrix3fv(p.uniform('uViewRotation'), false, this.viewRotation); },
    };
  }
  setScene(store: VertexStore, shapes: ShapeTable, parts: PartTable, sphere: { center: Vec3; radius: number }): void {
    if (store !== this.store) this.store.dispose(this.gl);
    if (parts !== this.parts) this.parts.dispose(this.gl);
    this.store = store; this.shapes = shapes; this.parts = parts; this.sphere = sphere; this.occlusion?.reset(parts.count);
  }
  instanceArrays(): { vao: WebGLVertexArrayObject; buffer: WebGLBuffer } {
    const gl = this.gl, vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.enableVertexAttribArray(0); gl.vertexAttribDivisor(0, 1); gl.vertexAttribIPointer(0, 2, gl.UNSIGNED_INT, 8, 0); gl.bindVertexArray(null);
    return { vao, buffer };
  }
  program(name: string, fragment: string, defines: Record<string, string | number | boolean>, vertex = PART_VERTEX): Program {
    const key = name + Object.entries(defines).filter(([, v]) => v !== false).map(([k, v]) => `/${k}${v === true ? '' : v}`).join('');
    let p = this.#programs.get(key);
    if (!p) { p = createProgram(this.gl, vertex, fragment, defines); this.#programs.set(key, p); }
    return p;
  }
  /** Kamera übernehmen. "height" ist die Bildhöhe, auf die sich die erlaubte Abweichung bezieht. "shift" versetzt das Bild um Bruchteile eines Bildpunkts. */
  look(eye: Eye, width: number, height: number, shift: readonly [number, number] = [0, 0]): void {
    const { center, radius } = this.sphere, p = eye.position, d = Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]);
    const far = (d + radius) * 1.01, near = Math.max(d - radius * 1.01, far / 5000);
    lookAt(this.viewMatrix, p, eye.target, eye.up); perspective(this.projection, eye.fov, width / height, near, far);
    this.projection[8] = shift[0] * 2 / width; this.projection[9] = shift[1] * 2 / height;
    multiply(this.viewProjection, this.projection, this.viewMatrix);
    const v = this.viewMatrix; this.viewRotation.set([v[0]!, v[1]!, v[2]!, v[4]!, v[5]!, v[6]!, v[8]!, v[9]!, v[10]!]);
    frustumPlanes(this.view.planes, this.viewProjection); this.view.eye = p; this.view.pixels = height / 2 / Math.tan(eye.fov * Math.PI / 360);
  }
  /** Zeichnet eine fertige Liste mit dem gerade gewählten Programm. */
  draw(list: DrawList, arrays: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer }, mode: number): void {
    const gl = this.gl;
    if (!list.length) return;
    gl.bindVertexArray(arrays.vao); gl.bindBuffer(gl.ARRAY_BUFFER, arrays.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, list.instances, gl.STREAM_DRAW, 0, list.length * 2);
    for (const b of list.batches) { gl.vertexAttribIPointer(0, 2, gl.UNSIGNED_INT, 8, b.first * 8); gl.drawArraysInstanced(mode, 0, CLASS_SIZES[b.cls]!, b.count); }
  }
  /** Bindet die Tabellen und setzt, was jedes Programm braucht. */
  bind(p: Program, viewProjection: Mat4, eye: ArrayLike<number>, explode: number): boolean {
    const gl = this.gl, vertices = this.store.texture(gl, 0);
    if (!vertices) return false;
    const { matrix, state } = this.parts.textures(gl);
    gl.useProgram(p.handle);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, vertices); gl.uniform1i(p.uniform('uVertices'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, matrix); gl.uniform1i(p.uniform('uParts'), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, state); gl.uniform1i(p.uniform('uState'), 2);
    gl.uniformMatrix4fv(p.uniform('uViewProjection'), false, viewProjection); gl.uniform3f(p.uniform('uEye'), eye[0]!, eye[1]!, eye[2]!); gl.uniform1f(p.uniform('uExplode'), explode);
    return true;
  }

  /** Ein Durchgang: Teile auswählen, Programm binden, zeichnen, mitzählen. */
  #pass(eye: Eye, look: Look, from: Uint32Array, o: Partial<ListOptions>, name: string, fragment: string, defines: Record<string, string | number | boolean>, mode: number, prepare: (p: Program) => void): void {
    if (!from.length) return;
    const gl = this.gl, explode = look.explode ?? 0, cuts = look.cuts?.length ? look.cuts : null, t = performance.now();
    this.#list.build(this.parts, this.shapes, this.view, from, { maxError: look.maxError, minSize: look.minSize, explode, cuts, ...o });
    this.#info.listMs += performance.now() - t;
    if (!this.#list.length) return;
    const p = this.program(name, fragment, cuts ? { ...defines, CUTS: cuts.length / 4 } : defines);
    if (!this.bind(p, this.viewProjection, eye.position, explode)) return;
    if (cuts) gl.uniform4fv(p.uniform('uCuts'), cuts);
    prepare(p); this.draw(this.#list, this.#arrays, mode);
    const i = this.#info; i.drawCalls += this.#list.batches.length; i.vertices += this.#list.vertices;
    if (mode === gl.TRIANGLE_STRIP) { if (this.#list.parts > i.parts) i.level = this.#list.level; i.triangles += this.#list.triangles; i.parts += this.#list.parts; }
  }
  /** Deckflächen der Schnitte: erst je Bildpunkt zählen, in welchem Teil die Ebene steckt, dann genau in der Ebene zeichnen. */
  #caps(eye: Eye, look: Look, target: Surface): void {
    const gl = this.gl, g = this.parts.groups, cuts = look.cuts!, p = eye.position;
    // Steht die Kamera im sichtbaren Bereich, sieht sie keine Schnittfläche von außen.
    if (!this.counter.supported || !cuts.some((_, i) => i % 4 === 0 && cuts[i]! * p[0] + cuts[i + 1]! * p[1] + cuts[i + 2]! * p[2] > cuts[i + 3]!)) return;
    this.counter.begin(target.width, target.height, target.usedWidth, target.usedHeight);
    for (const [from, front] of [[g.solid, gl.CCW], [g.mirrored, gl.CW]] as const) { gl.frontFace(front); this.#pass(eye, look, from, { crossing: true }, 'count', COUNT_FRAGMENT, { PART_ID: true }, gl.TRIANGLE_STRIP, () => {}); }
    gl.frontFace(gl.CCW); target.bind(); this.screen.prepare();
    const c = this.program('cap', CAP_FRAGMENT, { CUTS: cuts.length / 4 }, SCREEN_VERTEX), P = this.projection, { state } = this.parts.textures(gl);
    gl.useProgram(c.handle); gl.disable(gl.BLEND); gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true);
    [this.counter.image, state, this.#studio].forEach((t, i) => { gl.activeTexture(gl.TEXTURE0 + i); gl.bindTexture(gl.TEXTURE_2D, t); gl.uniform1i(c.uniform(['uCount', 'uState', 'uStudio'][i]!), i); });
    gl.uniformMatrix3fv(c.uniform('uViewRotation'), false, this.viewRotation); gl.uniform3f(c.uniform('uEye'), ...p); gl.uniform4fv(c.uniform('uCuts'), cuts); gl.uniform2f(c.uniform('uUsed'), 1, 1);
    gl.uniform4f(c.uniform('uLens'), 1 / P[0]!, 1 / P[5]!, P[8]! / P[0]!, P[9]! / P[5]!); gl.uniform4f(c.uniform('uDepth'), P[10]!, P[14]!, target.usedWidth, target.usedHeight);
    gl.uniform4f(c.uniform('uEdge'), ...(look.edges?.color ?? [0, 0, 0, 0.35])); gl.drawArrays(gl.TRIANGLES, 0, 3); this.#info.drawCalls++;
  }
  #paint(eye: Eye, look: Look, target: Surface): void {
    const gl = this.gl, g = this.parts.groups, material = look.material ?? this.#simple, cut = !!look.cuts?.length, capped = cut && this.counter.supported, light = (p: Program): void => material.prepare(gl, p, this);
    const solid: Partial<ListOptions> = look.occlusion && !cut && this.occlusion?.usable(this.view) ? { occlusion: this.occlusion } : {}, closed = { COLOR: true, OPEN: cut && !capped };
    if (cut) this.#caps(eye, look, target);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.depthMask(true); gl.disable(gl.BLEND); gl.cullFace(gl.BACK); gl.frontFace(gl.CCW);
    const cull = (on: boolean): void => { if (on) gl.enable(gl.CULL_FACE); else gl.disable(gl.CULL_FACE); };
    cull(!cut || capped); this.#pass(eye, look, g.solid, solid, material.name, material.fragment, closed, gl.TRIANGLE_STRIP, light);
    if (g.mirrored.length) { gl.frontFace(gl.CW); this.#pass(eye, look, g.mirrored, solid, material.name, material.fragment, closed, gl.TRIANGLE_STRIP, light); gl.frontFace(gl.CCW); }
    if (g.open.length) { cull(false); this.#pass(eye, look, g.open, solid, material.name, material.fragment, { COLOR: true, OPEN: true }, gl.TRIANGLE_STRIP, light); }
    gl.enable(gl.BLEND); gl.blendFuncSeparate(gl.ONE, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE); gl.depthMask(false);
    if (look.edges) this.#edges(eye, look, g.shown, look.edges.color, look.edges.size, solid);
    if (look.through && g.selected.length) {
      const c = look.through; cull(!cut); gl.depthFunc(gl.GREATER);
      this.#pass(eye, look, g.selected, { minSize: 0 }, 'flat', FLAT_FRAGMENT, {}, gl.TRIANGLE_STRIP, p => gl.uniform4f(p.uniform('uColor'), ...c)); gl.depthFunc(gl.LEQUAL);
    }
    if (g.ghost.length) {
      const alpha = look.ghost ?? [0.1, 0.4], single = g.ghost.length > GHOST_LAYERS; cull(false);
      if (single) { gl.colorMask(false, false, false, false); gl.depthMask(true); this.#pass(eye, look, g.ghost, {}, 'flat', FLAT_FRAGMENT, {}, gl.TRIANGLE_STRIP, () => {}); gl.colorMask(true, true, true, true); gl.depthMask(false); }
      this.#pass(eye, look, g.ghost, {}, 'simple', SIMPLE_FRAGMENT, { COLOR: true, GHOST: true, OPEN: true }, gl.TRIANGLE_STRIP, p => { this.#simple.prepare(gl, p, this); gl.uniform2f(p.uniform('uAlpha'), alpha[0], alpha[1]); });
      if (look.edges) { const c = look.edges.color; this.#edges(eye, look, g.ghost, [c[0], c[1], c[2], c[3] * 0.45], Math.max(look.edges.size, single ? 60 : 0), {}); }
    }
    gl.depthMask(true); gl.disable(gl.BLEND);
  }
  #edges(eye: Eye, look: Look, from: Uint32Array, color: readonly [number, number, number, number], size: number, o: Partial<ListOptions>): void {
    const gl = this.gl;
    this.#pass(eye, look, from, { ...o, level: EDGE_LEVEL, minSize: size }, 'edge', EDGE_FRAGMENT, { EDGE: true }, gl.LINES, p => { gl.uniform4f(p.uniform('uEdge'), ...color); gl.uniform1f(p.uniform('uPull'), 2.2 / this.view.pixels); });
  }
  /** Bringt Nachgeladenes auf die Grafikkarte, auch wenn gerade nichts zu zeichnen ist. */
  upload(): void { if (this.store.pending) this.store.texture(this.gl, this.uploadBudget); }
  #begin(width: number, height: number): FrameInfo { this.store.texture(this.gl, this.uploadBudget); return Object.assign(this.#info, { drawCalls: 1, triangles: 0, vertices: 0, parts: 0, listMs: 0, level: 0, width, height }); }

  /** Zeichnet ein Bild und zeigt es. */
  render(eye: Eye, look: Look): FrameInfo {
    const gl = this.gl, width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, info = this.#begin(width, height);
    this.targets.resize(width, height, look.samples); this.look(eye, width, height);
    this.targets.begin(look.scale, look.background); this.#paint(eye, look, this.targets); this.targets.finish();
    info.width = this.targets.usedWidth; info.height = this.targets.usedHeight; this.still.count = 0;
    return { ...info };
  }
  /** Eine weitere Aufnahme des Standbilds. Unter "opacity" 1 scheint das zuletzt gezeichnete oder festgehaltene Bild noch durch. */
  refine(eye: Eye, look: Look, shade: Shade, opacity = Math.min(1, (this.still.count + 1) / 8)): FrameInfo {
    const gl = this.gl, width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, info = { ...this.#shot(eye, look, shade, width, height) }, base = this.targets.image, below = opacity < 1 && base !== null && this.targets.width === width && this.targets.height === height;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, width, height);
    if (below) this.screen.show(base, width, height);
    this.still.show(below ? opacity : 1);
    return info;
  }
  /** Hält das gezeigte Standbild fest und beginnt ein neues, das sich darüberblendet. */
  hold(): void { if (this.still.count && this.targets.width === this.still.width && this.targets.height === this.still.height) this.targets.write(() => this.still.show()); this.still.count = 0; }
  #shot(eye: Eye, look: Look, shade: Shade, width: number, height: number): FrameInfo {
    this.still.resize(width, height);
    const k = this.still.count, info = this.#begin(width, height);
    this.look(eye, width, height, [halton(k + 1, 2) - 0.5, halton(k + 1, 3) - 0.5]);
    this.still.begin(look.background); this.#paint(eye, look, this.still);
    const half = Math.tan(eye.fov * Math.PI / 360), p = this.projection;
    this.still.gather([half * width / height, half, p[10]!, p[14]!], shade.radius, shade.strength, this.view.pixels);
    return info;
  }
  /** Bild beliebiger Größe, unabhängig von der Anzeige. Zeilen von oben nach unten, vier Byte je Bildpunkt. */
  capture(eye: Eye, look: Look, shade: Shade, width: number, height: number, shots = 24): Uint8ClampedArray<ArrayBuffer> {
    const gl = this.gl, out = new Uint8ClampedArray(width * height * 4), texture = createTexture(gl, { width, height, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE }), frame = gl.createFramebuffer();
    this.still.count = 0; this.still.resize(width, height);
    for (let k = 0; k < (this.still.supported ? shots : 1); k++) this.#shot(eye, look, shade, width, height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0); gl.viewport(0, 0, width, height);
    this.still.show();
    const raw = new Uint8Array(width * height * 4), row = width * 4; gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, raw);
    for (let y = 0; y < height; y++) out.set(raw.subarray((height - 1 - y) * row, (height - y) * row), y * row);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.deleteFramebuffer(frame); gl.deleteTexture(texture); this.still.count = 0;
    return out;
  }
  dispose(): void {
    const gl = this.gl;
    this.store.dispose(gl); this.parts.dispose(gl); this.targets.dispose(); this.still.dispose(); this.counter.dispose(); this.screen.dispose(); this.occlusion?.dispose(); gl.deleteTexture(this.#studio); gl.deleteBuffer(this.#arrays.buffer); gl.deleteVertexArray(this.#arrays.vao);
    for (const p of this.#programs.values()) gl.deleteProgram(p.handle);
    this.#programs.clear();
  }
}
