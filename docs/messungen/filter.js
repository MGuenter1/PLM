// Vergleich: dieselben Filter gegen EAV, JSONB, echte Spalten und Spaltenindex im Arbeitsspeicher
const { Client } = require('pg'); const { ColIndex } = require('./colindex.js');
const S = process.argv[2] || 's100k', RUNS = +(process.argv[3] || 25);
const F = ['1', '2', '4', '5', '6', '7', '9']; // Facetten: Werkstoff, Oberfläche, Beschaffung, Lieferant, RoHS, REACH, Kostenstelle (dazu Klasse und Status)
const sc = {
  'Schraube M8, 20–60 mm, freigegeben': { cls: 1, st: [3], eq: { 11: 8 }, rng: { 12: [20, 60] } },
  'Stahl + Eigenfertigung': { inn: { 1: ['S235JR', 'S355J2'] }, eq: { 4: 'Eigenfertigung' } },
  'Text „welle“, in Arbeit': { st: [1], text: 'welle' },
  'Nur Status freigegeben': { st: [3] },
  '1–5 kg, verzinkt, RoHS': { rng: { 3: [1, 5] }, eq: { 2: 'verzinkt', 6: true } },
};
const q = x => typeof x === 'number' ? x : `'${x}'`;
function jsonb(f) { const w = ['r.latest']; if (f.cls) w.push(`p.class_id=${f.cls}`); if (f.st) w.push(`r.status in (${f.st})`); if (f.text) w.push(`r.search like '%${f.text}%'`); if (f.eq) w.push(`r.attrs @> '${JSON.stringify(f.eq)}'`); for (const [k, v] of Object.entries(f.inn || {})) w.push('(' + v.map(x => `r.attrs @> '${JSON.stringify({ [k]: x })}'`).join(' or ') + ')'); for (const [k, [a, b]] of Object.entries(f.rng || {})) w.push(`(r.attrs->>'${k}')::numeric between ${a} and ${b}`); return `select r.id, r.status, r.attrs, p.number, p.name, p.class_id from rev r join part p on p.id=r.part_id where ${w.join(' and ')}`; }
const jsonFacet = `select k, v, count(*)::int n from hits, lateral (values ('class', class_id::text), ('status', status::text), ${F.map(k => `('${k}', attrs->>'${k}')`).join(',')}) x(k,v) where v is not null group by 1,2`;
function wide(f) { const w = ['true']; if (f.cls) w.push(`class_id=${f.cls}`); if (f.st) w.push(`status in (${f.st})`); if (f.text) w.push(`search like '%${f.text}%'`); for (const [k, v] of Object.entries(f.eq || {})) w.push(`a${k}=${typeof v === 'boolean' ? `'${v}'` : q(v)}`); for (const [k, v] of Object.entries(f.inn || {})) w.push(`a${k} in (${v.map(q)})`); for (const [k, [a, b]] of Object.entries(f.rng || {})) w.push(`a${k} between ${a} and ${b}`); return `select * from wide where ${w.join(' and ')}`; }
const wideFacet = `select grouping(class_id,status,${F.map(k => 'a' + k)}) g, class_id, status, ${F.map(k => 'a' + k)}, count(*)::int n from hits group by grouping sets ((class_id),(status),${F.map(k => `(a${k})`)})`;
function eav(f) { const w = ['r.latest']; if (f.cls) w.push(`p.class_id=${f.cls}`); if (f.st) w.push(`r.status in (${f.st})`); if (f.text) w.push(`r.search like '%${f.text}%'`); const ex = (k, c) => w.push(`exists(select 1 from eav e where e.rev_id=r.id and e.attr_id=${k} and ${c})`); for (const [k, v] of Object.entries(f.eq || {})) ex(k, typeof v === 'number' ? `vnum=${v}` : `vtext='${v}'`); for (const [k, v] of Object.entries(f.inn || {})) ex(k, `vtext in (${v.map(q)})`); for (const [k, [a, b]] of Object.entries(f.rng || {})) ex(k, `vnum between ${a} and ${b}`); return `select r.id, r.status, p.number, p.name, p.class_id from rev r join part p on p.id=r.part_id where ${w.join(' and ')}`; }
const eavFacet = `select e.attr_id::text k, e.vtext v, count(*)::int n from hits h join eav e on e.rev_id=h.id where e.attr_id in (${F}) group by 1,2 union all select 'class', class_id::text, count(*)::int from hits group by 2 union all select 'status', status::text, count(*)::int from hits group by 2`;
const combo = (h, fc) => `with hits as materialized (${h}) select (select count(*)::int from hits) total, (select json_agg(t) from (select id, number, name, status from hits order by number limit 100) t) page, (select json_agg(t) from (${fc}) t) facets`;
const pageOnly = h => `with hits as materialized (${h}) select (select count(*)::int from hits) total, (select json_agg(t) from (select id, number, name, status from hits order by number limit 100) t) page`;
const st = a => { a.sort((x, y) => x - y); return { p50: a[Math.floor(a.length / 2)], p95: a[Math.min(a.length - 1, Math.floor(a.length * .95))] }; };
const f1 = x => x < 10 ? x.toFixed(1) : Math.round(x).toString();
(async () => {
  const c = new Client({ host: '127.0.0.1', port: 5439, user: 'postgres', password: 'bench', database: 'postgres' }); await c.connect(); await c.query(`set search_path=${S},public`);
  const defs = (await c.query('select * from attr_def order by id')).rows; const ix = await new ColIndex(defs).load(c, S);
  const h0 = process.memoryUsage(); console.log(`Spaltenindex: ${ix.n} Zeilen, ${defs.length} Attribute, Aufbau ${Math.round(ix.loadMs)} ms, Heap ${Math.round(h0.heapUsed / 1e6)} MB, Puffer ${Math.round(h0.arrayBuffers / 1e6)} MB`);
  const res = [], all = {};
  for (const [name, f] of Object.entries(sc)) {
    const row = { name }; let tot = {};
    for (const [v, h, fc] of [['EAV', eav(f), eavFacet], ['JSONB', jsonb(f), jsonFacet], ['Spalten', wide(f), wideFacet]]) for (const [m, sql] of [['Seite', pageOnly(h)], ['Seite+Facetten', combo(h, fc)]]) {
      const t = []; let r; for (let i = 0; i < RUNS; i++) { const a = process.hrtime.bigint(); r = await c.query(sql); t.push(Number(process.hrtime.bigint() - a) / 1e6); } t.shift(); (all[v + ' ' + m] ||= []).push(...t); row[v + ' ' + m] = st(t); tot[v] = r.rows[0].total; }
    const Q = { text: f.text, filters: [...(f.cls ? [{ col: 'class', in: [f.cls] }] : []), ...(f.st ? [{ col: 'status', in: f.st }] : []), ...Object.entries(f.eq || {}).map(([k, v]) => ix.cols.get('a' + k).num ? { col: 'a' + k, min: v, max: v } : { col: 'a' + k, in: [String(v)] }), ...Object.entries(f.inn || {}).map(([k, v]) => ({ col: 'a' + k, in: v })), ...Object.entries(f.rng || {}).map(([k, [a, b]]) => ({ col: 'a' + k, min: a, max: b }))] };
    for (const [m, fc] of [['Seite', []], ['Seite+Facetten', ['class', 'status', ...F.map(k => 'a' + k)]], ['Seite+alle 47 Facetten', [...ix.cols.keys()]]]) { const t = []; let r; for (let i = 0; i < RUNS * 4; i++) { const a = process.hrtime.bigint(); r = ix.query({ ...Q, facets: fc }); JSON.stringify(r); t.push(Number(process.hrtime.bigint() - a) / 1e6); } t.shift(); (all['Index ' + m] ||= []).push(...t); row['Index ' + m] = st(t); tot.Index = r.total; }
    if (new Set(Object.values(tot)).size > 1) console.log('ACHTUNG Trefferzahlen verschieden', name, tot); row.hits = tot.Index; res.push(row);
  }
  for (const r of res) { console.log(`\n${r.name} (${r.hits} Treffer)`); for (const [k, v] of Object.entries(r)) if (v?.p50 != null) console.log(`  ${k.padEnd(28)} p50 ${f1(v.p50).padStart(6)} ms   p95 ${f1(v.p95).padStart(6)} ms`); }
  console.log('\nÜber alle Filter'); for (const [k, a] of Object.entries(all)) { const v = st(a); console.log(`  ${k.padEnd(28)} p50 ${f1(v.p50).padStart(6)} ms   p95 ${f1(v.p95).padStart(6)} ms   max ${f1(a.at(-1)).padStart(6)} ms`); }
  await c.end();
})().catch(e => { console.error(e); process.exit(1); });
