// Kleine Helfer rund um WebGL 2.
export type GL = WebGL2RenderingContext;

export interface Program { handle: WebGLProgram; uniform(name: string): WebGLUniformLocation | null }

export function createProgram(gl: GL, vertex: string, fragment: string, defines: Record<string, string | number | boolean> = {}): Program {
  const head = '#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp usampler2D;\n' + Object.entries(defines).filter(([, v]) => v !== false).map(([k, v]) => `#define ${k} ${v === true ? 1 : v}\n`).join('');
  const handle = gl.createProgram();
  if (!handle) throw new Error('Grafikprogramm konnte nicht angelegt werden.');
  const shaders = ([[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const).map(([type, source]) => {
    const s = gl.createShader(type)!;
    gl.shaderSource(s, head + source); gl.compileShader(s); gl.attachShader(handle, s);
    return s;
  });
  gl.linkProgram(handle);
  if (!gl.getProgramParameter(handle, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error('Grafikprogramm fehlerhaft: ' + [gl.getProgramInfoLog(handle), ...shaders.map(s => gl.getShaderInfoLog(s))].filter(Boolean).join('\n'));
  for (const s of shaders) gl.deleteShader(s);
  const cache = new Map<string, WebGLUniformLocation | null>();
  return { handle, uniform(name) { let u = cache.get(name); if (u === undefined) { u = gl.getUniformLocation(handle, name); cache.set(name, u); } return u; } };
}

export interface TextureOptions { width: number; height: number; internal: number; format: number; type: number; filter?: number; data?: ArrayBufferView | null }
export function createTexture(gl: GL, o: TextureOptions): WebGLTexture {
  const t = gl.createTexture()!, filter = o.filter ?? gl.NEAREST;
  gl.bindTexture(gl.TEXTURE_2D, t);
  gl.texStorage2D(gl.TEXTURE_2D, 1, o.internal, o.width, o.height);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  if (o.data) gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, o.width, o.height, o.format, o.type, o.data);
  return t;
}

/** Name der Grafikkarte, soweit der Browser ihn verrät. */
export function gpuName(gl: GL): string {
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return String((ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) || gl.getParameter(gl.RENDERER) || 'unbekannt');
}
