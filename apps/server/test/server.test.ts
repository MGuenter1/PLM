import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { routes } from '@plm/contracts';
import { buildServer } from '@plm/server';
import { devAuth } from '@plm/server/auth';
import { diskFiles, diskUploads } from '@plm/server/stores';
import { startSystem, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem, server: FastifyInstance, dir: string, cookie: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'plm-'));
  await mkdir(join(dir, 'web/assets'), { recursive: true });
  await writeFile(join(dir, 'web/index.html'), '<!doctype html><title>PLM</title>'); await writeFile(join(dir, 'web/assets/app-1a2b.js'), 'export {}');
  await writeFile(join(dir, 'geheim.txt'), 'geheim');
  const files = diskFiles(dir);
  s = await startSystem({ files, uploads: diskUploads(dir) });
  server = await buildServer({ app: s.app, db: s.db, files, auth: devAuth(s.db), web: join(dir, 'web') });
  cookie = await signIn('dev:alle');
});
afterAll(async () => { await server?.close(); await s?.stop(); await rm(dir, { recursive: true, force: true }); });
const signIn = async (who: keyof TestSystem['user']) => String((await server.inject({ method: 'POST', url: '/auth/login', payload: { userId: s.user[who] } })).headers['set-cookie']).split(';')[0]!;
const get = (url: string, headers: Record<string, string> = {}) => server.inject({ url, headers: { cookie, ...headers } });

describe('Server', () => {
  it('bietet jede Route des Vertrags an', () => { for (const [name, r] of Object.entries(routes)) expect(server.hasRoute({ method: r.method, url: r.path }), name).toBe(true); });
  it('beschreibt die Schnittstelle', async () => { const r = await get('/api/openapi.json?lang=en'); expect(r.json()).toMatchObject({ openapi: '3.1.0', paths: { '/api/parts/{id}': { get: { summary: 'Read a part with one revision' } } } }); expect(r.json()).toMatchObject({ security: [{ token: [] }], paths: { '/api/parts': { post: { requestBody: { content: { 'application/json': { examples: { example: { value: { classKey: 'zahnrad' } } } } } } } } } }); expect((await server.inject({ url: '/api/openapi.json' })).statusCode).toBe(401); });
  it('verlangt eine Anmeldung und erkennt gefälschte und abgemeldete Sitzungen', async () => {
    for (const bad of ['', cookie.slice(0, -2) + 'xx', `plm_session=${s.user['dev:alle']}.9999999999999~`, 'plm_session=']) {
      expect((await server.inject({ url: '/api/config', headers: { cookie: bad } })).json(), bad).toMatchObject({ code: 'unauthenticated', status: 401 });
      expect((await server.inject({ url: '/api/events', headers: { cookie: bad } })).statusCode).toBe(401);
    }
    expect((await server.inject({ method: 'POST', url: '/auth/login', payload: { userId: 99999 } })).statusCode).toBe(401);
    const set = String((await server.inject({ method: 'POST', url: '/auth/login', payload: { userId: s.user['dev:leser'] } })).headers['set-cookie']);
    expect(set).toMatch(/HttpOnly; SameSite=Lax/);
  });
  it('nimmt keine Änderung von einer fremden Seite an', async () => {
    const send = (origin: string) => server.inject({ method: 'PATCH', url: '/api/me', headers: { cookie, origin, host: 'plm.firma.example' }, payload: { settings: { x: 1 } } });
    expect((await send('https://boese.example')).statusCode).toBe(403);
    expect((await send('null')).statusCode).toBe(403);
    expect((await send('https://plm.firma.example')).statusCode).toBe(200);
  });
  it('führt eine Änderung mit derselben Kennung nur einmal aus', async () => {
    const id = randomUUID(), send = (value: number) => server.inject({ method: 'PATCH', url: '/api/me', headers: { cookie, 'x-request-id': id }, payload: { settings: { wert: value } } });
    const [a, b] = await Promise.all([send(1), send(1)]);
    expect([a!.statusCode, b!.statusCode]).toEqual([200, 200]);
    expect((await send(2)).json()).toMatchObject({ code: 'validation' });
    expect((await server.inject({ method: 'PATCH', url: '/api/me', headers: { cookie, 'x-request-id': 'keine' }, payload: {} })).statusCode).toBe(422);
  });
  it('antwortet auf unlesbare und unbekannte Anfragen in der Form des Vertrags', async () => {
    expect((await server.inject({ method: 'POST', url: '/api/parts/query', headers: { cookie, 'content-type': 'application/json' }, payload: '{kaputt' })).json()).toMatchObject({ code: 'validation', status: 422 });
    expect((await server.inject({ method: 'POST', url: '/api/parts/query', headers: { cookie, 'content-type': 'application/json' }, payload: `"${'x'.repeat(21 * 1024 * 1024)}"` })).json()).toMatchObject({ code: 'too_large', status: 413 });
    expect((await get('/api/gibt-es-nicht')).json()).toMatchObject({ code: 'not_found', requestId: expect.any(String) });
  });
  it('liefert Dateien unveränderlich aus und führt hochgeladene Seiten nie aus', async () => {
    const upload = async (name: string, text: string) => {
      const headers = { cookie }, begun = (await server.inject({ method: 'POST', url: '/api/uploads', headers, payload: { name, size: text.length } })).json() as { id: string };
      expect((await server.inject({ method: 'PUT', url: `/api/uploads/${begun.id}/0`, headers: { ...headers, 'content-type': 'application/octet-stream' }, payload: Buffer.from(text) })).statusCode).toBe(204);
      return (await server.inject({ method: 'POST', url: `/api/uploads/${begun.id}/finish`, headers, payload: {} })).json() as { sha256: string };
    };
    const html = await upload('seite.html', '<script>alert(1)</script>'), png = await upload('bild.png', 'kein echtes Bild');
    const page = await get(`/api/files/${html.sha256}?name=seite.html`);
    expect(page.headers).toMatchObject({ 'content-type': 'application/octet-stream', 'content-disposition': "attachment; filename*=UTF-8''seite.html", 'x-content-type-options': 'nosniff' });
    expect(page.headers['content-security-policy']).toContain('sandbox');
    const image = await get(`/api/files/${png.sha256}`);
    expect(image.headers).toMatchObject({ 'content-type': 'image/png', 'cache-control': 'private, max-age=31536000, immutable' });
    expect((await get(`/api/files/${png.sha256}`, { 'if-none-match': String(image.headers.etag) })).statusCode).toBe(304);
    expect((await get(`/api/files/${'0'.repeat(64)}`)).statusCode).toBe(404);
    expect((await server.inject({ url: `/api/files/${png.sha256}` })).statusCode).toBe(401);
    expect((await readdir(join(dir, 'tmp')))).toEqual([]);
  });
  it('gibt nur Dateien der Oberfläche heraus', async () => {
    const page = await get('/', { 'accept-encoding': 'gzip, br' });
    expect(page.headers).toMatchObject({ 'content-encoding': 'br', 'cache-control': 'no-cache' });
    expect(page.headers['content-security-policy']).toContain("default-src 'self'");
    expect((await get('/assets/app-1a2b.js')).headers['cache-control']).toContain('immutable');
    const html = { accept: 'text/html,*/*' };
    expect((await get('/bauteile/17?rev=4', html)).body).toContain('<title>PLM</title>');
    expect((await get('/api/gibt-es-nicht', html)).statusCode).toBe(404);
    for (const url of ['/../geheim.txt', '/assets/../../geheim.txt', '/%2e%2e/geheim.txt', '/assets/..%2f..%2fgeheim.txt']) expect((await get(url)).statusCode, url).toBe(404);
  });
  it('meldet, ob die Datenbank erreichbar ist', async () => { expect((await server.inject({ url: '/health' })).json()).toEqual({ ok: true }); });
});
