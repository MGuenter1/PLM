import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { access, mkdir, open, readdir, readFile, rename, rm, stat, statfs } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { Readable } from 'node:stream';
import { ProblemError } from '@plm/core';
import type { FileStore, UploadStore } from '@plm/core/runtime';

const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === 'ENOENT';
const guard = (text: string, form: RegExp) => { if (!form.test(text)) throw new ProblemError('not_found'); return text; };

/**
 * Schreibt erst daneben, dann in einem Schritt an den endgültigen Platz. Ein Absturz hinterlässt nie eine halbe Datei.
 * `sync` wartet, bis der Inhalt wirklich auf dem Datenträger liegt.
 */
async function writeAtomic(dir: string, data: AsyncIterable<Uint8Array> | Uint8Array, target: (sha256: string) => string): Promise<{ sha256: string; size: number }> {
  await mkdir(dir, { recursive: true });
  const temporary = join(dir, `.${randomUUID()}`), hash = createHash('sha256'), file = await open(temporary, 'wx');
  let size = 0;
  try {
    for await (const part of data instanceof Uint8Array ? [data] : data) { hash.update(part); size += part.byteLength; await file.writeFile(part); }
    await file.sync();
    await file.close();
    const sha256 = hash.digest('hex'), path = target(sha256);
    await mkdir(resolve(path, '..'), { recursive: true });
    await rename(temporary, path);
    return { sha256, size };
  } catch (error) { await file.close().catch(() => {}); await rm(temporary, { force: true }); throw error; }
}

/** Dateien in einem Ordner, benannt nach ihrer Prüfsumme: gleicher Inhalt liegt nur einmal da, nichts wird je überschrieben. */
export function diskFiles(root: string): FileStore {
  const pathOf = (sha256: string) => { guard(sha256, /^[0-9a-f]{64}$/); return join(root, 'blobs', sha256.slice(0, 2), sha256); };
  return {
    put: data => writeAtomic(join(root, 'tmp'), data, pathOf),
    async get(sha256) {
      const path = pathOf(sha256);
      await access(path).catch(() => { throw new ProblemError('not_found'); });
      return Readable.toWeb(createReadStream(path, { highWaterMark: 256 * 1024 })) as ReadableStream<Uint8Array>;
    },
    has: sha256 => access(pathOf(sha256)).then(() => true, () => false),
    async drop(sha256, before) { const path = pathOf(sha256), info = await stat(path).catch(() => null); if (info && info.mtime < before) await rm(path, { force: true }); },
    async free() { const s = await statfs(root); return s.bavail * s.bsize; },
  };
}

/** Teile laufender Übertragungen, je Übertragung ein Ordner */
export function diskUploads(root: string): UploadStore {
  const dirOf = (id: string) => join(root, 'uploads', guard(id, /^[0-9a-f-]{36}$/));
  return {
    async write(id, nr, data) { await writeAtomic(dirOf(id), data, () => join(dirOf(id), String(nr))); },
    async list(id) {
      try { return await Promise.all((await readdir(dirOf(id))).filter(name => /^\d+$/.test(name)).map(async name => ({ nr: Number(name), size: (await stat(join(dirOf(id), name))).size }))); }
      catch (error) { if (missing(error)) return []; throw error; }
    },
    read: (id, nr) => readFile(join(dirOf(id), String(nr))),
    remove: id => rm(dirOf(id), { recursive: true, force: true }),
  };
}
