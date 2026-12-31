// Kleiner API-Server wie im Konzept: Spaltenindex im Prozess, PostgreSQL als führende Quelle, Aktualisierung per LISTEN/NOTIFY
const http = require('http'); const zlib = require('zlib'); const cluster = require('cluster'); const { Client, Pool } = require('pg'); const { ColIndex } = require('./colindex.js');
const S = process.env.SCHEMA || 's100k', PORT = 8099, cfg = { host: '127.0.0.1', port: 5439, user: 'postgres', password: 'bench', database: 'postgres' };
if (cluster.isPrimary) { const n = +(process.env.PROCS || 2); let up = 0; for (let i = 0; i < n; i++) cluster.fork().on('message', () => { if (++up === n) console.log('bereit'); }); }
else (async () => {
  const c = new Client(cfg); await c.connect(); const defs = (await c.query(`select * from ${S}.attr_def order by id`)).rows; const ix = await new ColIndex(defs).load(c, S);
  const pool = new Pool({ ...cfg, max: 8, options: `-c search_path=${S},public` });
  await c.query('listen part_changed'); const seen = new Map(); c.on('notification', m => { const p = JSON.parse(m.payload), row = ix.rowOf.get(p.part), col = ix.cols.get('a' + p.attr); col.v[row] = col.num ? +p.value : ix.code(col, p.value); seen.set(p.part, p.value); });
  const send = (res, o) => { const b = Buffer.from(JSON.stringify(o)); if (b.length > 1400) { res.writeHead(200, { 'content-type': 'application/json', 'content-encoding': 'gzip' }); res.end(zlib.gzipSync(b, { level: 1 })); } else { res.writeHead(200, { 'content-type': 'application/json' }); res.end(b); } };
  http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    if (u.pathname === '/filter') { let body = ''; req.on('data', d => body += d).on('end', () => send(res, ix.query(JSON.parse(body)))); }
    else if (u.pathname === '/bom') pool.query({ name: 'lvl', text: `select e.id, e.find_no, e.qty::float8, p.number, p.name, r.rev, r.status, exists(select 1 from ebom x where x.parent_rev=p.latest_rev) kids from ebom e join part p on p.id=e.child_part join rev r on r.id=p.latest_rev where e.parent_rev=$1 order by e.find_no`, values: [+u.searchParams.get('rev')] }).then(r => send(res, r.rows));
    else if (u.pathname === '/part') pool.query({ name: 'part', text: `select p.*, r.rev, r.status, r.attrs, (select json_agg(json_build_object('rev',x.rev,'status',x.status,'at',x.released_at) order by x.seq) from rev x where x.part_id=p.id) history from part p join rev r on r.id=p.latest_rev where p.id=$1`, values: [+u.searchParams.get('id')] }).then(r => send(res, r.rows[0]));
    else if (u.pathname === '/set') { const id = +u.searchParams.get('id'), v = u.searchParams.get('v'); pool.connect().then(async k => { await k.query('begin'); await k.query(`update rev set attrs=attrs||jsonb_build_object('9',$2::text) where id=(select latest_rev from part where id=$1)`, [id, v]); await k.query(`select pg_notify('part_changed',$1)`, [JSON.stringify({ part: id, attr: 9, value: v })]); await k.query('commit'); k.release(); send(res, { ok: 1, pid: process.pid }); }); }
    else if (u.pathname === '/seen') send(res, { v: seen.get(+u.searchParams.get('id')) ?? null, pid: process.pid });
    else { res.writeHead(404); res.end(); }
  }).listen(PORT, () => process.send('up'));
})();
