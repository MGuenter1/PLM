import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { constants, brotliCompressSync, gzipSync } from 'node:zlib';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

const MEDIA: Record<string, string> = { html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', css: 'text/css; charset=utf-8', svg: 'image/svg+xml', png: 'image/png', webp: 'image/webp', woff2: 'font/woff2', wasm: 'application/wasm', json: 'application/json', txt: 'text/plain; charset=utf-8' };
const PACKED = new Set(['html', 'js', 'css', 'svg', 'json', 'wasm', 'txt']);
const PAGE_RULES = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; font-src 'self'; connect-src 'self' blob:; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'";

/**
 * Liefert die gebaute Oberfläche aus dem Arbeitsspeicher, einmal beim Start gepackt. Ausgeliefert wird nur,
 * was beim Start im Ordner lag: ein Pfad aus dem Netz berührt nie den Datenträger.
 * Gibt zurück, ob eine unbekannte Adresse zur Oberfläche gehört.
 */
export function serveWeb(server: FastifyInstance, root: string): (request: FastifyRequest, reply: FastifyReply) => boolean {
  let page: ((request: FastifyRequest, reply: FastifyReply) => unknown) | undefined;
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name), url = path.slice(root.length).replaceAll('\\', '/').replace(/^\/*/, '/'), ext = entry.name.split('.').at(-1)!, plain = readFileSync(path);
    const bodies = { identity: plain, ...(PACKED.has(ext) && { gzip: gzipSync(plain, { level: 9 }), br: brotliCompressSync(plain, { params: { [constants.BROTLI_PARAM_QUALITY]: 9 } }) }) } as Record<string, Buffer>;
    // Dateien unter assets/ tragen eine Prüfsumme im Namen und bleiben ein Jahr im Browser, die Startseite nie
    const headers = { 'content-type': MEDIA[ext] ?? 'application/octet-stream', 'cache-control': url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache', vary: 'accept-encoding', ...(ext === 'html' && { 'content-security-policy': PAGE_RULES }) };
    const answer = (request: FastifyRequest, reply: FastifyReply) => {
      const accepts = String(request.headers['accept-encoding'] ?? ''), how = bodies['br'] && /\bbr\b/.test(accepts) ? 'br' : bodies['gzip'] && /\bgzip\b/.test(accepts) ? 'gzip' : 'identity';
      reply.headers(headers);
      if (how !== 'identity') reply.header('content-encoding', how);
      return reply.send(bodies[how]);
    };
    server.get(url, answer);
    if (url === '/index.html') { page = answer; server.get('/', answer); }
  }
  // Adressen der Oberfläche wie /bauteile/17 zeigen die Startseite, der Rest geschieht im Browser
  return (request, reply) => { if (!page || request.method !== 'GET' || /^\/(api|auth|assets)\//.test(request.url) || !String(request.headers.accept ?? '').includes('text/html')) return false; page(request, reply); return true; };
}
