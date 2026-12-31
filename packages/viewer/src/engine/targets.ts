// Bildspeicher in voller Größe. In Bewegung wird nur ein Ausschnitt davon benutzt und hochskaliert: So lässt sich die Auflösung
// in jedem Bild ändern, ohne Speicher neu anzulegen.
import { createProgram, createTexture, type GL, type Program } from './gl.ts';
import { PRESENT_FRAGMENT, SCREEN_VERTEX } from './shaders.ts';

export class Targets {
  width = 0; height = 0; samples = -1;
  usedWidth = 0; usedHeight = 0;
  readonly #gl: GL; readonly #present: Program; readonly #empty: WebGLVertexArrayObject;
  #image: WebGLTexture | null = null; #resolve: WebGLFramebuffer | null = null; #multi: WebGLFramebuffer | null = null;
  #colorBuffer: WebGLRenderbuffer | null = null; #depthBuffer: WebGLRenderbuffer | null = null;

  constructor(gl: GL) { this.#gl = gl; this.#present = createProgram(gl, SCREEN_VERTEX, PRESENT_FRAGMENT); this.#empty = gl.createVertexArray()!; }

  resize(width: number, height: number, samples: number): void {
    const gl = this.#gl, wanted = Math.min(samples, gl.getParameter(gl.MAX_SAMPLES) as number);
    if (width === this.width && height === this.height && wanted === this.samples) return;
    this.#free(); this.width = width; this.height = height; this.samples = wanted;
    this.#image = createTexture(gl, { width, height, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR });
    this.#resolve = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.#resolve);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.#image, 0);
    this.#depthBuffer = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, this.#depthBuffer);
    if (wanted > 0) {
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, wanted, gl.DEPTH_COMPONENT24, width, height);
      this.#multi = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.#multi);
      this.#colorBuffer = gl.createRenderbuffer(); gl.bindRenderbuffer(gl.RENDERBUFFER, this.#colorBuffer);
      gl.renderbufferStorageMultisample(gl.RENDERBUFFER, wanted, gl.RGBA8, width, height);
      gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.RENDERBUFFER, this.#colorBuffer);
    } else gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.#depthBuffer);
  }
  begin(scale: number, background: readonly [number, number, number]): void {
    const gl = this.#gl;
    this.usedWidth = Math.max(1, Math.round(this.width * scale)); this.usedHeight = Math.max(1, Math.round(this.height * scale));
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#multi ?? this.#resolve);
    gl.viewport(0, 0, this.usedWidth, this.usedHeight);
    gl.clearColor(background[0], background[1], background[2], 1); gl.clearDepth(1); gl.depthMask(true); gl.colorMask(true, true, true, true);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }
  /** Fasst die Kantenglättung zusammen und zeichnet das Ergebnis bildschirmfüllend. */
  finish(output: WebGLFramebuffer | null = null): void {
    const gl = this.#gl, w = this.usedWidth, h = this.usedHeight;
    if (this.#multi) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.#multi); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.#resolve);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    } else gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, output);
    gl.viewport(0, 0, this.width, this.height);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.BLEND);
    gl.useProgram(this.#present.handle); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.#image);
    gl.uniform1i(this.#present.uniform('uImage'), 0);
    gl.uniform2f(this.#present.uniform('uUsed'), w / this.width, h / this.height);
    gl.uniform2f(this.#present.uniform('uLimit'), (w - 0.5) / this.width, (h - 0.5) / this.height);
    gl.bindVertexArray(this.#empty); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  #free(): void {
    const gl = this.#gl;
    gl.deleteTexture(this.#image); gl.deleteFramebuffer(this.#resolve); gl.deleteFramebuffer(this.#multi); gl.deleteRenderbuffer(this.#colorBuffer); gl.deleteRenderbuffer(this.#depthBuffer);
    this.#image = this.#resolve = this.#multi = this.#colorBuffer = this.#depthBuffer = null; this.width = this.height = 0; this.samples = -1;
  }
  dispose(): void { this.#free(); this.#gl.deleteProgram(this.#present.handle); this.#gl.deleteVertexArray(this.#empty); }
}
