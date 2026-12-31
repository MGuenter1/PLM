// Misst Filter- und Strukturindex gegen die Zielwerte. Braucht eine gefüllte Datenbank:
// PLM_DATABASE_URL=postgres://… npm run seed -- 100000 && npm run bench:index
// Endet mit einem Fehler, wenn ein Zielwert verfehlt ist. PLM_BENCH_FACTOR=2 lässt auf langsamen Rechnern das Doppelte zu.
import { createApp } from '@plm/core';
import type { PartsQuery } from '@plm/contracts';
import { openPg } from '@plm/db/pg';
import { memoryFiles, memoryUploads } from '@plm/testdata/testing';

const url = process.env.PLM_DATABASE_URL, factor = Number(process.env.PLM_BENCH_FACTOR ?? 1);
if (!url) throw new Error('PLM_DATABASE_URL fehlt');
const db = openPg({ url }), failed: string[] = [];
const p95 = (list: number[]) => list.sort((a, b) => a - b)[Math.min(list.length - 1, Math.floor(list.length * .95))]!;
const report = (what: string, ms: number, target?: number, note = '') => { const bad = target !== undefined && ms > target * factor; if (bad) failed.push(what); console.log(`${bad ? '✗' : '✓'} ${what}: ${ms.toFixed(ms < 10 ? 1 : 0)} ms${target ? ` (Ziel ${target} ms)` : ''}${note && `, ${note}`}`); };
const measure = (what: string, runs: number, target: number | undefined, run: (i: number) => string | void) => { const list: number[] = []; let note: string | void = undefined; for (let i = 0; i < runs + 5; i++) { const t = performance.now(); note = run(i); if (i >= 5) list.push(performance.now() - t); } report(what, p95(list), target, note ?? ''); };

let started = performance.now();
const quiet = memoryFiles(), app = await createApp({ db, files: quiet, uploads: memoryUploads(), parallelJobs: 0, log: (level, text, detail) => { if (level === 'error') { failed.push(text); console.error(text, detail); } } });
report('Aufbau beider Indizes', performance.now() - started, 5000);
const [person] = await db.query<{ id: number }>("select id from app_user where subject = 'dev:alle'"), [limited] = await db.query<{ id: number }>("select id from app_user where subject = 'dev:getriebe'");
const { parts, structure, actor } = app.context(person!.id), narrow = app.context(limited!.id).actor;
globalThis.gc?.();
const memory = process.memoryUsage();
console.log(`  ${parts.status().rows} Revisionen, ${structure.status().rows} EBOM-Zeilen, Speicher ${Math.round((memory.heapUsed + memory.arrayBuffers) / 1e6)} MB`);

const NINE = ['$class', '$state', 'werkstoff', 'oberflaeche', 'beschaffung', 'lieferant', 'reach', 'gewinde', 'masse'], ALL = [...app.context(person!.id).config.attributes.filter(a => a.scope.includes('part') || a.scope.includes('revision')).map(a => a.key), '$class', '$state', '$area', '$usage', '$used', '$missing', '$has_geometry', '$open_change', '$updated_at'];
const base = { sort: [], columns: ['werkstoff', 'masse', 'laenge', 'beschaffung', 'lieferant'], offset: 0, limit: 100 } satisfies Partial<PartsQuery>;
const cases: Record<string, Pick<PartsQuery, 'text' | 'filters'> & Partial<PartsQuery>> = {
  'ohne Einschränkung': { filters: [] },
  'Schraube M8, 20–60 mm, freigegeben': { filters: [{ key: '$class', op: 'in', values: ['zylinderschraube'] }, { key: '$state', op: 'in', values: ['released'] }, { key: 'gewinde', op: 'in', values: ['m8'] }, { key: 'laenge', op: 'range', min: 20, max: 60 }] },
  'zwei Stähle, Eigenfertigung': { filters: [{ key: 'werkstoff', op: 'in', values: ['s235jr', 's355j2'] }, { key: 'beschaffung', op: 'in', values: ['eigenfertigung'] }] },
  '1–5 kg, verzinkt, nach Benennung': { filters: [{ key: 'masse', op: 'range', min: 1, max: 5 }, { key: 'oberflaeche', op: 'in', values: ['verzinkt'] }], sort: [{ key: '$name', dir: 'asc' }] },
  'Text „welle“, in Arbeit': { text: 'welle', filters: [{ key: '$state', op: 'in', values: ['in_work'] }] },
  'Text „e“, nach Masse und Benennung': { text: 'e', filters: [], sort: [{ key: 'masse', dir: 'desc' }, { key: '$name', dir: 'asc' }] },
  'Text „zylinder m8x30“': { text: 'zylinder m8x30', filters: [] },
};
const together: number[] = [];
for (const [name, q] of Object.entries(cases)) measure(`Filter, 9 Trefferzahlen, ${name}`, 60, 20, i => { const t = performance.now(), out = parts.query({ ...base, facets: NINE, ...q }, i % 2 ? actor : narrow); together.push(performance.now() - t); return `${out.total} Treffer`; });
report('Filter, 9 Trefferzahlen, alle Fälle zusammen', p95(together), 20);
measure(`Filter, alle ${ALL.length} Trefferzahlen`, 40, 100, () => { parts.query({ ...base, filters: cases['zwei Stähle, Eigenfertigung']!.filters, facets: ALL }, actor); });
measure('Vorschlag beim Tippen', 60, 20, i => { parts.suggest(['w', 'zahn', 'm8x', '2001', 'lager 62'][i % 5]!, 8, actor); });

const tops = await db.query<{ part: number; revision: number }>("select p.id as part, p.latest_revision_id as revision from part p where p.number between '200000' and '200059' order by p.id");
const sizes = tops.map(t => ({ ...t, n: structure.explode(t.revision, 'latest', actor).nodes.part.length })).sort((a, b) => Math.abs(a.n - 50_000) - Math.abs(b.n - 50_000)), big = sizes[0]!, scene = [...sizes].sort((a, b) => Math.abs(a.n - 10_000) - Math.abs(b.n - 10_000))[0]!;
for (const rule of ['latest', 'released', 'as_released', 'date:2024-06-30']) measure(`Auflösen, ${rule}`, 25, 100, () => { const tree = structure.explode(big.revision, rule, actor); return `${tree.nodes.part.length} Positionen`; });
measure('Auflösen samt JSON', 25, 300, () => `${(JSON.stringify(structure.explode(big.revision, 'latest', actor)).length / 1e6).toFixed(1)} MB`);
measure('Erste Ebene', 100, 50, () => { structure.explode(big.revision, 'latest', actor, 1); });
const [hot] = await db.query<{ id: number; n: number }>('select l.child_part_id as id, count(*) as n from ebom_line l join part p on p.latest_revision_id = l.revision_id group by 1 order by 2 desc limit 1');
measure('Verwendung direkt, häufigstes Teil', 40, 200, () => `${structure.parents(hot!.id, false).length} Baugruppen`);
measure('Verwendung über alle Ebenen, häufigstes Teil', 40, 200, () => { const list = structure.parents(hot!.id, true); return `${list.length} Baugruppen, ${list.filter(x => x.top).length} oberste`; });
measure('Kreisprüfung', 100, 50, i => { structure.contains(tops[i % tops.length]!.part, hot!.id + i); });
measure('Filter „verbaut in“, 9 Trefferzahlen', 40, 20, () => `${parts.query({ ...base, facets: NINE, filters: [], within: { partId: big.part, rule: 'latest' } }, actor).total} Teile`);
// Eine 3D-Szene kennt jeden Einbauort: 10.000 Knoten, Filter und Farben in einem Zug
const tree = structure.explode(scene.revision, 'latest', actor), nodes = Array.from({ length: 10_000 }, (_, i) => tree.parts.revisionId[tree.nodes.part[i % tree.nodes.part.length]!]!);
measure('Szene mit 10.000 Teilen: Filter und Farben', 40, 50, () => { const hits = new Set(parts.match({ filters: [{ key: 'werkstoff', op: 'in', values: ['stahl', 's235jr'] }], within: { partId: scene.part, rule: 'latest' } }, actor)); parts.values(nodes, 'werkstoff', actor); return `${nodes.filter(id => hits.has(id)).length} hervorgehoben`; });

// Zweiter Prozess mit eigenen Verbindungen: wie lange nach dem Speichern sehen beide die Änderung? Geändert wird am System vorbei, wie es ein anderer Server täte.
const otherDb = openPg({ url }), other = await createApp({ db: otherDb, files: quiet, uploads: memoryUploads(), parallelJobs: 0 }), others = other.context(person!.id);
const visible = async (seen: (index: typeof parts, who: typeof actor) => boolean) => { const t = performance.now(); while (!seen(parts, actor) || !seen(others.parts, others.actor)) { if (performance.now() - t > 20_000) throw new Error('Änderung kommt nicht an'); await new Promise(done => setImmediate(done)); } return performance.now() - t; };
const single = await db.query<{ id: number; revision: number; usage: string }>("select id, latest_revision_id as revision, usage_state as usage from part where usage_state = 'active' order by id desc limit 30"), delays: number[] = [];
for (const usage of ['blocked', 'active'] as const) for (const p of single) { await db.query('update part set usage_state = $2 where id = $1', [p.id, usage]); delays.push(await visible((index, who) => index.rows([p.revision], [], who)[0]!.usage === usage)); }
report('Änderung in beiden Prozessen sichtbar', p95(delays), 50, `längstens ${Math.max(...delays).toFixed(0)} ms`);
const many = await db.query<{ id: number; revision: number }>("select id, latest_revision_id as revision from part where usage_state = 'active' order by id limit 10000"), bulk: number[] = [];
for (const usage of ['blocked', 'active'] as const) { await db.query('update part set usage_state = $2 where id = any($1::bigint[])', [many.map(p => p.id), usage]); bulk.push(await visible((index, who) => many.every(p => index.rows([p.revision], [], who)[0]!.usage === usage))); }
report('10.000 Änderungen auf einmal in beiden Prozessen sichtbar', Math.max(...bulk));
await other.stop(); await otherDb.close();

started = performance.now();
const check = await app.checkIndexes();
report('Nächtlicher Vergleich mit der Datenbank', performance.now() - started, undefined, check.ok ? 'keine Abweichung' : `ABWEICHUNG bei ${check.wrong.length} Teilen`);
if (!check.ok) failed.push('Vergleich mit der Datenbank');
await app.stop();
await db.close();
if (failed.length) { console.error(`\nVerfehlt: ${failed.join(', ')}`); process.exitCode = 1; }
