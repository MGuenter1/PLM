// Zeichnet ein Bild: Sichtbares auswählen, je Größenklasse ein Zeichenbefehl, zusammenfassen, anzeigen.
import { CLASS_SIZES } from '../mesh/encode.ts';
import { DrawList, frustumPlanes, type ListOptions, type View } from './draw-list.ts';
import { createProgram, createTexture, type GL, type Program } from './gl.ts';
import { lookAt, multiply, perspective, type Mat4, type Vec3 } from './math.ts';
import { HIDDEN, PartTable } from './parts.ts';
import { PART_VERTEX, SIMPLE_FRAGMENT } from './shaders.ts';
import { ShapeTable, VertexStore } from './shapes.ts';
import { STUDIO_SIZE, studioTable } from './studio.ts';
import { Targets } from './targets.ts';
import type { OcclusionMap } from './occlusion.ts';

export interface Eye { position: Vec3; target: Vec3; up: Vec3; fov: number }
export interface Look {
  /** Anteil der vollen Auflösung */
  scale: number;
  samples: number;
  maxError: number; minSize: number;
  occlusion: boolean;
  background: readonly [number, number, number];
  explode?: number;
  material?: Material;
}
/** Austauschbares Licht. Die Testseite vergleicht damit das einfache Licht mit dem des Prototyps. */
export interface Material { name: string; fragment: string; prepare(gl: GL, program: Program, engine: Engine): void }
export interface FrameInfo { drawCalls: number; triangles: number; vertices: number; parts: number; width: number; height: number; listMs: number }

export class Engine {
  readonly gl: GL;
  readonly targets: Targets;
  store = new VertexStore();
  shapes = new ShapeTable(0);
  parts = new PartTable(0);
  sphere = { center: [0, 0, 0] as Vec3, radius: 1 };
  occlusion: OcclusionMap | null = null;
  readonly viewMatrix: Mat4 = new Float32Array(16); readonly projection: Mat4 = new Float32Array(16); readonly viewProjection: Mat4 = new Float32Array(16); readonly viewRotation = new Float32Array(9);
  readonly view: View = { planes: new Float32Array(24), eye: [0, 0, 0], pixels: 1 };
  readonly #programs = new Map<string, Program>(); readonly #list = new DrawList(); readonly #arrays: { vao: WebGLVertexArrayObject; buffer: WebGLBuffer };
  readonly #studio: WebGLTexture; readonly #simple: Material;

  constructor(gl: GL) {
    this.gl = gl; this.targets = new Targets(gl); this.#arrays = this.instanceArrays();
    this.#studio = createTexture(gl, { width: STUDIO_SIZE, height: STUDIO_SIZE, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR, data: studioTable() });
    this.#simple = {
      name: 'simple', fragment: SIMPLE_FRAGMENT,
      prepare: (g, p) => { g.activeTexture(g.TEXTURE3); g.bindTexture(g.TEXTURE_2D, this.#studio); g.uniform1i(p.uniform('uStudio'), 3); g.uniformMatrix3fv(p.uniform('uViewRotation'), false, this.viewRotation); },
    };
  }
  setScene(store: VertexStore, shapes: ShapeTable, parts: PartTable, sphere: { center: Vec3; radius: number }): void {
    this.store.dispose(this.gl); this.parts.dispose(this.gl);
    this.store = store; this.shapes = shapes; this.parts = parts; this.sphere = sphere; this.occlusion?.reset(parts.count);
  }
  instanceArrays(): { vao: WebGLVertexArrayObject; buffer: WebGLBuffer } {
    const gl = this.gl, vao = gl.createVertexArray()!, buffer = gl.createBuffer()!;
    gl.bindVertexArray(vao); gl.bindBuffer(gl.ARRAY_BUFFER, buffer); gl.enableVertexAttribArray(0); gl.vertexAttribDivisor(0, 1); gl.vertexAttribIPointer(0, 2, gl.UNSIGNED_INT, 8, 0); gl.bindVertexArray(null);
    return { vao, buffer };
  }
  program(name: string, fragment: string, defines: Record<string, string | number | boolean>): Program {
    let p = this.#programs.get(name);
    if (!p) { p = createProgram(this.gl, PART_VERTEX, fragment, defines); this.#programs.set(name, p); }
    return p;
  }
  /** Kamera übernehmen. "height" ist die Bildhöhe, auf die sich die erlaubte Abweichung bezieht. */
  look(eye: Eye, width: number, height: number): void {
    const { center, radius } = this.sphere, p = eye.position, d = Math.hypot(p[0] - center[0], p[1] - center[1], p[2] - center[2]);
    const far = (d + radius) * 1.01, near = Math.max(d - radius * 1.01, far / 5000);
    lookAt(this.viewMatrix, p, eye.target, eye.up); perspective(this.projection, eye.fov, width / height, near, far); multiply(this.viewProjection, this.projection, this.viewMatrix);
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
    const gl = this.gl, vertices = this.store.texture(gl);
    if (!vertices) return false;
    const { matrix, state } = this.parts.textures(gl);
    gl.useProgram(p.handle);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, vertices); gl.uniform1i(p.uniform('uVertices'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, matrix); gl.uniform1i(p.uniform('uParts'), 1);
    gl.activeTexture(gl.TEXTURE2); gl.bindTexture(gl.TEXTURE_2D, state); gl.uniform1i(p.uniform('uState'), 2);
    gl.uniformMatrix4fv(p.uniform('uViewProjection'), false, viewProjection); gl.uniform3f(p.uniform('uEye'), eye[0]!, eye[1]!, eye[2]!); gl.uniform1f(p.uniform('uExplode'), explode);
    return true;
  }
  render(eye: Eye, look: Look): FrameInfo {
    const gl = this.gl, width = gl.drawingBufferWidth, height = gl.drawingBufferHeight, material = look.material ?? this.#simple, explode = look.explode ?? 0;
    this.targets.resize(width, height, look.samples);
    this.look(eye, width, height);
    const t = performance.now(), o: ListOptions = { maxError: look.maxError, minSize: look.minSize, explode, mask: HIDDEN, want: 0 };
    if (look.occlusion && this.occlusion?.usable(this.view)) o.occlusion = this.occlusion;
    this.#list.build(this.parts, this.shapes, this.view, o);
    const listMs = performance.now() - t;
    this.targets.begin(look.scale, look.background);
    gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.LEQUAL); gl.enable(gl.CULL_FACE); gl.cullFace(gl.BACK); gl.disable(gl.BLEND);
    const p = this.program(material.name, material.fragment, { COLOR: true });
    if (this.bind(p, this.viewProjection, eye.position, explode)) { material.prepare(gl, p, this); this.draw(this.#list, this.#arrays, gl.TRIANGLE_STRIP); }
    this.targets.finish();
    return { drawCalls: this.#list.batches.length + 1, triangles: this.#list.triangles, vertices: this.#list.vertices, parts: this.#list.parts, width: this.targets.usedWidth, height: this.targets.usedHeight, listMs };
  }
  dispose(): void {
    const gl = this.gl;
    this.store.dispose(gl); this.parts.dispose(gl); this.targets.dispose(); this.occlusion?.dispose(); gl.deleteTexture(this.#studio); gl.deleteBuffer(this.#arrays.buffer); gl.deleteVertexArray(this.#arrays.vao);
    for (const p of this.#programs.values()) gl.deleteProgram(p.handle);
    this.#programs.clear();
  }
}
