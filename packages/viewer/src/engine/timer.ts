// Reine Rechenzeit der Grafikkarte, sofern der Browser sie verrät (Chrome und Edge meist ja, Safari nein).
import type { GL } from './gl.ts';

export class GpuTimer {
  readonly supported: boolean;
  /** letzter fertiger Messwert in ms */
  latest: number | undefined;
  readonly #gl: GL; readonly #ext: { TIME_ELAPSED_EXT: number; GPU_DISJOINT_EXT: number } | null; #queries: WebGLQuery[] = []; #active = false;
  constructor(gl: GL) { this.#gl = gl; this.#ext = gl.getExtension('EXT_disjoint_timer_query_webgl2') as never; this.supported = !!this.#ext; }
  begin(): void {
    if (!this.#ext || this.#active || this.#queries.length > 4) return;
    const q = this.#gl.createQuery()!;
    this.#gl.beginQuery(this.#ext.TIME_ELAPSED_EXT, q); this.#queries.push(q); this.#active = true;
  }
  end(): number | undefined {
    const gl = this.#gl, ext = this.#ext;
    if (!ext) return undefined;
    if (this.#active) { gl.endQuery(ext.TIME_ELAPSED_EXT); this.#active = false; }
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) { for (const q of this.#queries) gl.deleteQuery(q); this.#queries = []; return this.latest; }
    while (this.#queries.length && gl.getQueryParameter(this.#queries[0]!, gl.QUERY_RESULT_AVAILABLE)) { const q = this.#queries.shift()!; this.latest = (gl.getQueryParameter(q, gl.QUERY_RESULT) as number) / 1e6; gl.deleteQuery(q); }
    return this.latest;
  }
}
