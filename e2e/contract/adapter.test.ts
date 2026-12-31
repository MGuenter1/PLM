// Dieselben Prüfungen laufen über beide Zugänge der Oberfläche: HTTP zum Server und direkt im Browser.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Client, LiveEvent } from '@plm/contracts';
import { connect, serve, type Port } from '@plm/preview/rpc';
import { buildServer } from '@plm/server';
import { devAuth } from '@plm/server/auth';
import { diskFiles, diskUploads } from '@plm/server/stores';
import { memoryFiles, putSamples, startSystem, until, type TestSystem } from '@plm/testdata/testing';
import { ClientError } from '@plm/web/client/error';
import { createHttpClient } from '@plm/web/client/http';

interface Setup { system: TestSystem; client: Client; /** meldet eine andere Person an */ as(userId: number): Promise<Client>; read(url: string): Promise<Uint8Array>; stop(): Promise<void> }

async function http(): Promise<Setup> {
  const dir = await mkdtemp(join(tmpdir(), 'plm-')), files = diskFiles(dir), system = await startSystem({ files, uploads: diskUploads(dir) });
  await putSamples(files);
  const server = await buildServer({ app: system.app, db: system.db, files, auth: devAuth(system.db) }), base = await server.listen({ port: 0, host: '127.0.0.1' });
  const signIn = async (userId: number) => {
    const response = await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId }) }), cookie = response.headers.get('set-cookie')!.split(';')[0]!;
    return ((url, init) => fetch(url, { ...init, headers: { ...(init?.headers as Record<string, string>), cookie } })) as typeof fetch;
  };
  const as = async (userId: number) => createHttpClient({ base, fetch: await signIn(userId) }), own = await signIn(system.user['dev:alle']);
  return { system, client: createHttpClient({ base, fetch: own }), as, read: async url => new Uint8Array(await (await own(url)).arrayBuffer()), async stop() { await server.close(); await system.stop(); await rm(dir, { recursive: true, force: true }); } };
}

async function local(): Promise<Setup> {
  const store = memoryFiles(), urls: Record<string, string> = {};
  const tell = new Set<(sha256: string, url: string) => void>();
  const files = { ...store, async put(data: Parameters<typeof store.put>[0]) { const saved = await store.put(data); if (!urls[saved.sha256]) { urls[saved.sha256] = URL.createObjectURL(await new Response(await store.get(saved.sha256)).blob()); tell.forEach(run => run(saved.sha256, urls[saved.sha256]!)); } return saved; } };
  await putSamples(files);
  const system = await startSystem({ files }), channels: MessageChannel[] = [];
  const as = async (userId: number) => {
    const channel = new MessageChannel();
    channels.push(channel);
    serve({ app: system.app, port: channel.port1 as unknown as Port, userId, users: [], kept: false, files: () => urls, onFile: run => { tell.add(run); } });
    return (await connect(channel.port2 as unknown as Port)).client;
  };
  return { system, client: await as(system.user['dev:alle']), as, read: async url => new Uint8Array(await (await fetch(url)).arrayBuffer()), async stop() { channels.forEach(c => { c.port1.close(); c.port2.close(); }); await system.stop(); } };
}

describe.each([['über HTTP', http], ['direkt im Browser', local]])('Zugang %s', (_, open) => {
  let s: Setup;
  beforeAll(async () => { s = await open(); });
  afterAll(() => s?.stop());
  const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { expect(e).toBeInstanceOf(ClientError); return (e as ClientError).problem; } throw new Error('Ein Fehler war erwartet'); };

  it('configGet liefert die Konfiguration der angemeldeten Person', async () => {
    const config = await s.client.call('configGet', { body: {} });
    expect(config).toMatchObject({ release: 1, me: { displayName: 'Alex Berger' } });
    expect(config.classes).toHaveLength(21);
    expect((await (await s.as(s.system.user['dev:leser'])).call('configGet', { body: {} })).me.displayName).toBe('Jo Winter');
  });
  it('partGet liefert das Datenblatt, auch mit Ansichtsregel', async () => {
    const id = s.system.part['100411']!;
    expect(await s.client.call('partGet', { id, body: {} })).toMatchObject({ part: { number: '100411' }, revision: { code: 'C', attrs: { zaehnezahl: 54, modul: 2.25 } } });
    expect((await s.client.call('partGet', { id, rule: 'released', body: {} })).revision.code).toBe('B');
    expect((await s.client.call('partGet', { id, revision: s.system.revision['100411A']!, body: {} })).revision.code).toBe('A');
  });
  it('people nennt allen die Namen zu den Nummern', async () => {
    const people = await (await s.as(s.system.user['dev:leser'])).call('people', { body: {} }), { revision } = await s.client.call('partGet', { id: s.system.part['100411']!, body: {} });
    expect(people.find(p => p.id === revision.createdBy)).toEqual({ id: revision.createdBy, name: 'Kim Lang', active: true });
    expect(people.map(p => p.name)).toEqual([...people.map(p => p.name)].sort((a, b) => a.localeCompare(b, 'de')));
  });
  it('partsQuery filtert und zählt', async () => {
    const out = await s.client.call('partsQuery', { body: { text: 'zahnrad', filters: [], sort: [], columns: ['zaehnezahl'], facets: ['$class'], offset: 0, limit: 10 } });
    expect(out.rows.map(r => [r.number, r.attrs['zaehnezahl']])).toEqual([['100411', 54], ['100511', 57]]);
  });
  it('partsRows, partsMatch und partsValues antworten für dieselben Revisionen', async () => {
    const { revisionIds, truncated } = await s.client.call('partsMatch', { body: { text: 'zahnrad', filters: [] } }), rows = await s.client.call('partsRows', { body: { revisionIds, columns: ['zaehnezahl'] } });
    expect([revisionIds.length, truncated]).toEqual([2, false]);
    expect(rows.map(r => r.revisionId)).toEqual(revisionIds);
    expect((await s.client.call('partsValues', { body: { revisionIds, key: 'zaehnezahl' } })).values).toEqual(rows.map(r => r.attrs['zaehnezahl']));
    expect(await problem(s.client.call('partsMatch', { body: { filters: [{ key: 'gibt_es_nicht', op: 'empty' }] } }))).toMatchObject({ code: 'validation', fields: [{ path: 'filters.0.key' }] });
  });
  it('suggest schlägt beim Tippen Teile vor, die genaue Nummer zuerst', async () => {
    expect((await s.client.call('suggest', { q: '100411', limit: 3, body: {} }))[0]).toMatchObject({ number: '100411' });
    expect((await s.client.call('suggest', { q: 'zahnr', body: {} })).map(r => r.number)).toEqual(expect.arrayContaining(['100411', '100511']));
  });
  it('ebomTree löst eine Baugruppe auf und verschweigt gesperrte', async () => {
    const { revision } = await s.client.call('partGet', { id: s.system.part['100100']!, body: {} }), tree = await s.client.call('ebomTree', { id: revision.id, rule: 'latest', body: {} }), first = await s.client.call('ebomTree', { id: revision.id, depth: 1, body: {} });
    expect(tree.nodes.part.length).toBeGreaterThan(first.nodes.part.length);
    expect(first.nodes.parent.every(p => p === -1)).toBe(true);
    expect(await problem(s.client.call('ebomTree', { id: 999_999, body: {} }))).toMatchObject({ code: 'not_found' });
  });
  it('scene liefert die 3D-Szene, Pakete und Bilder lassen sich lesen', async () => {
    const { part } = await s.client.call('partGet', { id: s.system.part['100100']!, body: {} }), detail = await s.client.call('partGet', { id: part.id, body: {} }), scene = await s.client.call('scene', { id: detail.revision.designs[0]!.designRevisionId, body: {} });
    expect(scene.nodes.parent).toHaveLength(77);
    const coarse = scene.packs.find(p => p.level === 2)!, gear = await s.client.call('partGet', { id: s.system.part['100411']!, body: {} });
    expect(Buffer.from((await s.read(s.client.fileUrl(coarse.sha256))).slice(0, 4)).toString()).toBe('glTF');
    expect(Buffer.from((await s.read(s.client.fileUrl(gear.revision.thumbnail!))).slice(1, 4)).toString()).toBe('PNG');
  });
  it('lädt eine Datei in Teilen hoch und liest sie wieder', async () => {
    const bytes = new Uint8Array(9_500_000).map((_, i) => i * 13 % 253), shares: number[] = [];
    const file = await s.client.upload(new Blob([bytes]), 'Gehäuse, Stand 3.step', share => shares.push(share));
    expect(file).toMatchObject({ name: 'Gehäuse, Stand 3.step', format: 'step', size: bytes.length });
    expect(shares.at(-1)).toBe(1);
    expect(shares).toEqual([...shares].sort((a, b) => a - b));
    expect(Buffer.compare(await s.read(s.client.fileUrl(file.sha256)), bytes)).toBe(0);
    // Derselbe Inhalt noch einmal: nichts wird übertragen
    const again: number[] = [], copy = await s.client.upload(new Blob([bytes]), 'Kopie.step', share => again.push(share));
    expect([copy.sha256, again]).toEqual([file.sha256, [1]]);
  });
  it('meldet Fehler in derselben Form', async () => {
    expect(await problem(s.client.call('partGet', { id: 99999, body: {} }))).toMatchObject({ code: 'not_found', status: 404, message: { de: expect.any(String) } });
    expect(await problem(s.client.call('partGet', { id: 0, body: {} }))).toMatchObject({ code: 'validation', status: 422, fields: [{ path: 'id' }] });
    const reader = await s.as(s.system.user['dev:leser']);
    expect(await problem(reader.upload(new Blob(['x']), 'x.stl'))).toMatchObject({ code: 'forbidden', status: 403 });
    expect(await problem(reader.call('draftGet', { body: {} }))).toMatchObject({ code: 'forbidden' });
  });
  it('bricht einen Aufruf auf Wunsch ab', async () => {
    const stop = new AbortController(), run = s.client.call('configGet', { body: {} }, { signal: stop.signal });
    stop.abort();
    await expect(run).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('meldet Änderungen ohne Neuladen', async () => {
    const events: LiveEvent[] = [], off = s.client.live(e => events.push(e)), id = s.system.part['100411']!;
    // Erst wenn die Verbindung steht, kommt auch etwas an
    await until(async () => { await s.system.db.query('update part_revision set reason = reason where id = $1', [s.system.revision['100411C']]); return events.some(e => e.type === 'parts' && e.partIds.includes(id)); });
    off();
    const seen = events.length;
    await s.system.db.query('update part_revision set reason = reason where id = $1', [s.system.revision['100411C']]);
    await new Promise(done => setTimeout(done, 100));
    expect(events.length).toBe(seen);
  });
});
