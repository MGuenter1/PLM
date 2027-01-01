// AP14: Die Adresse einer Datei allein öffnet nichts, und in Anzeigepaketen fehlen Formen gesperrter Teile.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildServer } from '@plm/server';
import { devAuth } from '@plm/server/auth';
import { putSamples, startSystem, until, type TestSystem } from '@plm/testdata/testing';
import { readGlb } from '@plm/viewer/glb';

let s: TestSystem, server: FastifyInstance, base: string;
const cookies = new Map<string, string>();
const as = async (who: 'dev:alle' | 'dev:getriebe' | 'dev:leser') => {
  if (!cookies.has(who)) cookies.set(who, (await fetch(`${base}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ userId: s.user[who] }) })).headers.get('set-cookie')!.split(';')[0]!);
  return (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers: { cookie: cookies.get(who)!, ...headers } });
};
beforeAll(async () => {
  // Ein Einzelteil mit eigener Form in den gesperrten Bereich legen
  s = await startSystem({}, async db => { await db.query(`update part set area_id = (select id from area where key = 'kundenprojekt') where id = (select min(pd.part_id) from part_design pd join part p on p.id = pd.part_id join design d on d.id = pd.design_id join design_revision dr on dr.id = d.latest_revision_id
    where p.number <> '100411' and dr.geometry_id is not null and (select count(distinct x.design_id) from design_revision x where x.geometry_id = dr.geometry_id) = 1)`); });
  await putSamples(s.files);
  server = await buildServer({ app: s.app, db: s.db, files: s.files, auth: devAuth(s.db) });
  base = await server.listen({ port: 0, host: '127.0.0.1' });
});
afterAll(async () => { await server?.close(); await s?.stop(); });
/** Bild und Paket des gesperrten Teils */
const secretShape = async () => (await s.db.query<{ geometry: number; thumbnail: string; pack: string; at: number }>(
  `select g.id as geometry, g.thumbnail_sha256 as thumbnail, l->>'sha256' as pack, (l->>'at')::int as at from geometry g join design_revision dr on dr.geometry_id = g.id join part_design pd on pd.design_id = dr.design_id join part p on p.id = pd.part_id join area a on a.id = p.area_id, jsonb_array_elements(g.lods) l
   where a.key = 'kundenprojekt' order by l->>'level' limit 1`))[0]!;

describe('Dateien', () => {
  it('gibt ein Vorschaubild nur heraus, wenn das Teil sichtbar ist', async () => {
    const { thumbnail } = await secretShape(), mika = await as('dev:getriebe'), boss = await as('dev:alle'), open = (await s.app.call('partGet', { id: s.part['100411']!, body: {} }, { userId: s.user['dev:getriebe'] })).revision.thumbnail!;
    expect([(await boss(`/api/files/${thumbnail}`)).status, (await mika(`/api/files/${open}`)).status]).toEqual([200, 200]);
    const refused = await mika(`/api/files/${thumbnail}`), nothing = await mika(`/api/files/${'0'.repeat(64)}`), body = async (r: Response) => { const { requestId: _, ...rest } = await r.json() as Record<string, unknown>; return rest; };
    expect([refused.status, await body(refused)]).toEqual([404, await body(nothing)]);
    // Auch nicht mit einer Angabe aus dem Zwischenspeicher
    expect((await mika(`/api/files/${thumbnail}`, { 'if-none-match': `"${thumbnail}"` })).status).toBe(404);
  });
  it('nimmt die Form eines gesperrten Teils aus dem Anzeigepaket', async () => {
    const { pack, at } = await secretShape(), names = async (r: Response) => (await readGlb(await r.arrayBuffer())), all = await names(await (await as('dev:alle'))(`/api/files/${pack}`)), response = await (await as('dev:getriebe'))(`/api/files/${pack}`), some = await names(response);
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    const own = (n: string) => n.startsWith(`${at}:`);
    expect(all.filter(m => own(m.name)).length).toBeGreaterThan(0);
    expect(some.map(m => m.name)).toEqual(all.map(m => m.name).filter(n => !own(n)));
    // Alles andere bleibt unverändert
    for (const m of some) { const same = all.find(x => x.name === m.name)!; expect(m.indices.length).toBe(same.indices.length); expect(Math.max(...Array.from(m.positions.slice(0, 300), (v, i) => Math.abs(v - same.positions[i]!)))).toBeLessThan(0.02); }
  });
  it('zeigt Hochgeladenes und Ausgegebenes nur der Person, von der es stammt', async () => {
    const job = await s.app.call('exportStart', { body: { kind: 'parts', format: 'csv', query: { filters: [], sort: [], columns: [], facets: [], offset: 0, limit: 0 } } }, { userId: s.user['dev:alle'] });
    const read = () => s.app.call('jobGet', { id: job.id, body: {} }, { userId: s.user['dev:alle'] });
    await until(async () => (await read()).state === 'done');
    const { sha256 } = (await read()).result as { sha256: string };
    expect([(await (await as('dev:alle'))(`/api/files/${sha256}`)).status, (await (await as('dev:leser'))(`/api/files/${sha256}`)).status, (await fetch(`${base}/api/files/${sha256}`)).status]).toEqual([200, 404, 401]);
  });
});
