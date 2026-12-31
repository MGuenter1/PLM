// Erzeugt synthetische PLM-Daten: Teile, Revisionen, konfigurierbare Attribute, EBOM-Zeilen.
// Aufruf: node gen.js <schema> <anzahlTeile>
const { Client } = require('pg');
const { from: copyFrom } = require('pg-copy-streams');
const { once } = require('events');
const schema = process.argv[2] || 's100k', N = +(process.argv[3] || 100000);
let s = 42; const rnd = () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const R = n => Math.floor(rnd() * n), pick = a => a[R(a.length)];
const zipf = n => Math.min(n - 1, Math.floor(Math.pow(n, rnd()) - 1 + rnd()));

// ---- Klassen und Attributdefinitionen (wie ein Administrator sie anlegen würde) ----
const WERK = ['S235JR', 'S355J2', 'C45', '42CrMo4', '16MnCr5', '100Cr6', 'X5CrNi18-10', 'X6CrNiMoTi17-12-2', 'EN AW-6060', 'EN AW-7075', 'EN-GJL-250', 'EN-GJS-400', 'CuSn8', 'NBR', 'FKM', 'PA66', 'POM', 'PTFE', 'Stahl 8.8', 'Stahl 10.9', 'A2-70', 'A4-80'];
const OBER = ['blank', 'verzinkt', 'Zn-Ni', 'brüniert', 'eloxiert', 'pulverbeschichtet', 'phosphatiert', 'vernickelt'];
const base = [
  { key: 'werkstoff', type: 'list', values: WERK }, { key: 'oberflaeche', type: 'list', values: OBER, p: .7 },
  { key: 'masse', type: 'num', min: .001, max: 40 }, { key: 'beschaffung', type: 'list', values: ['Eigenfertigung', 'Kaufteil', 'Lohnfertigung'] },
  { key: 'lieferant', type: 'list', values: Array.from({ length: 180 }, (_, i) => 'Lieferant ' + String(i + 1).padStart(3, '0')), p: .5 },
  { key: 'rohs', type: 'bool' }, { key: 'reach', type: 'list', values: ['konform', 'nicht geprüft', 'nicht konform'] },
  { key: 'erstmuster_am', type: 'date', p: .4 }, { key: 'kostenstelle', type: 'list', values: Array.from({ length: 40 }, (_, i) => String(4100 + i * 10)), p: .6 },
  { key: 'bemerkung', type: 'text', p: .15 },
];
const D = [3, 4, 5, 6, 8, 10, 12, 16, 20, 24, 30, 36], L = n => ({ key: n, type: 'num', min: 1, max: 400, step: 1 });
const classes = [
  ['Zylinderschraube', ['ISO 4762'], [{ key: 'gewinde', type: 'num', values: D }, { key: 'laenge', type: 'num', min: 5, max: 200, step: 5 }, { key: 'festigkeit', type: 'list', values: ['8.8', '10.9', '12.9', 'A2-70', 'A4-80'] }, { key: 'antrieb', type: 'list', values: ['Innensechskant', 'Innensechsrund'] }]],
  ['Sechskantschraube', ['ISO 4014', 'ISO 4017'], [{ key: 'gewinde', type: 'num', values: D }, { key: 'laenge', type: 'num', min: 5, max: 200, step: 5 }, { key: 'festigkeit', type: 'list', values: ['8.8', '10.9', '12.9'] }]],
  ['Sechskantmutter', ['ISO 4032'], [{ key: 'gewinde', type: 'num', values: D }, { key: 'festigkeit', type: 'list', values: ['8', '10', '12'] }]],
  ['Scheibe', ['ISO 7089'], [{ key: 'gewinde', type: 'num', values: D }, { key: 'dicke', type: 'num', min: .5, max: 5, step: .5 }]],
  ['Rillenkugellager', ['DIN 625'], [{ key: 'bohrung', type: 'num', values: [10, 12, 15, 17, 20, 25, 30, 35, 40, 50] }, { key: 'aussen', type: 'num', min: 26, max: 110, step: 1 }, { key: 'tragzahl', type: 'num', min: 3, max: 70, step: .1 }, { key: 'dichtung', type: 'list', values: ['offen', '2RS', '2Z'] }]],
  ['O-Ring', ['ISO 3601'], [{ key: 'innen', type: 'num', min: 2, max: 300, step: .5 }, { key: 'schnur', type: 'num', values: [1.5, 2, 2.5, 3, 4, 5] }, { key: 'haerte', type: 'num', values: [70, 80, 90] }]],
  ['Welle', [], [L('durchmesser'), L('laenge'), { key: 'haertung', type: 'list', values: ['keine', 'einsatzgehärtet', 'induktiv', 'nitriert'] }, { key: 'wuchtguete', type: 'list', values: ['G2.5', 'G6.3', 'G16'], p: .3 }]],
  ['Zahnrad', [], [{ key: 'zaehne', type: 'num', min: 12, max: 160, step: 1 }, { key: 'modul', type: 'num', values: [1, 1.5, 2, 2.5, 3, 4, 5] }, { key: 'breite', type: 'num', min: 5, max: 90, step: 1 }, { key: 'qualitaet', type: 'list', values: ['5', '6', '7', '8'] }]],
  ['Flansch', [], [{ key: 'dn', type: 'num', values: [15, 20, 25, 32, 40, 50, 65, 80, 100] }, { key: 'pn', type: 'num', values: [6, 10, 16, 25, 40] }, L('durchmesser')]],
  ['Gehäuse', [], [L('laenge'), L('breite'), L('hoehe'), { key: 'verfahren', type: 'list', values: ['Guss', 'Schweißen', 'Fräsen', 'Druckguss'] }]],
  ['Halter', [], [{ key: 'blechdicke', type: 'num', values: [1, 1.5, 2, 3, 4, 5, 6] }, L('laenge'), { key: 'verfahren', type: 'list', values: ['Laser', 'Kanten', 'Stanzen'] }]],
  ['Abdeckung', [], [{ key: 'blechdicke', type: 'num', values: [1, 1.5, 2, 3] }, L('laenge'), L('breite'), { key: 'ral', type: 'list', values: ['RAL 5010', 'RAL 7016', 'RAL 7035', 'RAL 9005', 'RAL 9010'] }]],
  ['Buchse', [], [L('innen'), L('aussen'), L('laenge')]],
  ['Kabel', [], [{ key: 'querschnitt', type: 'num', values: [.25, .5, .75, 1, 1.5, 2.5, 4] }, { key: 'adern', type: 'num', values: [2, 3, 4, 5, 7, 12, 25] }, L('laenge'), { key: 'mantel', type: 'list', values: ['PVC', 'PUR', 'TPE'] }]],
  ['Sensor', [], [{ key: 'prinzip', type: 'list', values: ['induktiv', 'optisch', 'kapazitiv', 'Ultraschall'] }, { key: 'reichweite', type: 'num', min: 1, max: 6000, step: 1 }, { key: 'schutzart', type: 'list', values: ['IP54', 'IP65', 'IP67', 'IP69K'] }, { key: 'ausgang', type: 'list', values: ['PNP', 'NPN', 'IO-Link', '4-20 mA'] }]],
  ['Baugruppe', [], [{ key: 'pruefdruck', type: 'num', min: 1, max: 400, step: 1, p: .3 }, { key: 'montagezeit', type: 'num', min: 1, max: 480, step: 1, p: .5 }, { key: 'schutzart', type: 'list', values: ['IP54', 'IP65', 'IP67'], p: .3 }]],
];
const defs = new Map(); const addDef = (d, c) => { if (!defs.has(d.key)) defs.set(d.key, { id: defs.size + 1, ...d, cls: new Set() }); defs.get(d.key).cls.add(c); };
base.forEach(d => addDef(d, 0)); classes.forEach((c, i) => c[2].forEach(d => addDef(d, i + 1)));
const val = d => { if (d.p != null && rnd() > d.p) return undefined; if (d.type === 'list') return d.values[zipf(d.values.length)]; if (d.type === 'bool') return rnd() < .9; if (d.type === 'date') return `20${18 + R(9)}-${String(1 + R(12)).padStart(2, '0')}-${String(1 + R(28)).padStart(2, '0')}`; if (d.type === 'text') return pick(['Vor Montage entfetten', 'Nur Originalteil verwenden', 'Siehe Prüfplan', 'Kanten gebrochen 0,5', 'Lieferung in Schutzfolie']) + ' ' + R(999); if (d.values) return pick(d.values); const v = d.min + rnd() * (d.max - d.min); return +(d.step ? Math.round(v / d.step) * d.step : v).toFixed(3); };
const REV = 'ABCDEFGHJK';

(async () => {
  const c = new Client({ host: '127.0.0.1', port: 5439, user: 'postgres', password: 'bench', database: 'postgres' }); await c.connect();
  await c.query(`drop schema if exists ${schema} cascade; create schema ${schema}; set search_path=${schema};
    create table attr_def(id smallint primary key, key text, type text, classes smallint[]);
    create table part(id int primary key, number text not null, name text not null, class_id smallint, project_id smallint, unit text, latest_rev int, released_rev int);
    create table rev(id int primary key, part_id int not null, rev text, seq smallint, status smallint, released_at timestamptz, latest boolean, attrs jsonb not null, search text not null);
    create table ebom(id bigint generated always as identity, parent_rev int not null, find_no int, child_part int not null, qty numeric(12,3), unit text, attrs jsonb);`);
  for (const d of defs.values()) await c.query('insert into attr_def values($1,$2,$3,$4)', [d.id, d.key, d.type, [...d.cls]]);
  const stream = async (sql, gen) => { const st = c.query(copyFrom(sql)); for (const line of gen) if (!st.write(line)) await once(st, 'drain'); st.end(); await once(st, 'finish'); };
  const esc = x => String(x).replace(/\\/g, '\\\\').replace(/\t/g, ' ').replace(/\n/g, ' ');
  // Baugruppenanteil 15 %, Ebenen: 0 Produkt, 1, 2, 3
  const nAsm = Math.floor(N * .15), lvl = [Math.max(20, Math.floor(nAsm * .004)), Math.floor(nAsm * .05), Math.floor(nAsm * .22)]; lvl.push(nAsm - lvl[0] - lvl[1] - lvl[2]);
  const start = [0]; lvl.forEach((x, i) => start.push(start[i] + x));
  const parts = [], revs = []; let rid = 0;
  for (let i = 0; i < N; i++) {
    const asm = i < nAsm, cid = asm ? 16 : 1 + zipf(15), cl = classes[cid - 1], av = {};
    for (const d of defs.values()) if (d.cls.has(0) || d.cls.has(cid)) { const cd = cl[2].find(x => x.key === d.key) || d, v = val(cd); if (v !== undefined) av[d.id] = v; }
    const g = k => av[defs.get(k)?.id], nm = asm ? pick(['Antrieb', 'Gehäuse', 'Pumpe', 'Ventilblock', 'Schaltschrank', 'Förderband', 'Greifer', 'Spindel']) + ', montiert ' + R(9999) : cl[0] + (cl[1].length ? ' ' + pick(cl[1]) : '') + (g('gewinde') ? ` M${g('gewinde')}` + (g('laenge') ? `×${g('laenge')}` : '') : g('durchmesser') ? ` ${g('durchmesser')}×${g('laenge') ?? ''}` : ` ${100 + R(9900)}`);
    const nr = String(100000 + i), n = Math.min(8, 1 + Math.floor(-Math.log(1 - rnd()) * 1.6)); let rel = null, last;
    for (let k = 0; k < n; k++) { rid++; const lastOne = k === n - 1, st = lastOne ? pick([3, 3, 3, 3, 1, 2]) : 4; if (st >= 3) rel = rid; last = rid; revs.push([rid, i + 1, REV[k], k + 1, st, st >= 3 ? `20${20 + Math.min(6, k)}-0${1 + R(9)}-1${R(9)} 08:00+00` : '\\N', lastOne ? 't' : 'f', JSON.stringify(av), `${nr} ${nm} ${g('werkstoff') || ''}`.toLowerCase().replace(/×/g, 'x')]); }
    parts.push([i + 1, nr, nm, cid, 1 + zipf(60), 'Stk', last, rel ?? '\\N', asm]);
  }
  await stream(`copy ${schema}.part from stdin`, (function* () { for (const p of parts) yield p.slice(0, 8).map(x => x === '\\N' ? x : esc(x)).join('\t') + '\n'; })());
  await stream(`copy ${schema}.rev from stdin`, (function* () { for (const r of revs) yield r.map((x, i) => x === '\\N' ? x : esc(x)).join('\t') + '\n'; })());
  // EBOM: jede Revision einer Baugruppe hat eigene Zeilen
  const nLeaf = N - nAsm, byPart = new Map(); for (const r of revs) { if (r[1] <= nAsm) (byPart.get(r[1]) || byPart.set(r[1], []).get(r[1])).push(r[0]); }
  const level = i => { let l = 0; while (i >= start[l + 1]) l++; return l; };
  let nl = 0;
  await stream(`copy ${schema}.ebom(parent_rev,find_no,child_part,qty,unit,attrs) from stdin`, (function* () {
    for (let i = 0; i < nAsm; i++) {
      const l = level(i), lines = [], nSub = l === 3 ? 0 : [22, 12, 6][l] + R(8), nLeafs = (l === 0 ? 10 : 8) + R(18), seen = new Set();
      for (let k = 0; k < nSub; k++) { const a = start[l + 1] + R(lvl[l + 1]); if (!seen.has(a)) { seen.add(a); lines.push([a + 1, 1 + (rnd() < .2 ? R(4) : 0)]); } }
      for (let k = 0; k < nLeafs; k++) { const a = nAsm + (rnd() < .5 ? zipf(nLeaf) : R(nLeaf)); if (!seen.has(a)) { seen.add(a); lines.push([a + 1, rnd() < .5 ? 1 : 1 + R(16)]); } }
      byPart.get(i + 1).forEach((rv, k) => { lines.forEach(([ch, q], j) => { if (k < byPart.get(i + 1).length - 1 && j === k) return; nl++; }); });
      for (const [k, rv] of byPart.get(i + 1).entries()) for (const [j, [ch, q]] of lines.entries()) { if (k < byPart.get(i + 1).length - 1 && j === k) continue; yield `${rv}\t${(j + 1) * 10}\t${ch}\t${q}\tStk\t${rnd() < .1 ? '{"r":"' + 'EMRSX'[R(5)] + R(99) + '"}' : '\\N'}\n`; }
    }
  })());
  console.log(JSON.stringify({ schema, parts: parts.length, revs: revs.length, ebom: nl, attrDefs: defs.size, assemblies: nAsm, levels: lvl }));
  await c.query(`set search_path=${schema}; alter table ebom add primary key(id); create index on ebom(parent_rev) include(child_part,qty,find_no); create index on ebom(child_part) include(parent_rev,qty); create index on rev(part_id, released_at desc); create unique index on part(number); analyze;`);
  await c.end();
})().catch(e => { console.error(e); process.exit(1); });
