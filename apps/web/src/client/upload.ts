import type { Client, Output } from '@plm/contracts';

const HASH_LIMIT = 256 * 1024 * 1024, PARALLEL = 3;
async function sha256Of(file: Blob): Promise<string | undefined> {
  // Ohne HTTPS bietet der Browser keine Prüfsumme an. Dann prüft allein der Server.
  if (file.size > HASH_LIMIT || !globalThis.crypto?.subtle) return undefined;
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer())), b => b.toString(16).padStart(2, '0')).join('');
}

/** Lädt eine Datei in Teilen hoch, für beide Adapter gleich. Liegt der Inhalt schon vor, wird nichts übertragen. */
export async function uploadInParts(call: Client['call'], put: (upload: string, nr: number, data: ArrayBuffer) => Promise<void>, file: Blob, name: string, onProgress: (share: number) => void = () => {}): Promise<Output<'uploadFinish'>> {
  const sha256 = await sha256Of(file), begun = await call('uploadStart', { body: { name, size: file.size, ...(sha256 && { sha256 }) } });
  if (!('chunkSize' in begun)) { onProgress(1); return begun; }
  const count = Math.ceil(file.size / begun.chunkSize), open = Array.from({ length: count }, (_, nr) => nr).filter(nr => !begun.received.includes(nr));
  let done = count - open.length;
  const worker = async () => {
    for (let nr = open.shift(); nr !== undefined; nr = open.shift()) {
      await put(begun.id, nr, await file.slice(nr * begun.chunkSize, (nr + 1) * begun.chunkSize).arrayBuffer());
      onProgress(++done / count * .98);
    }
  };
  await Promise.all(Array.from({ length: Math.min(PARALLEL, open.length) }, worker));
  const info = await call('uploadFinish', { upload: begun.id, body: {} });
  onProgress(1);
  return info;
}
