import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeStream } from 'node:stream/web';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import * as contract from '@plm/contracts';
import { ERRORS, EXAMPLES } from '@plm/contracts/examples';
import { openApi } from '@plm/contracts/openapi';
import { CHUNK_SIZE, fileAccess, isWrite, ProblemError, toProblem, type App } from '@plm/core';
import type { Db, FileStore } from '@plm/core/runtime';
import type { Auth } from './auth.ts';
import { createLimit } from './limits.ts';
import { serveWeb } from './web.ts';

const { routes } = contract;
type RouteName = contract.RouteName;

export interface ServerOptions { /** Zahl der Proxys davor. Nur dann gilt die Adresse, die sie melden. */ proxies?: number; /** Adresse im Browser. Mit https verlangt der Server sie auch künftig. */ publicUrl?: string | undefined; app: App; db: Db; files: FileStore; auth: Auth; /** Ordner der gebauten Oberfläche */ web?: string | undefined; logger?: boolean }

/** Medientypen, die der Browser anzeigen darf. Alles andere wird nur heruntergeladen, sonst könnte eine hochgeladene Seite im Namen des Systems laufen. */
const INLINE = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf', 'model/gltf-binary', 'text/plain']);
const HEARTBEAT_MS = 25_000, SLOW_BYTES = 4 * 1024 * 1024;

/** Fehler von Fastify selbst: kaputtes JSON, zu großer Inhalt, unbekannter Typ */
const translate = (error: unknown): unknown => {
  const status = (error as { statusCode?: number }).statusCode;
  if (error instanceof ProblemError || !status || status >= 500) return error;
  if (status === 413) return new ProblemError('too_large', { cause: error });
  return new ProblemError('validation', { text: { de: 'Diese Anfrage ist nicht lesbar.', en: 'This request cannot be read.' }, cause: error });
};

/** HTTP-Adapter: jede Route des Vertrags unter ihrer Adresse, dazu Dateien, Teile beim Hochladen und Live-Meldungen. */
export async function buildServer({ app, db, files, auth, web, logger = false, proxies = 0, publicUrl }: ServerOptions): Promise<FastifyInstance> {
  const server = Fastify({ logger: logger ? { redact: ['req.headers.cookie', 'req.headers.authorization'] } : false, bodyLimit: 20 * 1024 * 1024, genReqId: () => randomUUID(), requestIdHeader: false, trustProxy: proxies > 0 && ((_address: string, hop: number) => hop < proxies), routerOptions: { maxParamLength: 200 }, forceCloseConnections: true });
  // Großzügig genug für jede Arbeit am Bildschirm, auch für große 3D-Modelle aus vielen Dateien. Es bremst nur Skripte, die den Server sonst allein beschäftigen.
  const perUser = createLimit(6000, 20);
  const userOf = async (request: FastifyRequest): Promise<number> => { const id = await auth.userId(request); if (id === null) throw new ProblemError('unauthenticated'); if (!perUser.take(String(id))) throw new ProblemError('too_many'); return id; };
  const fixed = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'x-frame-options': 'DENY', 'cross-origin-opener-policy': 'same-origin', 'cross-origin-resource-policy': 'same-origin', 'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()', ...(publicUrl?.startsWith('https:') && { 'strict-transport-security': 'max-age=31536000' }) };

  server.addContentTypeParser('application/octet-stream', { parseAs: 'buffer', bodyLimit: CHUNK_SIZE + 1024 }, (_, body, done) => done(null, body));
  server.setErrorHandler((error, request, reply) => {
    const problem = toProblem(translate(error), request.id);
    if (problem.status === 429) reply.header('retry-after', 30);
    if (problem.status >= 500) request.log.error(error);
    reply.status(problem.status).send(problem);
  });
  server.addHook('onRequest', async (request, reply) => {
    reply.headers({ ...fixed, 'x-request-id': request.id });
    // Fremde Seiten dürfen im Namen einer angemeldeten Person nichts ändern
    const { origin, host } = request.headers;
    if (request.method !== 'GET' && request.method !== 'HEAD' && ((origin && URL.parse(origin)?.host !== host) || request.headers['sec-fetch-site'] === 'cross-site')) throw new ProblemError('forbidden');
  });

  for (const [name, route] of Object.entries(routes) as [RouteName, (typeof routes)[RouteName]][]) {
    server.route({
      method: route.method, url: route.path,
      handler: async (request, reply) => {
        const given = request.headers['x-request-id'], requestId = isWrite(name) && typeof given === 'string' ? given : undefined;
        const out = await app.callRaw(name, { ...request.query as object, ...request.params as object, body: request.body ?? {} }, { userId: await userOf(request), requestId });
        return reply.header('cache-control', 'no-store').send(out);
      },
    });
  }

  server.put<{ Params: { upload: string; nr: string } }>('/api/uploads/:upload/:nr', { bodyLimit: CHUNK_SIZE + 1024 }, async (request, reply) => {
    const userId = await userOf(request);
    if (!Buffer.isBuffer(request.body) || !/^\d{1,6}$/.test(request.params.nr)) throw new ProblemError('validation');
    await app.writeChunk(request.params.upload, Number(request.params.nr), request.body, { userId });
    return reply.status(204).send();
  });

  server.get<{ Params: { sha256: string }; Querystring: { name?: string } }>('/api/files/:sha256', async (request, reply) => {
    const userId = await userOf(request), { sha256 } = request.params, allowed = await fileAccess(app.context(userId), sha256);
    const [blob] = allowed ? await db.query<{ media: string; size: number }>('select media_type as media, size from blob where sha256 = $1', [sha256]) : [];
    if (!allowed || !blob) throw new ProblemError('not_found');
    if (allowed.hidden.length) {
      // Im Paket liegen auch Formen gesperrter Modelle: die kommen heraus. Das Ergebnis gilt nur für diese Person und nur jetzt.
      const { withoutShapes } = await import('@plm/viewer/filter'), part = await withoutShapes(await new Response(await files.get(sha256) as never).arrayBuffer(), allowed.hidden);
      return reply.headers({ 'cache-control': 'private, no-store', 'content-type': 'application/octet-stream', 'content-security-policy': "sandbox; default-src 'none'" }).send(Buffer.from(part.buffer));
    }
    const show = INLINE.has(blob.media), name = typeof request.query.name === 'string' ? request.query.name.slice(0, 200) : '';
    // Der Inhalt zu einer Prüfsumme ändert sich nie: der Browser darf ihn für immer behalten
    reply.headers({ 'cache-control': 'private, max-age=31536000, immutable', etag: `"${sha256}"`, 'content-type': show ? blob.media : 'application/octet-stream', 'content-length': blob.size, 'content-security-policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'", ...((!show || name) && { 'content-disposition': `${show ? 'inline' : 'attachment'}${name ? `; filename*=UTF-8''${encodeURIComponent(name)}` : ''}` }) });
    if (request.headers['if-none-match'] === `"${sha256}"`) return reply.status(304).removeHeader('content-length').send();
    return reply.send(Readable.fromWeb(await files.get(sha256) as NodeStream));
  });

  server.get('/api/events', async (request, reply) => {
    const userId = await userOf(request), out = reply.raw;
    reply.hijack();
    out.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive', 'x-accel-buffering': 'no' });
    out.write('retry: 2000\n\n: verbunden\n\n');
    // Wer nicht nachkommt, wird getrennt und liest beim Wiederverbinden neu ein
    const send = (text: string) => { if (out.writableLength > SLOW_BYTES) out.destroy(); else out.write(text); };
    const off = app.subscribe(userId, event => send(`data: ${JSON.stringify(event)}\n\n`)), beat = setInterval(() => { send(': da\n\n'); auth.userId(request, true).then(id => { if (id !== userId) out.destroy(); }, () => out.destroy()); }, HEARTBEAT_MS);
    out.on('close', () => { clearInterval(beat); off(); });
    out.on('error', () => out.destroy());
  });

  const given = { calls: EXAMPLES, errors: ERRORS }, described = { de: JSON.stringify(openApi(contract, 'de', given)), en: JSON.stringify(openApi(contract, 'en', given)) };
  server.get<{ Querystring: { lang?: string } }>('/api/openapi.json', async (request, reply) => { await userOf(request); return reply.type('application/json; charset=utf-8').send(described[request.query.lang === 'en' ? 'en' : 'de']); });
  server.get('/health', async () => { await db.query('select 1 as ok'); return { ok: true }; });
  auth.register(server);
  server.addHook('onClose', async () => { await auth.close?.(); });

  const page = web && existsSync(join(web, 'index.html')) ? serveWeb(server, web) : () => false;
  server.setNotFoundHandler((request, reply) => { if (!page(request, reply)) reply.status(404).send(toProblem(new ProblemError('not_found'), request.id)); });
  return server;
}
