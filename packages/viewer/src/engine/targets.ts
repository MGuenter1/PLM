// Bildspeicher. In Bewegung wird nur ein Ausschnitt davon benutzt und hochskaliert: So lässt sich die Auflösung in jedem Bild ändern,
// ohne Speicher neu anzulegen. Im Stand sammelt "Still" viele leicht versetzte Aufnahmen zu einem ruhigen, sauber geglätteten Bild.
import { createProgram, createTexture, type GL, type Program } from './gl.ts';
import { GATHER_FRAGMENT, PRESENT_FRAGMENT, SCREEN_VERTEX } from './shaders.ts';

export type Color = readonly [number, number, number];

/** Zeichnet ein Bild bildschirmfüllend auf die gerade gebundene Fläche. */
export class Screen {
  readonly gl: GL; readonly #present: Program; readonly #empty: WebGLVertexArrayObject;
  constructor(gl: GL) { this.gl = gl; this.#present = createProgram(gl, SCREEN_VERTEX, PRESENT_FRAGMENT); this.#empty = gl.createVertexArray()!; }
  prepare(): void { const gl = this.gl; gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.disable(gl.POLYGON_OFFSET_FILL); gl.bindVertexArray(this.#empty); }
  show(image: WebGLTexture, width: number, height: number, usedWidth = width, usedHeight = height, gain = 1, opacity = 1): void {
    const gl = this.gl, p = this.#present;
    this.prepare();
    if (opacity < 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA); } else gl.disable(gl.BLEND);
    gl.useProgram(p.handle); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, image); gl.uniform1i(p.uniform('uImage'), 0);
    gl.uniform2f(p.uniform('uUsed'), usedWidth / width, usedHeight / height); gl.uniform2f(p.uniform('uLimit'), (usedWidth - 0.5) / width, (usedHeight - 0.5) / height); gl.uniform4f(p.uniform('uGain'), gain, 0, 0, opacity);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  dispose(): void { this.gl.deleteProgram(this.#present.handle); this.gl.deleteVertexArray(this.#empty); }
}

const clear = (gl: GL, width: number, height: number, background: Color): void => {
  gl.viewport(0, 0, width, height); gl.clearColor(background[0], background[1], background[2], 0); gl.clearDepth(1); gl.depthMask(true); gl.colorMask(true, true, true, true); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
};

export class Targets {
  width = 0; height = 0; samples = -1;
  usedWidth = 0; usedHeight = 0;
  image: WebGLTexture | null = null;
  readonly #screen: Screen;
  #resolve: WebGLFramebuffer | null = null; #multi: WebGLFramebuffer | null = null; #colorBuffer: WebGLRenderbuffer | null = null; #depthBuffer: WebGLRenderbuffer | null = null;

  constructor(screen: Screen) { this.#screen = screen; }

  resize(width: number, height: number, samples: number): void {
    const gl = this.#screen.gl, wanted = Math.min(samples, gl.getParameter(gl.MAX_SAMPLES) as number);
    if (width === this.width && height === this.height && wanted === this.samples) return;
    this.dispose(); this.width = width; this.height = height; this.samples = wanted;
    this.image = createTexture(gl, { width, height, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE, filter: gl.LINEAR });
    this.#resolve = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.#resolve);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.image, 0);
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
  begin(scale: number, background: Color): void {
    const gl = this.#screen.gl;
    this.usedWidth = Math.max(1, Math.round(this.width * scale)); this.usedHeight = Math.max(1, Math.round(this.height * scale));
    this.bind(); clear(gl, this.usedWidth, this.usedHeight, background);
  }
  bind(): void { const gl = this.#screen.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.#multi ?? this.#resolve); gl.viewport(0, 0, this.usedWidth, this.usedHeight); }
  /** Fasst die Kantenglättung zusammen und zeigt das Ergebnis. */
  finish(): void {
    const gl = this.#screen.gl, w = this.usedWidth, h = this.usedHeight;
    if (this.#multi) {
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, this.#multi); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.#resolve);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.invalidateFramebuffer(gl.READ_FRAMEBUFFER, [gl.COLOR_ATTACHMENT0, gl.DEPTH_ATTACHMENT]);
    } else gl.invalidateFramebuffer(gl.FRAMEBUFFER, [gl.DEPTH_ATTACHMENT]);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, this.width, this.height);
    this.#screen.show(this.image!, this.width, this.height, w, h);
  }
  /** Zeichnet etwas in voller Größe in den Bildspeicher, ohne es zu zeigen. */
  write(draw: () => void): void { const gl = this.#screen.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.#resolve); gl.viewport(0, 0, this.width, this.height); draw(); gl.bindFramebuffer(gl.FRAMEBUFFER, null); }
  dispose(): void {
    const gl = this.#screen.gl;
    gl.deleteTexture(this.image); gl.deleteFramebuffer(this.#resolve); gl.deleteFramebuffer(this.#multi); gl.deleteRenderbuffer(this.#colorBuffer); gl.deleteRenderbuffer(this.#depthBuffer);
    this.image = this.#resolve = this.#multi = this.#colorBuffer = this.#depthBuffer = null; this.width = this.height = 0; this.samples = -1;
  }
}

/** Zählbild für die Deckflächen von Schnitten. Es wird addiert, deshalb braucht es Fließkommazahlen. */
export class Counter {
  width = 0; height = 0; image: WebGLTexture | null = null;
  readonly supported: boolean;
  readonly #gl: GL; readonly #full: boolean; #frame: WebGLFramebuffer | null = null;
  constructor(gl: GL) { this.#gl = gl; const wide = !!gl.getExtension('EXT_color_buffer_float'); this.#full = wide && !!gl.getExtension('EXT_float_blend'); this.supported = wide || !!gl.getExtension('EXT_color_buffer_half_float'); }
  begin(width: number, height: number, usedWidth: number, usedHeight: number): void {
    const gl = this.#gl;
    if (width !== this.width || height !== this.height) {
      this.dispose(); this.width = width; this.height = height;
      this.image = createTexture(gl, { width, height, internal: this.#full ? gl.RGBA32F : gl.RGBA16F, format: gl.RGBA, type: this.#full ? gl.FLOAT : gl.HALF_FLOAT });
      this.#frame = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.#frame); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.image, 0);
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#frame); gl.viewport(0, 0, usedWidth, usedHeight); gl.colorMask(true, true, true, true); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.DEPTH_TEST); gl.disable(gl.CULL_FACE); gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
  }
  dispose(): void { this.#gl.deleteTexture(this.image); this.#gl.deleteFramebuffer(this.#frame); this.image = this.#frame = null; this.width = this.height = 0; }
}

/** Standbild aus vielen Aufnahmen, dazu weiche Schatten in Ecken und Fugen. */
export class Still {
  width = 0; height = 0; count = 0;
  /** Ohne Fließkomma-Bildspeicher bleibt es beim normalen Bild. */
  readonly supported: boolean;
  readonly #screen: Screen; readonly #gather: Program;
  #color: WebGLTexture | null = null; #depth: WebGLTexture | null = null; #sum: WebGLTexture | null = null; #scene: WebGLFramebuffer | null = null; #total: WebGLFramebuffer | null = null;

  constructor(screen: Screen) {
    this.#screen = screen; this.#gather = createProgram(screen.gl, SCREEN_VERTEX, GATHER_FRAGMENT);
    this.supported = !!(screen.gl.getExtension('EXT_color_buffer_float') ?? screen.gl.getExtension('EXT_color_buffer_half_float'));
  }
  resize(width: number, height: number): void {
    const gl = this.#screen.gl;
    if (width === this.width && height === this.height) return;
    this.#free(); this.width = width; this.height = height; this.count = 0;
    this.#color = createTexture(gl, { width, height, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
    this.#depth = createTexture(gl, { width, height, internal: gl.DEPTH_COMPONENT24, format: gl.DEPTH_COMPONENT, type: gl.UNSIGNED_INT });
    this.#sum = createTexture(gl, this.supported ? { width, height, internal: gl.RGBA16F, format: gl.RGBA, type: gl.HALF_FLOAT } : { width, height, internal: gl.RGBA8, format: gl.RGBA, type: gl.UNSIGNED_BYTE });
    this.#scene = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.#scene);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.#color, 0); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.TEXTURE_2D, this.#depth, 0);
    this.#total = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, this.#total); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.#sum, 0);
  }
  begin(background: Color): void { this.bind(); clear(this.#screen.gl, this.width, this.height, background); }
  bind(): void { const gl = this.#screen.gl; gl.bindFramebuffer(gl.FRAMEBUFFER, this.#scene); gl.viewport(0, 0, this.width, this.height); }
  get usedWidth(): number { return this.width; }
  get usedHeight(): number { return this.height; }
  /** Legt die gerade gezeichnete Aufnahme zur Summe. "lens" beschreibt die Kamera, "radius" den Umkreis der Schattierung in mm. */
  gather(lens: readonly [number, number, number, number], radius: number, strength: number, pixels: number): void {
    const gl = this.#screen.gl, p = this.#gather;
    gl.bindFramebuffer(gl.FRAMEBUFFER, this.#total); gl.viewport(0, 0, this.width, this.height); this.#screen.prepare();
    if (this.count) { gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); } else gl.disable(gl.BLEND);
    gl.useProgram(p.handle);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, this.#color); gl.uniform1i(p.uniform('uImage'), 0);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, this.#depth); gl.uniform1i(p.uniform('uDepth'), 1);
    gl.uniform2f(p.uniform('uUsed'), 1, 1); gl.uniform4f(p.uniform('uLens'), ...lens); gl.uniform4f(p.uniform('uShade'), radius, strength, this.count, pixels);
    gl.drawArrays(gl.TRIANGLES, 0, 3); this.count++;
  }
  /** Zeigt den Mittelwert auf der gerade gebundenen Fläche. */
  show(opacity = 1): void { if (this.#sum && this.count) this.#screen.show(this.#sum, this.width, this.height, this.width, this.height, 1 / this.count, opacity); }
  #free(): void {
    const gl = this.#screen.gl;
    for (const t of [this.#color, this.#depth, this.#sum]) gl.deleteTexture(t);
    gl.deleteFramebuffer(this.#scene); gl.deleteFramebuffer(this.#total);
    this.#color = this.#depth = this.#sum = this.#scene = this.#total = null; this.width = this.height = this.count = 0;
  }
  dispose(): void { this.#free(); this.#screen.gl.deleteProgram(this.#gather.handle); }
}
