// Lädt Anzeigepakete: grobe Stufen zuerst, darin große Teile zuerst. Wechselt das Modell, bricht alles ab, was noch aussteht.
import type { Scene } from '@plm/contracts';
import type { DecodeJob, Decoded } from './decode.ts';

/** "shapes" nennt wie im Vertrag je Stelle im Paket die Form der Szene, -1 = wird nicht gebraucht. */
export interface LoadPlan { packs: { sha256: string; level: number; bytes: number; shapes: number[] }[]; bytes: number; skipped: number }
/** Reihenfolge der Pakete. "size" ist je Form der Durchmesser des größten damit verbauten Teils, 0 = nicht verbaut. "budget" begrenzt den Grafikspeicher in Byte. */
export function planPacks(scene: Pick<Scene, 'packs' | 'shapes'>, size: ArrayLike<number>, budget = Infinity): LoadPlan {
  const list = scene.packs.map(p => { let most = 0; const shapes = p.shapes.map(s => { const d = size[s] ?? 0; if (d > most) most = d; return d > 0 ? s : -1; }); return { ...p, shapes, size: most }; }).filter(p => p.size > 0).sort((a, b) => b.level - a.level || b.size - a.size);
  const packs: LoadPlan['packs'] = []; let used = 0, skipped = 0;
  for (const p of list) {
    // Ein Streifen braucht etwa 1,4 Ecken zu 8 Byte je Dreieck, dazu Auffüllung.
    const need = p.shapes.reduce((n, s) => n + (s < 0 ? 0 : scene.shapes[s]!.triangles[p.level]! * 12.5), 0);
    if (p.level < 2 && used + need > budget) { skipped++; continue; }
    used += need; packs.push({ sha256: p.sha256, level: p.level, bytes: p.bytes, shapes: p.shapes });
  }
  return { packs, bytes: packs.reduce((n, p) => n + p.bytes, 0), skipped };
}

/** Wandelt Pakete im Hintergrund um. Geht das nicht, auf der Seite selbst. */
export class Decoder {
  #workers: Worker[] = []; #next = 0; #id = 0; #broken = false; readonly #waiting = new Map<number, { resolve: (d: Decoded) => void; reject: (e: Error) => void }>();
  constructor(count = Math.min(3, Math.max(1, (globalThis.navigator?.hardwareConcurrency ?? 2) - 2))) {
    try { for (let k = 0; k < count; k++) this.#workers.push(this.#start()); } catch { this.#fallback(); }
  }
  #start(): Worker {
    const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
    w.onmessage = (e: MessageEvent<{ done?: Decoded; id?: number; error?: string }>) => { const id = e.data.done?.id ?? e.data.id!, p = this.#waiting.get(id); this.#waiting.delete(id); if (e.data.done) p?.resolve(e.data.done); else p?.reject(new Error(e.data.error)); };
    w.onerror = () => this.#fallback();
    return w;
  }
  #fallback(): void { this.#broken = true; for (const w of this.#workers) w.terminate(); this.#workers = []; for (const p of this.#waiting.values()) p.reject(new RetryError()); this.#waiting.clear(); }
  async decode(job: Omit<DecodeJob, 'id'>): Promise<Decoded> {
    const id = this.#id++;
    if (!this.#broken && this.#workers.length) {
      try { return await new Promise<Decoded>((resolve, reject) => { this.#waiting.set(id, { resolve, reject }); this.#workers[this.#next++ % this.#workers.length]!.postMessage({ ...job, id }); }); }
      catch (e) { if (!(e instanceof RetryError)) throw e; }
    }
    const { decodePack } = await import('./decode.ts');
    return decodePack({ ...job, id });
  }
  dispose(): void { for (const w of this.#workers) w.terminate(); this.#workers = []; this.#waiting.clear(); }
}
class RetryError extends Error {}

export interface LoadJob {
  plan: LoadPlan; frames: Float64Array; decoder: Pick<Decoder, 'decode'>; fetchPack: (sha256: string) => Promise<ArrayBuffer>;
  onPack: (pack: Decoded, level: number) => void; onProgress: (loaded: number, total: number) => void; signal: AbortSignal;
}
const pause = (ms: number): Promise<void> => new Promise(r => setTimeout(r, ms));
/** Sechs Abrufe gleichzeitig. Ein Paket, das nicht kommt, wird zweimal erneut versucht, die übrigen laden weiter. Am Ende meldet ein Fehler, was fehlt. */
export async function loadPacks({ plan, frames, decoder, fetchPack, onPack, onProgress, signal }: LoadJob, parallel = 6, retryMs = 400): Promise<void> {
  let next = 0, loaded = 0; const failed: unknown[] = [];
  onProgress(0, plan.bytes);
  const work = async (): Promise<void> => {
    while (next < plan.packs.length && !signal.aborted) {
      const pack = plan.packs[next++]!, wanted = Int32Array.from(pack.shapes), own = new Float64Array(wanted.length * 4);
      wanted.forEach((s, i) => { if (s >= 0) own.set(frames.subarray(s * 4, s * 4 + 4), i * 4); });
      for (let attempt = 0; ; attempt++) {
        try {
          const buffer = await fetchPack(pack.sha256); if (signal.aborted) return;
          const done = await decoder.decode({ buffer, wanted, frames: own }); if (signal.aborted) return;
          onPack(done, pack.level); break;
        } catch (e) { if (signal.aborted) return; if (attempt >= 2) { failed.push(e); break; } await pause(retryMs * 3 ** attempt); }
      }
      loaded += pack.bytes; onProgress(loaded, plan.bytes);
    }
  };
  await Promise.all(Array.from({ length: Math.min(parallel, plan.packs.length) }, work));
  if (!signal.aborted && failed.length) throw new Error(`${failed.length} von ${plan.packs.length} Teilen des 3D-Modells konnten nicht geladen werden.`, { cause: failed[0] });
}
