// Liefert die gebaute Vorschau aus einem Unterordner aus, ohne Zugriff nach außen, so wie der Artifact-Dienst es tut.
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { join, normalize } from 'node:path';

const root = new URL('../apps/preview/dist/', import.meta.url).pathname, port = Number(process.env.PORT ?? 4174);
const MEDIA: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', wasm: 'application/wasm', woff2: 'font/woff2', webp: 'image/webp', glb: 'model/gltf-binary', json: 'application/json' };
createServer(async (request, response) => {
  const path = decodeURIComponent(new URL(request.url!, 'http://x').pathname).replace(/^\/vorschau\//, '');
  try {
    const body = await readFile(join(root, normalize(`/${path || 'index.html'}`)));
    response.writeHead(200, { 'content-type': MEDIA[path.split('.').at(-1) || 'html'] ?? MEDIA['html']!, 'content-security-policy': "default-src 'self' blob: data:; script-src 'self' 'unsafe-inline' 'unsafe-eval' blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' blob: data:" });
    response.end(body);
  } catch { response.writeHead(404); response.end(); }
}).listen(port, '127.0.0.1', () => console.log(`Vorschau unter http://127.0.0.1:${port}/vorschau/`));
