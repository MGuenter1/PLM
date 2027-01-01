// Ersatz für apps/converter in der Vorschau: wandelt 3D-Dateien in einem eigenen Worker um, damit die Datenbank weiterläuft und ein Absturz nichts mitreißt.
import { scenePicture, type FileError, type Step, type Unit } from '@plm/convert';
import { ProblemError } from '@plm/core';
import type { Converted, Converter } from '@plm/core/converted';
import type { FileStore } from '@plm/core/runtime';

export interface Task { name: string; format: string; bytes: Uint8Array<ArrayBuffer>; unit?: Unit }
export type Message = { progress: number; step: Step } | { hashes: string[] } | { result: Converted; blobs: [string, Uint8Array][] } | { error: { de: string; en: string }; code: FileError['code'] };

const MAX_MB = 50, MINUTES = 5, text = (de: string, en: string) => ({ text: { de, en } });
export const browserConverter = (files: FileStore, start = () => new Worker(new URL('./convert-worker.ts', import.meta.url), { type: 'module' })): Converter => ({
  picture: scenePicture,
  async convert(file, options) {
    if (!file.size) throw new ProblemError('validation', text('Die Datei ist leer.', 'The file is empty.'));
    if (file.size > MAX_MB * 1e6) throw new ProblemError('too_large', text(`Die Vorschau im Browser liest Dateien bis ${MAX_MB} MB. Größere Baugruppen liest der Server.`, `The browser preview reads files up to ${MAX_MB} MB. Larger assemblies are read by the server.`));
    const bytes = new Uint8Array(await new Response(await files.get(file.sha256) as ReadableStream<Uint8Array<ArrayBuffer>>).arrayBuffer()), worker = start();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const { result, blobs } = await new Promise<{ result: Converted; blobs: [string, Uint8Array][] }>((done, fail) => {
        timer = setTimeout(() => fail(new ProblemError('too_large', text(`Die Umwandlung hat länger als ${MINUTES} Minuten gedauert und wurde beendet.`, `The conversion took longer than ${MINUTES} minutes and was stopped.`))), MINUTES * 60_000);
        worker.onerror = event => { event.preventDefault(); console.error(event.message); fail(new ProblemError('validation', text('Die Datei ließ sich im Browser nicht umwandeln. Vermutlich ist sie beschädigt oder zu groß.', 'The file could not be converted in the browser. It is probably damaged or too large.'))); };
        worker.onmessage = ({ data: m }: MessageEvent<Message>) => {
          if ('result' in m) done(m);
          else if ('error' in m) fail(new ProblemError(m.code, { text: m.error }));
          else if ('hashes' in m) options.known(m.hashes).then(known => worker.postMessage([...known]), fail);
          else Promise.resolve(options.progress(m.progress, m.step)).catch(fail);
        };
        worker.postMessage({ name: file.name, format: file.format, bytes, ...(options.unit && { unit: options.unit }) } satisfies Task, [bytes.buffer]);
      });
      // Erst jetzt in den Speicher: ein abgebrochener Lauf hinterlässt nichts
      const images = new Set(result.shapes.flatMap(s => s?.ready ? [s.ready.thumbnail] : []));
      for (const [sha, data] of blobs) await options.save(data, images.has(sha) ? 'image/png' : 'model/gltf-binary');
      return result;
    } finally { clearTimeout(timer); worker.terminate(); }
  },
});
