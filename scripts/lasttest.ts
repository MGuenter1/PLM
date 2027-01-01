// Lasttest am laufenden System: viele Personen arbeiten gleichzeitig, jede mit eigener Sitzung, Live-Meldungen und derselben Abfrage- und Auffrischlogik wie im Browser.
// Nur für ein Testsystem mit Daten aus scripts/seed.ts, es ändert Bauteile und legt Konten an. Anleitung: docs/lasttest.md
// node scripts/lasttest.ts --adresse https://plm.test --zertifikatEgal --personen 500 --sekunden 60
import { appendFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { parseArgs } from 'node:util';
import { QueryClient, QueryObserver, type QueryKey } from '@tanstack/react-query';
import type { Input, LiveEvent, Output, PartsQuery, RouteName } from '@plm/contracts';
import { hashSecret, randomSecret } from '@plm/core';
import { openPg } from '@plm/db/pg';
import { ClientError } from '../apps/web/src/client/error.ts';
import { createHttpClient } from '../apps/web/src/client/http.ts';
import { hashPassword } from '../apps/server/src/password.ts';
import { createRefresher, withSaved } from '../apps/web/src/client/refresh.ts';

const { values: o } = parseArgs({ options: {
  adresse: { type: 'string', default: 'http://127.0.0.1:3000' }, personen: { type: 'string', default: '500' }, sekunden: { type: 'string', default: '60' }, anlauf: { type: 'string', default: '15' }, pause: { type: 'string', default: '3' },
  /** höchstens so viele ms für 95 % der Filterabfragen, sonst endet der Lauf mit einem Fehler */ grenze: { type: 'string', default: '' }, zertifikatEgal: { type: 'boolean', default: false }, /** Name des Containers, dessen Speicher mitgeschrieben wird */ container: { type: 'string', default: '' }, /** statt der Arbeit: alle melden sich innerhalb dieser Sekunden mit Kennwort an, wie morgens um acht */ anmelden: { type: 'string', default: '' }, verlauf: { type: 'string', default: '' }, ergebnis: { type: 'string', default: '' }, /** eigener Name, damit zwei Läufe gleichzeitig gehen: einer macht Last, ein kleiner misst ungestört */ name: { type: 'string', default: 'last' }, ohneSchreiben: { type: 'boolean', default: false },
} });
const url = process.env.PLM_DATABASE_URL, PEOPLE = Number(o.personen), SECONDS = Number(o.sekunden), WARMUP = Number(o.anlauf), PAUSE = Number(o.pause) * 1000;
if (!url) throw new Error('PLM_DATABASE_URL fehlt, sie wird für Testkonten und Beispielnummern gebraucht');
if (o.zertifikatEgal) { process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0'; process.removeAllListeners('warning'); }   // selbst ausgestelltes Zertifikat

const db = openPg({ url, max: 4 });
if (!(await db.query("select 1 from part where number = '200000'")).length) throw new Error('Das ist kein Testsystem: künstliche Teile aus scripts/seed.ts fehlen.');
// ---------- Testkonten mit Sitzung, so wie nach einer Anmeldung ----------
const tokens = Array.from({ length: PEOPLE }, () => randomSecret()), hashes = await Promise.all(tokens.map(hashSecret));
const who = `${o.name.replace(/[^a-z0-9]/g, '')}:`, theirs = `${who}%`;
await db.query("insert into app_user (subject, display_name, locale, active, settings) select $2 || n, 'Lasttest ' || n, 'de', true, '{}'::jsonb from generate_series(1, $1::int) n on conflict do nothing", [PEOPLE, who]);
await db.query("insert into role_assignment (user_id, role_key, area_id) select u.id, r, null from app_user u, unnest(array['designer', 'bom']) r where u.subject like $1 and not exists (select 1 from role_assignment a where a.user_id = u.id)", [theirs]);
await db.query("delete from session where user_id in (select id from app_user where subject like $1)", [theirs]);
await db.query("insert into session (token_hash, user_id, method, expires_at) select h, u.id, 'password', now() + interval '1 day' from unnest($1::text[]) with ordinality t(h, n) join app_user u on u.subject = $2 || n", [hashes, who]);
if (o.anmelden) {
  const password = `Last ${randomSecret()}`, hash = await hashPassword(password), times: number[] = [], codes = new Map<number, number>();
  await db.query("update app_user set email = replace(subject, ':', '.') || '@example.invalid' where subject like $1", [theirs]);
  await db.query('insert into account (user_id, password_hash) select id, $2 from app_user where subject like $1 on conflict (user_id) do update set password_hash = excluded.password_hash', [theirs, hash]);
  await Promise.all(tokens.map(async (_, i) => {
    await new Promise(done => { setTimeout(done, Math.random() * Number(o.anmelden) * 1000); });
    const t = performance.now(), r = await fetch(`${o.adresse}/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: `${who.replace(':', '.')}${i + 1}@example.invalid`, password }) });
    await r.text(); times.push(performance.now() - t); codes.set(r.status, (codes.get(r.status) ?? 0) + 1);
  }));
  times.sort((a, b) => a - b);
  console.log(`${PEOPLE} Anmeldungen in ${o.anmelden} s: Mitte ${times[PEOPLE >> 1]!.toFixed(0)} ms, 95 % unter ${times[Math.ceil(PEOPLE * .95) - 1]!.toFixed(0)} ms, Antworten ${JSON.stringify(Object.fromEntries(codes))}`);
  await db.query('delete from account where user_id in (select id from app_user where subject like $1)', [theirs]);
  await db.query('delete from session where user_id in (select id from app_user where subject like $1)', [theirs]);
  await db.close();
  process.exit(codes.size === 1 && codes.has(200) ? 0 : 1);
}
// ---------- Worauf gearbeitet wird ----------
interface Target { id: number; revision: number }
const all = await db.query<Target>("select id, latest_revision_id as revision from part where number >= '200000' and mod(id, 7) = 0 limit 20000");
const mine = await db.query<Target>("select p.id, r.id as revision from part p join part_revision r on r.id = p.latest_revision_id where r.state = 'in_work' and p.number >= '200000' and p.class_key in ('drehteil', 'fraesteil', 'blechteil') order by p.id limit 20000");
const assemblies = await db.query<Target>("select p.id, p.latest_revision_id as revision from part p where p.number between '200060' and '203300' and p.class_key = 'baugruppe'");
const open = await db.query<Target>("select p.id, r.id as revision from part p join part_revision r on r.id = p.latest_revision_id where r.state = 'in_work' and p.number between '200060' and '214999' and exists (select 1 from ebom_line l where l.revision_id = r.id)");
const tops = await db.query<Target>("select id, latest_revision_id as revision from part where number between '200000' and '200059'");
console.log(`${PEOPLE} Personen, ${all.length} Teile zum Ansehen, ${mine.length} Einzelteile und ${open.length} Baugruppen in Arbeit, ${tops.length} ganze Produkte`);

// ---------- Messen ----------
const R = (n: number) => Math.floor(Math.random() * n), pick = <T>(a: readonly T[]): T => a[R(a.length)]!, wait = (ms: number) => new Promise<void>(done => { setTimeout(done, ms); });
const p = (list: number[], q: number) => { const s = [...list].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.ceil(s.length * q) - 1)] ?? 0; };
const times = new Map<string, number[]>(), failures = new Map<string, number>();
let conflicts = 0, refreshes = 0, measuring = false, stopping = false;
const began = new Map<number, number>();   // Teil, abgeschickt um
const arrived = new Set<number>();   // die erste Meldung ist da, 2 s später zählt das Teil nicht mehr: es könnte eine fremde Änderung sein
const note = (name: string, ms: number) => { if (measuring) (times.get(name) ?? times.set(name, []).get(name)!).push(ms); };
const fault = (what: string) => { if (!stopping && measuring) failures.set(what, (failures.get(what) ?? 0) + 1); };

const MATERIAL = ['s235jr', 's355j2', 'c45', '42crmo4'], FACETS = ['$class', '$state', '$area', 'werkstoff', 'beschaffung', 'norm', 'masse', 'oberflaeche', 'lieferant'];
const list = (): PartsQuery => ({ sort: [], columns: ['werkstoff', 'masse'], facets: FACETS, offset: 0, limit: 100, ...pick<() => Pick<PartsQuery, 'filters' | 'text'>>([
  () => ({ filters: [{ key: '$class', op: 'in', values: ['zylinderschraube'] }, { key: 'gewinde', op: 'in', values: [pick(['m6', 'm8', 'm10', 'm12'])] }] }), () => ({ filters: [{ key: 'werkstoff', op: 'in', values: [pick(MATERIAL)] }, { key: 'beschaffung', op: 'in', values: ['eigenfertigung'] }] }),
  () => ({ filters: [{ key: 'masse', op: 'range', min: 1, max: 1 + R(8) }] }), () => ({ text: pick(['welle', 'flansch', 'm8x30', 'lager 62', 'montiert', 'zahnrad']), filters: [] }), () => ({ filters: [{ key: '$state', op: 'in', values: ['in_work'] }] }), () => ({ filters: [] }),
])() });

async function person(token: string): Promise<void> {
  const signal = new AbortController(), send: typeof fetch = async (input, init) => {
    const r = await fetch(input, { ...init, headers: { ...init?.headers as Record<string, string>, cookie } });
    for (const c of r.headers.getSetCookie()) if (c.startsWith('plm_server=')) cookie = `${own}; ${c.split(';')[0]}`;   // bleibt wie ein Browser beim selben Serverprozess
    return r;
  }, own = `${o.adresse.startsWith('https:') ? '__Host-plm' : 'plm_session'}=${token}`;
  let cookie = own;
  const plain = createHttpClient({ base: o.adresse, fetch: send }), queries = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false, gcTime: 60_000 } } }), refresher = createRefresher(queries), client = withSaved(plain, refresher.saved);
  const call = async <N extends RouteName>(name: N, input: Input<N>, label: string = name, abort?: AbortSignal): Promise<Output<N>> => {
    const t = performance.now();
    try { const out = await client.call(name, input, abort ? { signal: abort } : {}); note(label, performance.now() - t); return out; }
    catch (e) { if (!abort?.aborted && !signal.signal.aborted) { if (e instanceof ClientError && e.problem.code === 'conflict') conflicts++; else fault(`${name}: ${e instanceof ClientError ? `${e.problem.code} ${e.problem.fields?.[0]?.message.de ?? e.problem.message.de}` : String(e)}`); } throw e; }
  };
  const off = client.live((event: LiveEvent) => { if (event.type === 'parts') for (const id of event.partIds) { const t = began.get(id); if (!t) continue; if (!arrived.has(id)) { arrived.add(id); setTimeout(() => { began.delete(id); arrived.delete(id); }, 2000); } if (R(20) === 0) note('bis zur Live-Meldung bei anderen', performance.now() - t); } refresher.onEvent(event); });
  // Was die offene Seite anzeigt, wie `useCall` im Browser
  let shown: (() => void)[] = [];
  const close = () => { shown.forEach(x => x()); shown = []; };
  const show = async <N extends RouteName>(name: N, input: Input<N>, label?: string): Promise<Output<N> | undefined> => {
    let first = true;
    const key: QueryKey = ['part', name, input], observer = new QueryObserver<Output<N>>(queries, { queryKey: key, queryFn: ({ signal: abort }) => { if (!first && measuring) refreshes++; const again = !first; first = false; return call(name, input, again ? `${label ?? name}, aufgefrischt` : label, abort); } });
    return new Promise(done => { shown.push(observer.subscribe(r => { if (!r.isPending && !r.isFetching) done(r.data); })); const now = observer.getCurrentResult(); if (!now.isPending && !now.isFetching) done(now.data); });
  };
  const sheet = async (x: Target) => { close(); const [d] = await Promise.all([show('partGet', { id: x.id, body: {} }), show('ebomLines', { id: x.revision, rule: 'latest', body: {} }), show('whereUsed', { id: x.id, body: {} }), show('commentList', { id: x.id, body: {} })]); return d; };
  const acts: [number, () => Promise<unknown>][] = [
    [34, () => { close(); return show('partsQuery', { body: list() }); }],
    [10, async () => { for (const q of pick([['wel', 'welle', 'welle 40'], ['m8', 'm8x3', 'm8x30'], ['lag', 'lager', 'lager 62']])) { await call('suggest', { q, limit: 8, body: {} }); await wait(250); } }],
    [22, () => sheet(pick(all))],
    [12, async () => { close(); const x = pick(assemblies); await Promise.all([show('partGet', { id: x.id, body: {} }), show('ebomTree', { id: x.revision, rule: 'latest', body: {} }), show('ebomLines', { id: x.revision, rule: 'latest', body: {} })]); }],
    [1, async () => { close(); const x = pick(tops); await Promise.all([show('partGet', { id: x.id, body: {} }), show('ebomTree', { id: x.revision, rule: 'latest', body: {} }, 'ebomTree, ganzes Produkt')]); }],
    [4, () => call('whereUsed', { id: pick(all).id, all: true, body: {} }, 'whereUsed, alle Ebenen')],
    [5, () => { close(); return show('workList', { body: {} }); }],
    [3, () => call('duplicates', { body: { classKey: 'zylinderschraube', attrs: { gewinde: 'm8', laenge: 30 }, limit: 5 } })],
    ...(o.ohneSchreiben ? [] : [
      [6, async () => { const x = pick(mine), d = await sheet(x); if (!d) return; await wait(500 + R(1000)); began.set(x.id, performance.now()); await call('revisionPatch', { id: x.revision, body: { version: d.revision.version, set: { masse: (1 + R(5000)) / 1000 } } }); }],
      [3, async () => { const x = pick(open), d = await sheet(x), lines = (await call('ebomLines', { id: x.revision, body: {} })); const line = lines.lines.find(l => !l.asRequired && l.unit === 'Stk'); if (!d || !line) return; await wait(300); began.set(x.id, performance.now()); await call('ebomEdit', { id: x.revision, body: { version: lines.version, ops: [{ op: 'update', lineUid: line.lineUid, quantity: 1 + R(20) }] } }); }],
    ] as [number, () => Promise<unknown>][]),
  ], sum = acts.reduce((n, [w]) => n + w, 0);
  await wait(R(PAUSE * 2));
  while (!stopping) {
    let at = Math.random() * sum;
    const act = acts.find(([w]) => (at -= w) < 0)![1];
    await act().catch(() => {});
    await wait(PAUSE * .5 + R(PAUSE));
  }
  signal.abort(); close(); off(); refresher.stop(); queries.clear();
}

const memory = (): number | undefined => { if (!o.container) return undefined; const [used, unit] = /^([\d.]+)(\w+)/.exec(execFileSync('docker', ['stats', '--no-stream', '--format', '{{.MemUsage}}', o.container], { encoding: 'utf8' }))!.slice(1) as [string, string]; return Math.round(Number(used) * (unit === 'GiB' ? 1024 : 1)); };
const loop = monitorEventLoopDelay({ resolution: 5 }), everyone = tokens.map(person);
await wait(WARMUP * 1000);
console.log(`Anlauf vorbei, gemessen wird ${SECONDS} s`);
loop.enable(); measuring = true;
const start = performance.now(), course: object[] = [];
while (performance.now() - start < SECONDS * 1000) {
  const window = Math.min(60_000, start + SECONDS * 1000 - performance.now());
  await wait(window);
  if (SECONDS > 120) { const calls = [...times].filter(([n]) => !n.startsWith('bis')), t = { minute: Math.round((performance.now() - start) / 60_000), aufrufe: calls.reduce((n, [, l]) => n + l.length, 0), filterP95: Math.round(p(times.get('partsQuery') ?? [], .95)), fehler: [...failures.values()].reduce((a, b) => a + b, 0), mb: memory() }; course.push(t); console.log(JSON.stringify(t)); if (o.verlauf) appendFileSync(o.verlauf, `${JSON.stringify(t)}\n`); }
}
measuring = false; stopping = true; loop.disable();
const took = (performance.now() - start) / 1000, rows = [...times].map(([name, l]) => ({ name, n: l.length, p50: p(l, .5), p95: p(l, .95), p99: p(l, .99), max: p(l, 1) })).sort((a, b) => b.n - a.n), calls = rows.filter(r => !r.name.startsWith('bis')).reduce((n, r) => n + r.n, 0);
console.log('\n| Aufruf | Anzahl | Mitte | 95 % | 99 % | längster |\n| --- | --- | --- | --- | --- | --- |\n' + rows.map(r => `| ${r.name} | ${r.n} | ${r.p50.toFixed(0)} ms | ${r.p95.toFixed(0)} ms | ${r.p99.toFixed(0)} ms | ${r.max.toFixed(0)} ms |`).join('\n'));
console.log(`\n${(calls / took).toFixed(0)} Aufrufe/s, davon ${(refreshes / took).toFixed(0)} zum Auffrischen. ${[...failures.values()].reduce((a, b) => a + b, 0)} Fehler ${JSON.stringify(Object.fromEntries(failures))}, ${conflicts} Konflikte beim Speichern. Lasterzeuger selbst: 99 % unter ${(loop.percentile(99) / 1e6).toFixed(0)} ms verspätet${o.container ? `. Speicher ${memory()} MB` : ''}`);
if (o.ergebnis) writeFileSync(o.ergebnis, JSON.stringify({ personen: PEOPLE, sekunden: took, rows, calls, refreshes, failures: Object.fromEntries(failures), conflicts, course }, null, 1));
await Promise.race([Promise.allSettled(everyone), wait(5000)]);
await db.query("delete from session where user_id in (select id from app_user where subject like $1)", [theirs]);
await db.close();
const slow = o.grenze !== '' && p(times.get('partsQuery') ?? [Infinity], .95) > Number(o.grenze);
if (slow) console.error(`Filtern ist langsamer als ${o.grenze} ms`);
process.exit(failures.size || slow ? 1 : 0);
