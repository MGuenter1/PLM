import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { constants, brotliCompressSync, gzipSync } from 'node:zlib';
import type { FastifyInstance } from 'fastify';

const MEDIA: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2', wasm: 'application/wasm', json: 'application/json', txt: 'text/plain; charset=utf-8' };
const PACKED = new Set(['html', 'js', 'css', 'svg', 'json', 'wasm', 'txt']);
const PAGE_RULES = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/**
 * Liefert die gebaute Oberfläche aus dem Arbeitsspeicher, einmal beim Start gepackt. Ausgeliefert wird nur,
 * was beim Start im Ordner lag: ein Pfad aus dem Netz berührt nie den Datenträger.
 */
export function serveWeb(server: FastifyInstance, root: string): void {
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name), url = path.slice(root.length).replaceAll('\\', '/').replace(/^\/*/, '/'), ext = entry.name.split('.').at(-1)!, plain = readFileSync(path);
    const bodies = { identity: plain, ...(PACKED.has(ext) && { gzip: gzipSync(plain, { level: 9 }), br: brotliCompressSync(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) }) } as Record<string, Buffer>;
    // Dateien unter assets/ tragen eine Prüfsumme im Namen und bleiben ein Jahr im Browser, die Startseite nie
    const headers = { 'content-type': MEDIA[ext] ?? 'application/octet-stream', 'cache-control': url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', vary: 'accept-encoding', ...(ext === 'html' && { 'content-security-policy': PAGE_RULES }) };
    for (const address of url === '/index.html' ? ['/', url] : [url]) server.get(address, (request, reply) => {
      const accepts = String(request.headers['accept-encoding'] ?? ''), how = bodies['br'] && /\bbr\b/.test(accepts) ? 'br' : bodies['gzip'] && /\bgzip\b/.test(accepts) ? 'gzip' : 'identity';
      reply.headers(headers);
      if (how !== 'identity') reply.header('content-encoding', how);
      return reply.send(bodies[how]);
    });
  }
}
