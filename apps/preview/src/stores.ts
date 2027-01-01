import { ProblemError } from '@plm/core';
import type { FileStore, UploadStore } from '@plm/core/runtime';

const wait = <T>(request: IDBRequest<T>) => new Promise<T>((done, fail) => { request.onsuccess = () => done(request.result); request.onerror = () => fail(request.error); });
const collect = async (data: AsyncIterable<Uint8Array> | Uint8Array): Promise<Uint8Array<ArrayBuffer>> => {
  if (data instanceof Uint8Array) return new Uint8Array(data);
  const parts: Uint8Array[] = []; let size = 0;
  for await (const part of data) { parts.push(part); size += part.byteLength; }
  const out = new Uint8Array(size); let at = 0;
  for (const part of parts) { out.set(part, at); at += part.byteLength; }
  return out;
};

export interface BrowserFiles extends FileStore { urls(): Record<string, string>; onNew(run: (sha256: string, url: string) => void): void }
/** Mitgelieferte Dateien der Beispieldaten: Prüfsumme → Adresse */
export type Bundled = Record<string, string>;

/** Dateien im Browser. Mitgeliefertes kommt über das Netz, Hochgeladenes liegt in IndexedDB oder, wo es das nicht gibt, im Arbeitsspeicher. */
export async function browserFiles(name: string | null, bundled: Bundled): Promise<BrowserFiles> {
  const memory = new Map<string, Blob>(), urls: Record<string, string> = { ...bundled }, listeners = new Set<(sha256: string, url: string) => void>();
  let db: IDBDatabase | null = null;
  if (name) {
    const open = indexedDB.open(name, 1);
    open.onupgradeneeded = () => { open.result.createObjectStore('blobs'); };
    db = await wait(open);
    const store = db.transaction('blobs').objectStore('blobs'), [keys, blobs] = await Promise.all([wait(store.getAllKeys()), wait(store.getAll())]);
    keys.forEach((key, i) => { memory.set(String(key), blobs[i] as Blob); });
  }
  const offer = (sha256: string, blob: Blob) => { if (!urls[sha256]) { urls[sha256] = URL.createObjectURL(blob); listeners.forEach(run => run(sha256, urls[sha256]!)); } };
  memory.forEach((blob, sha256) => offer(sha256, blob));
  return {
    async put(data) {
      const bytes = await collect(data), sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');
      if (!urls[sha256]) {
        const blob = new Blob([bytes]);
        if (db) await wait(db.transaction('blobs', 'readwrite').objectStore('blobs').put(blob, sha256));
        memory.set(sha256, blob);
        offer(sha256, blob);
      }
      return { sha256, size: bytes.byteLength };
    },
    async get(sha256) {
      const blob = memory.get(sha256);
      if (blob) return blob.stream();
      const response = bundled[sha256] ? await fetch(bundled[sha256]) : null;
      if (!response?.ok || !response.body) throw new ProblemError('not_found');
      return response.body;
    },
    has: async sha256 => sha256 in urls,
    async drop(sha256) { if (!memory.delete(sha256)) return; if (db) await wait(db.transaction('blobs', 'readwrite').objectStore('blobs').delete(sha256)); URL.revokeObjectURL(urls[sha256]!); delete urls[sha256]; },
    urls: () => urls,
    onNew: run => { listeners.add(run); },
  };
}

/** Teile einer laufenden Übertragung. Sie überleben ein Neuladen nicht, das Hochladen beginnt dann von vorn. */
export function memoryUploads(): UploadStore {
  const all = new Map<string, Map<number, Uint8Array>>();
  return {
    async write(id, nr, data) { (all.get(id) ?? all.set(id, new Map()).get(id)!).set(nr, data); },
    list: async id => [...all.get(id) ?? []].map(([nr, d]) => ({ nr, size: d.byteLength })),
    async read(id, nr) { const part = all.get(id)?.get(nr); if (!part) throw new ProblemError('not_found'); return part; },
    async remove(id) { all.delete(id); },
  };
}
