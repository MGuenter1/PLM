// Beide Zugänge der Oberfläche für die Vertragstests: HTTP zum Server und direkt im Browser.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { MessageChannel } from 'node:worker_threads';
import { expect } from 'vitest';
import type { Client } from '@plm/contracts';
import { connect, serve, type Port } from '@plm/preview/rpc';
import { designJobs } from '@plm/core';
import { buildServer } from '@plm/server';
import { devAuth } from '@plm/server/auth';
import { diskFiles, diskUploads } from '@plm/server/stores';
import { fakeConverter, model } from '@plm/testdata/fake-converter';
import { memoryFiles, putSamples, startSystem, type TestSystem } from '@plm/testdata/testing';
import { ClientError } from '@plm/web/client/error';
import { createHttpClient } from '@plm/web/client/http';

export interface Setup { system: TestSystem; client: Client; /** meldet eine andere Person an */ as(userId: number): Promise<Client>; read(url: string): Promise<Uint8Array>; stop(): Promise<void> }

// Eine einzige Datei zum Einlesen genügt hier, das echte Lesen prüft apps/converter
const place = (x: number) => [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0], jobs = designJobs(fakeConverter(new Map([['halter.step', () => ({ sizes: [8], models: [model('Halter', -1, [[1, 'Lasche:1', place(0)], [1, 'Lasche:2', place(9)]]), model('Lasche', 0)] })]])));

async function http(): Promise<Setup> {
  const dir = await mkdtemp(join(tmpdir(), 'plm-')), files = diskFiles(dir), system = await startSystem({ files, uploads: diskUploads(dir), jobs });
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
  const system = await startSystem({ files, jobs }), channels: MessageChannel[] = [];
  const as = async (userId: number) => {
    const channel = new MessageChannel();
    channels.push(channel);
    serve({ app: system.app, port: channel.port1 as unknown as Port, userId, users: [], kept: false, files: () => urls, onFile: run => { tell.add(run); } });
    return (await connect(channel.port2 as unknown as Port)).client;
  };
  return { system, client: await as(system.user['dev:alle']), as, read: async url => new Uint8Array(await (await fetch(url)).arrayBuffer()), async stop() { channels.forEach(c => { c.port1.close(); c.port2.close(); }); await system.stop(); } };
}

export const adapters = [['über HTTP', http], ['direkt im Browser', local]] as const;
/** Ein Fehler kommt über beide Zugänge als `ClientError` mit demselben Inhalt an */
export const problem = async (run: Promise<unknown>) => { try { await run; } catch (e) { expect(e).toBeInstanceOf(ClientError); return (e as ClientError).problem; } throw new Error('Ein Fehler war erwartet'); };
