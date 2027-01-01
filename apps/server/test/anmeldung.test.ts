import { randomUUID } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Input, RouteName } from '@plm/contracts';
import { ensureAdmin } from '@plm/core';
import { buildServer } from '@plm/server';
import { accountAuth, safePath } from '@plm/server/accounts';
import { companyLogin } from '@plm/server/oidc';
import { startSystem, type TestSystem } from '@plm/testdata/testing';
import { checkPassword, hashPassword } from '../src/password.ts';
import { readSecret, readSignIn } from '../src/settings.ts';
import { startProvider, type Provider } from './anbieter.ts';

const HOME = 'https://plm.firma.example', GOOD = 'vier kleine Wörter zusammen';
let s: TestSystem, server: FastifyInstance, provider: Provider, logs: string[] = [], ip = 1;
beforeAll(async () => {
  provider = await startProvider();
  s = await startSystem({ freshProof: true });
  const company = companyLogin({ issuer: provider.issuer, clientId: provider.clientId, clientSecret: provider.clientSecret, redirectUrl: `${HOME}/auth/oidc/callback` });
  const auth = await accountAuth({ db: s.db, secret: 'x'.repeat(32), onPerson: s.app.reloadAccess, publicUrl: HOME, company, groupRoles: { Konstruktion: ['designer@getriebe'], Leitung: ['admin', 'gibtesnicht'] }, log: text => logs.push(text) });
  server = await buildServer({ app: s.app, db: s.db, files: s.files, auth, publicUrl: HOME, proxies: 1 });
});
afterAll(async () => { await server?.close(); await s?.stop(); await provider?.stop(); });

const cookies = (r: { headers: Record<string, unknown> }) => [r.headers['set-cookie'] ?? []].flat().map(c => String(c).split(';')[0]!).filter(c => !c.endsWith('=')).join('; ');
/** Jeder Aufruf kommt von einer neuen Adresse, außer es geht gerade um die Bremse */
const post = (url: string, payload: object, cookie = '', from = `10.0.0.${ip++ % 250}`) => server.inject({ method: 'POST', url, payload, headers: { cookie, origin: HOME, host: 'plm.firma.example', 'x-forwarded-for': from } });
const get = (url: string, headers: Record<string, string> = {}) => server.inject({ url, headers });
const admin = async (email: string) => { const made = await ensureAdmin(s.db, email, 'Chris Test'), r = await post('/auth/password', { secret: made.secret, password: GOOD }); expect(r.statusCode).toBe(200); return { id: made.userId, email, cookie: cookies(r), secret: made.secret }; };

describe('Eigene Konten', () => {
  it('führt vom ersten Link über das Kennwort zur Anmeldung, der Link gilt nur einmal', async () => {
    const made = await ensureAdmin(s.db, 'Erste@Firma.example', 'Erste Person');
    expect((await post('/auth/invite', { secret: made.secret })).json()).toEqual({ name: 'Erste Person', email: 'erste@firma.example' });
    expect((await post('/auth/password', { secret: made.secret, password: 'zu kurz' })).json()).toMatchObject({ fields: [{ path: 'password', code: 'min_length' }] });
    expect((await post('/auth/password', { secret: made.secret, password: 'passwort123456' })).json()).toMatchObject({ fields: [{ code: 'weak' }] });
    const two = await Promise.all([1, 2].map(() => post('/auth/password', { secret: made.secret, password: GOOD })));
    expect(two.map(r => r.statusCode).sort()).toEqual([200, 404]);
    expect((await post('/auth/invite', { secret: made.secret })).statusCode).toBe(404);
    const set = String(two.find(r => r.statusCode === 200)!.headers['set-cookie']);
    expect(set).toMatch(/^__Host-plm=[0-9a-f]{64}; Path=\/; HttpOnly; SameSite=Lax; Max-Age=\d+; Secure$/);
    const r = await post('/auth/login', { email: ' ERSTE@firma.example', password: GOOD });
    expect((await get('/api/config', { cookie: cookies(r) })).json()).toMatchObject({ me: { displayName: 'Erste Person', grants: [{ areaId: null }] } });
    const again = await ensureAdmin(s.db, 'erste@firma.example');
    expect(again).toMatchObject({ userId: made.userId, created: false });
  });
  it('speichert nie ein Geheimnis im Klartext', async () => {
    const a = await admin('klartext@firma.example'), token = a.cookie.split('=')[1]!;
    for (const table of ['account', 'session', 'invite', 'sign_proof', 'api_token', 'event', 'request_log']) { const text = JSON.stringify(await s.db.query(`select * from ${table}`)); for (const word of [GOOD, token, a.secret]) expect(text.includes(word), table).toBe(false); }
  });
  it('verrät nicht, ob es eine Adresse gibt', async () => {
    await admin('da@firma.example');
    const [known, unknown] = await Promise.all([post('/auth/login', { email: 'da@firma.example', password: 'falsch falsch' }), post('/auth/login', { email: 'nie@firma.example', password: 'falsch falsch' })]);
    const plain = (r: typeof known) => ({ ...r.json() as object, requestId: '' });
    expect(known.statusCode).toBe(401); expect(plain(known)).toEqual(plain(unknown)); expect(known.headers['set-cookie']).toBeUndefined();
  });
  it('bremst das Raten, sperrt aber niemanden an einem anderen Ort aus', async () => {
    await admin('ziel@firma.example');
    const codes: number[] = [];
    for (let i = 0; i < 10; i++) codes.push((await post('/auth/login', { email: 'ziel@firma.example', password: `falsch ${i}` }, '', '203.0.113.9')).statusCode);
    expect(codes).toEqual([...Array(8).fill(401), 429, 429]);
    const right = await post('/auth/login', { email: 'ziel@firma.example', password: GOOD }, '', '203.0.113.9');
    expect(right.json()).toMatchObject({ code: 'too_many' }); expect(right.headers['retry-after']).toBeDefined();
    expect((await post('/auth/login', { email: 'ziel@firma.example', password: GOOD }, '', '198.51.100.7')).statusCode).toBe(200);
    expect((await post('/auth/login', { email: 'ziel@firma.example', password: GOOD }, '', '9.9.9.9, 203.0.113.9')).statusCode, 'eine selbst erfundene Adresse zählt nicht').toBe(429);
  });
  it('beendet Sitzungen beim Abmelden, nach neuem Kennwort, beim Sperren und nach Ablauf', async () => {
    const a = await admin('sitzung@firma.example'), login = async () => cookies(await post('/auth/login', { email: a.email, password: GOOD })), ok = async (cookie: string) => (await get('/api/config', { cookie })).statusCode;
    const [one, two, three] = [await login(), await login(), await login()];
    expect([await ok(one), await ok(two)]).toEqual([200, 200]);
    await post('/auth/logout', {}, one);
    expect([await ok(one), await ok(two)]).toEqual([401, 200]);
    expect((await post('/auth/password', { current: 'falsch', password: 'ein ganz neues Wort' }, two)).json()).toMatchObject({ fields: [{ path: 'current' }] });
    expect((await post('/auth/password', { current: GOOD, password: 'ein ganz neues Wort' }, two)).statusCode).toBe(200);
    expect([await ok(two), await ok(three)]).toEqual([200, 401]);
    await s.db.query("update session set seen_at = now() - interval '13 hours' where user_id = $1", [a.id]); await s.db.query("delete from session where token_hash = 'x'");
    await expect.poll(() => ok(two)).toBe(401);
    const four = cookies(await post('/auth/login', { email: a.email, password: 'ein ganz neues Wort' })), boss = await admin('chefin@firma.example');
    expect((await server.inject({ method: 'PUT', url: `/api/admin/users/${a.id}`, headers: { cookie: boss.cookie }, payload: { active: false, roles: [] } })).statusCode).toBe(200);
    expect(await ok(four)).toBe(401); expect((await post('/auth/login', { email: a.email, password: 'ein ganz neues Wort' })).statusCode).toBe(401);
  });
  it('lädt eine neue Person ein', async () => {
    const boss = await admin('einladung@firma.example'), send = (url: string, payload = {}, id = randomUUID()) => server.inject({ method: 'POST', url, headers: { cookie: boss.cookie, 'x-request-id': id }, payload });
    const made = (await send('/api/admin/users', { displayName: 'Neu Hier', email: 'neu@firma.example', roles: [{ roleKey: 'reader', areaId: null }] })).json() as { id: number }, id = randomUUID();
    const invite = (await send(`/api/admin/users/${made.id}/invite`, {}, id)).json() as { secret: string };
    expect((await send(`/api/admin/users/${made.id}/invite`, {}, id)).json(), 'eine Wiederholung nennt das Geheimnis nicht noch einmal').not.toHaveProperty('secret');
    expect((await post('/auth/password', { secret: invite.secret, password: 'neu@firma.example' })).json(), 'die eigene Adresse').toMatchObject({ fields: [{ code: 'weak' }] });
    expect((await post('/auth/password', { secret: invite.secret, password: GOOD })).statusCode).toBe(200);
  });
});

describe('Freigabe mit erneuter Anmeldung', () => {
  it('verlangt einen frischen Nachweis, der nur der eigenen Person und nur einmal hilft', async () => {
    const a = await admin('freigabe@firma.example'), b = await admin('andere@firma.example'), call = async (signature?: { token: string }) => {
      const [row] = await s.db.query<{ id: number; version: number }>("select id, version from part_revision where name = 'Nachweiswelle'");
      return server.inject({ method: 'POST', url: `/api/revisions/${row!.id}/transition`, headers: { cookie: a.cookie, 'x-request-id': randomUUID() }, payload: { version: row!.version, to: 'released', ...(signature && { signature }) } });
    };
    await s.db.query("insert into role_assignment (user_id, role_key) values ($1, 'approver'), ($1, 'designer') on conflict do nothing", [a.id]);
    const own = <N extends 'partCreate' | 'revisionTransition'>(name: N, input: Input<N>) => s.app.call(name, input, { userId: s.user['dev:alle'] }), [area] = await s.db.query<{ id: number }>("select id from area where key = 'getriebe'");
    const { revision } = await own('partCreate', { body: { classKey: 'drehteil', areaId: area!.id, name: 'Nachweiswelle', attrs: { durchmesser: 20, laenge: 90, werkstoff: 'c45_c', masse: 0.25 } } });
    await own('revisionTransition', { id: revision.id, body: { version: 1, to: 'in_review' } });
    expect((await call()).json()).toMatchObject({ code: 'validation', fields: [{ path: 'signature', code: 'required' }] });
    expect((await post('/auth/confirm', { password: 'falsch' }, a.cookie)).json()).toMatchObject({ fields: [{ path: 'password' }] });
    const foreign = (await post('/auth/confirm', { password: GOOD }, b.cookie)).json() as { token: string }, mine = (await post('/auth/confirm', { password: GOOD }, a.cookie)).json() as { token: string };
    expect((await call(foreign)).json()).toMatchObject({ fields: [{ path: 'signature', code: 'expired' }] });
    const done = await call(mine);
    expect(done.json()).toMatchObject({ revision: { state: 'released' } });
    expect(JSON.stringify(await s.db.query('select signature from approval where decided_by = $1', [a.id]))).toContain('"method":"password"');
    expect((await s.db.query('select 1 from sign_proof where user_id = $1 and used_at is null', [a.id])).length).toBe(0);
  });
  it('gilt für alles, was eine Änderung zugleich freigibt und zurückzieht', async () => {
    const a = await admin('aenderung@firma.example'), own = <N extends RouteName>(name: N, input: Input<N>) => s.app.call(name, input, { userId: s.user['dev:alle'] }), [area] = await s.db.query<{ id: number }>("select id from area where key = 'getriebe'");
    await s.db.query("insert into role_assignment (user_id, role_key) values ($1, 'approver') on conflict do nothing", [a.id]);
    const make = async (name: string) => (await own('partCreate', { body: { classKey: 'drehteil', areaId: area!.id, name, attrs: { durchmesser: 20, laenge: 90, werkstoff: 'c45_c', masse: 0.25 } } })).part.id, fresh = await make('Änderungswelle neu'), [old] = await s.db.query<{ id: number }>("select id from part where number = '100413'");
    const draft = await own('changeCreate', { body: { title: 'Wellen', areaId: area!.id, addParts: [{ partId: fresh, action: 'new' }, { partId: old!.id, action: 'withdraw' }] } }), ready = await own('changeTransition', { id: draft.id, body: { version: draft.version, to: 'in_review' } });
    const release = (signature?: { token: string }) => server.inject({ method: 'POST', url: `/api/changes/${ready.id}/transition`, headers: { cookie: a.cookie, 'x-request-id': randomUUID() }, payload: { version: ready.version, to: 'approved', ...(signature && { signature }) } });
    expect((await release()).json()).toMatchObject({ fields: [{ path: 'signature', code: 'required' }] });
    const token = (await post('/auth/confirm', { password: GOOD }, a.cookie)).json() as { token: string };
    expect((await release(token)).json()).toMatchObject({ state: 'implemented' });
  });
});

describe('Firmenkonto', () => {
  /** Geht den Weg eines Browsers: Start, Anbieter, zurück */
  const walk = async (cookie = '', query = '') => {
    const start = await get(`/auth/oidc/start${query}`, { cookie }), flow = cookies(start), there = await fetch(String(start.headers.location), { redirect: 'manual' }), back = new URL(there.headers.get('location')!);
    expect(back.origin).toBe(HOME);
    return { flow, back, end: await get(back.pathname + back.search, { cookie: [cookie, flow].filter(Boolean).join('; ') }) };
  };
  const me = async (cookie: string) => (await get('/api/config', { cookie })).json() as { me: { id: number; displayName: string; grants: { areaId: number | null; permissions: string[] }[] } };
  const note = async (r: { headers: Record<string, unknown> }) => JSON.stringify(((await get('/auth/session', { cookie: cookies(r) })).json() as { note?: object }).note);

  it('lässt eine neue Person sofort hinein, ohne auf die Meldung der Datenbank zu warten', async () => {
    for (let i = 0; i < 15; i++) {
      provider.next = { sub: `sofort${i}`, name: `Sofort ${i}`, email: `sofort${i}@firma.example`, groups: ['Konstruktion'] };
      expect((await me(cookies((await walk()).end))).me?.displayName).toBe(`Sofort ${i}`);
    }
  });
  it('legt eine Person aus ihrer Gruppe an und gleicht die Rollen bei jeder Anmeldung ab', async () => {
    provider.next = { sub: 'u1', name: 'Kai Konzern', email: 'kai@firma.example', groups: ['Konstruktion', 'Unbekannt'] };
    const first = await walk('', '?to=/bauteile/5');
    expect(first.end.headers.location).toBe('/bauteile/5'); expect(provider.asked).toMatchObject({ code_challenge_method: 'S256', response_type: 'code' });
    const who = (await me(cookies(first.end))).me, [area] = await s.db.query<{ id: number }>("select id from area where key = 'getriebe'");
    expect(who).toMatchObject({ displayName: 'Kai Konzern', grants: [{ areaId: area!.id }] });
    await s.db.query("insert into role_assignment (user_id, role_key) values ($1, 'reader')", [who.id]);
    provider.next = { ...provider.next, groups: ['Leitung'] };
    await walk();
    expect(await s.db.query('select role_key, area_id, from_group from role_assignment where user_id = $1 order by role_key', [who.id])).toEqual([{ role_key: 'admin', area_id: null, from_group: true }, { role_key: 'reader', area_id: null, from_group: false }]);
    expect(logs.join()).toContain('gibtesnicht');
  });
  it('verbindet eine eingeladene Person über die E-Mail-Adresse, aber nur mit einem Firmenkonto', async () => {
    const [p] = await s.db.query<{ id: number }>("insert into app_user (subject, display_name, email) values ('email:max@firma.example', 'Max', 'max@firma.example') returning id");
    provider.next = { sub: 'u2', name: 'Max M', email: 'Max@firma.example', email_verified: false };
    expect(await note((await walk()).end), 'unbestätigte Adresse').toContain('noch keinen Zugang');
    provider.next = { sub: 'u2', name: 'Max M', email: 'Max@firma.example' };
    const { end } = await walk();
    expect((await s.db.query('select subject from app_user where id = $1', [p!.id]))[0]).toEqual({ subject: `oidc:${provider.issuer}|u2` }); expect(cookies(end)).toContain('__Host-plm=');
    provider.next = { sub: 'u3', name: 'Anderer', email: 'max@firma.example', groups: ['Leitung'] };
    expect(await note((await walk()).end)).toContain('schon ein anderes Firmenkonto');
  });
  it('weist Fremde, Gesperrte, falsche Antworten und fremde Ziele ab', async () => {
    provider.next = { sub: 'fremd', name: 'Fremd' };
    expect(await note((await walk()).end)).toContain('noch keinen Zugang');
    provider.next = { sub: 'u1', name: 'Kai', groups: ['Leitung'], nonce: 'falsch' };
    expect(cookies((await walk()).end)).not.toContain('__Host-plm=');
    provider.next = { sub: 'u1', name: 'Kai', groups: ['Leitung'], aud: 'andere-app' };
    expect(cookies((await walk()).end)).not.toContain('__Host-plm=');
    provider.next = { sub: 'u1', name: 'Kai', groups: ['Leitung'] };
    const { back, flow } = await walk();
    expect(cookies(await get(back.pathname + back.search, {})), 'ohne den eigenen Merker').not.toContain('__Host-plm=');
    expect(cookies(await get(`/auth/oidc/callback?code=x&state=y`, { cookie: flow }))).not.toContain('__Host-plm=');
    await s.db.query("update app_user set active = false where subject like '%|u1'");
    expect(await note((await walk()).end)).toContain('gesperrt');
    await s.db.query("update app_user set active = true where subject like '%|u1'");
    for (const bad of ['//boese.example', 'https://boese.example', '/\\boese.example', '/%0d%0aX: y\n', undefined]) expect(safePath(bad), String(bad)).toMatch(/^\/$|^\/%0d%0aX/);
    expect((await walk('', '?to=//boese.example')).end.headers.location).toBe('/');
  });
  it('bestätigt eine Freigabe nur mit einer wirklich neuen Anmeldung derselben Person', async () => {
    provider.next = { sub: 'u1', name: 'Kai', groups: ['Leitung'] };
    const cookie = cookies((await walk()).end), ok = await walk(cookie, '?confirm=1');
    expect(provider.asked).toMatchObject({ prompt: 'login', max_age: '0' });
    expect(ok.end.headers.location).toMatch(/^\/auth\/fertig#[0-9a-f]{64}$/);
    provider.next = { ...provider.next, age: 3600 };
    expect((await walk(cookie, '?confirm=1')).end.body).toContain('keine neue Anmeldung');
    provider.next = { sub: 'u2', name: 'Max' };
    expect((await walk(cookie, '?confirm=1')).end.body).toContain('anderes Firmenkonto');
    expect((await get('/auth/fertig')).headers['content-security-policy']).toMatch(/script-src 'sha256-/);
  });
});

describe('Zugangsschlüssel', () => {
  it('handelt als seine Person, lässt sich sperren und kann nichts freigeben', async () => {
    const boss = await admin('schluessel@firma.example'), send = (method: 'POST' | 'DELETE', url: string, payload = {}) => server.inject({ method, url, headers: { cookie: boss.cookie }, payload });
    const { token, secret } = (await send('POST', '/api/admin/tokens', { name: 'ERP', userId: s.user['dev:leser'] })).json() as { token: { id: number }; secret: string }, as = { authorization: `Bearer ${secret}` };
    expect(secret).toMatch(/^plmt_/);
    expect((await get('/api/config', as)).json()).toMatchObject({ me: { id: s.user['dev:leser'] } });
    expect((await get('/api/admin/users', as)).statusCode).toBe(403);
    expect((await server.inject({ method: 'POST', url: '/auth/confirm', headers: as, payload: { password: GOOD } })).statusCode).toBe(401);
    expect((await get('/api/config', { authorization: 'Bearer plmt_falsch', cookie: boss.cookie })).statusCode, 'ein falscher Schlüssel fällt nicht auf die Sitzung zurück').toBe(401);
    expect((await get('/api/config', { cookie: `__Host-plm=${secret}` })).statusCode).toBe(401);
    expect((await get('/api/admin/tokens', { cookie: boss.cookie })).json()).toMatchObject([{ id: token.id, name: 'ERP', lastUsedAt: expect.any(String) }]);
    expect((await send('DELETE', `/api/admin/tokens/${token.id}`)).statusCode).toBe(200);
    await expect.poll(async () => (await get('/api/config', as)).statusCode).toBe(401);
  });
});

describe('Schutz und Einstellungen', () => {
  it('schickt Sicherheitsköpfe und lehnt fremde Seiten ab', async () => {
    const r = await get('/health');
    expect(r.headers).toMatchObject({ 'x-content-type-options': 'nosniff', 'x-frame-options': 'DENY', 'strict-transport-security': expect.stringContaining('max-age'), 'cross-origin-opener-policy': 'same-origin' });
    for (const headers of [{ origin: 'https://boese.example' }, { 'sec-fetch-site': 'cross-site' }] as Record<string, string>[]) expect((await server.inject({ method: 'POST', url: '/auth/login', headers, payload: {} })).statusCode).toBe(403);
  });
  it('prüft Kennwörter mit eigenem Salz', async () => { const [a, b] = await Promise.all([hashPassword(GOOD), hashPassword(GOOD)]); expect(a).not.toBe(b); expect(await checkPassword(GOOD, a)).toBe(true); expect(await checkPassword('anders', a)).toBe(false); expect(await checkPassword(GOOD, undefined)).toBe(false); });
  it('hält bei falschen Einstellungen mit klarem Grund an', async () => {
    const none = () => {}, bad = (env: Record<string, string>) => { try { readSignIn(env, none); } catch (e) { return (e as Error).message; } return ''; };
    expect(readSignIn({ PLM_PUBLIC_URL: `${HOME}/`, PLM_TRUST_PROXY: '1', PLM_OIDC_GROUPS: '{"A":"admin"}' }, none)).toMatchObject({ publicUrl: HOME, proxies: 1, local: true, groupRoles: { A: ['admin'] } });
    expect(bad({ PLM_PUBLIC_URL: 'plm.firma.example' })).toContain('PLM_PUBLIC_URL'); expect(bad({ PLM_LOCAL_LOGIN: '0' })).toContain('PLM_LOCAL_LOGIN'); expect(bad({ PLM_OIDC_ISSUER: HOME })).toContain('CLIENT_ID'); expect(bad({ PLM_OIDC_GROUPS: '[1]' })).toContain('GROUPS');
    const dir = await mkdtemp(join(tmpdir(), 'plm-'));
    const key = readSecret({}, dir, none); expect(key).toHaveLength(64); expect(readSecret({}, dir, none)).toBe(key); expect(() => readSecret({ PLM_SECRET: 'kurz' }, dir, none)).toThrow(/32/);
    await rm(dir, { recursive: true });
  });
});
