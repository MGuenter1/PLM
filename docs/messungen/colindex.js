// Spaltenindex im Arbeitsspeicher: eine Spalte je filterbarem Attribut, Zeilen = aktuelle Revisionen.
// Wird aus PostgreSQL aufgebaut und bleibt jederzeit daraus wiederherstellbar.
class ColIndex {
  constructor(defs) { this.defs = defs; this.n = 0; this.cols = new Map(); this.rowOf = new Map(); }
  async load(client, schema) {
    const t0 = process.hrtime.bigint();
    const { rows: [{ n }] } = await client.query(`select count(*)::int n from ${schema}.rev where latest`);
    const cap = Math.ceil(n * 1.1) + 1000; this.cap = cap;
    for (const d of this.defs) this.cols.set('a' + d.id, d.type === 'num' ? { num: true, v: new Float64Array(cap).fill(NaN) } : { v: new Uint16Array(cap), dict: [null], code: new Map() });
    for (const k of ['class', 'status', 'project']) this.cols.set(k, { v: new Uint16Array(cap), dict: [null], code: new Map() });
    this.id = new Uint32Array(cap); this.part = new Uint32Array(cap); this.number = new Array(cap); this.name = new Array(cap); this.revl = new Array(cap); const txt = [];
    const Cursor = 20000; await client.query('begin'); await client.query(`declare c cursor for select r.id, r.part_id, r.rev, r.status, r.attrs::text a, r.search, p.number, p.name, p.class_id, p.project_id from ${schema}.rev r join ${schema}.part p on p.id=r.part_id where r.latest order by p.number`);
    for (;;) { const { rows } = await client.query(`fetch ${Cursor} from c`); if (!rows.length) break; for (const r of rows) this.put(this.n++, r, txt); }
    await client.query('commit');
    this.setText(txt); this.loadMs = Number(process.hrtime.bigint() - t0) / 1e6; return this;
  }
  code(c, v) { let k = c.code.get(v); if (k === undefined) { k = c.dict.length; c.dict.push(v); c.code.set(v, k); } return k; }
  put(i, r, txt) {
    this.id[i] = r.id; this.part[i] = r.part_id; this.number[i] = r.number; this.name[i] = r.name; this.revl[i] = r.rev; this.rowOf.set(r.part_id, i);
    const a = JSON.parse(r.a); for (const d of this.defs) { const c = this.cols.get('a' + d.id), v = a[d.id]; c.v[i] = c.num ? (v === undefined ? NaN : v) : v === undefined ? 0 : this.code(c, String(v)); }
    this.cols.get('class').v[i] = this.code(this.cols.get('class'), r.class_id); this.cols.get('status').v[i] = this.code(this.cols.get('status'), r.status); this.cols.get('project').v[i] = this.code(this.cols.get('project'), r.project_id);
    if (txt) txt[i] = r.search;
  }
  setText(txt) { this.txt = txt.join('\n') + '\n'; this.off = new Uint32Array(txt.length + 1); let o = 0; txt.forEach((t, i) => { this.off[i] = o; o += t.length + 1; }); this.off[txt.length] = o; }
  // Textsuche: alle Wörter müssen als Teilzeichenkette vorkommen
  textMask(q) {
    const w = q.toLowerCase().replace(/×/g, 'x').split(/\s+/).filter(Boolean).sort((a, b) => b.length - a.length); if (!w.length) return null;
    const m = new Uint8Array(this.n), { txt, off, n } = this; let p = txt.indexOf(w[0]), i = 0;
    while (p >= 0) { let lo = i, hi = n - 1; while (lo < hi) { const mid = (lo + hi + 1) >> 1; off[mid] <= p ? lo = mid : hi = mid - 1; } i = lo; let ok = true; for (let k = 1; k < w.length; k++) { const q2 = txt.indexOf(w[k], off[i]); if (q2 < 0 || q2 >= off[i + 1]) { ok = false; break; } } if (ok) m[i] = 1; if (++i >= n) break; p = txt.indexOf(w[0], off[i]); }
    return m;
  }
  // filter: [{col, in:[...]} | {col, min, max}], visible: Set erlaubter Projekte oder null; Facettenzahlen ignorieren jeweils den eigenen Filter
  query({ text, filters = [], facets = [], visible = null, limit = 100, sort = 'number' }) {
    const n = this.n, miss = new Uint8Array(n), which = new Uint8Array(n); const tm = text ? this.textMask(text) : null; if (tm) for (let i = 0; i < n; i++) if (!tm[i]) miss[i] = 9;
    if (visible) { const c = this.cols.get('project'), ok = new Uint8Array(c.dict.length); visible.forEach(v => { const k = c.code.get(v); if (k) ok[k] = 1; }); const v = c.v; for (let i = 0; i < n; i++) if (!ok[v[i]]) miss[i] = 9; }
    filters.forEach((f, fi) => { const c = this.cols.get(f.col), v = c.v; if (c.num) { const lo = f.min ?? -Infinity, hi = f.max ?? Infinity; for (let i = 0; i < n; i++) if (!(v[i] >= lo && v[i] <= hi)) { miss[i]++; which[i] = fi + 1; } } else { const ok = new Uint8Array(c.dict.length); f.in.forEach(x => { const k = c.code.get(x); if (k) ok[k] = 1; }); for (let i = 0; i < n; i++) if (!ok[v[i]]) { miss[i]++; which[i] = fi + 1; } } });
    let total = 0; const hits = []; for (let i = 0; i < n; i++) if (miss[i] === 0) { total++; if (hits.length < limit) hits.push(i); }
    const out = {}; for (const fc of facets) { const c = this.cols.get(fc), v = c.v, own = filters.findIndex(f => f.col === fc) + 1;
      if (c.num) { let mn = Infinity, mx = -Infinity, cnt = 0; for (let i = 0; i < n; i++) if (miss[i] === 0 || (own && miss[i] === 1 && which[i] === own)) { const x = v[i]; if (x === x) { cnt++; if (x < mn) mn = x; if (x > mx) mx = x; } } out[fc] = { min: mn, max: mx, count: cnt }; }
      else { const h = new Uint32Array(c.dict.length); if (own) { for (let i = 0; i < n; i++) if (miss[i] === 0 || (miss[i] === 1 && which[i] === own)) h[v[i]]++; } else for (let i = 0; i < n; i++) if (miss[i] === 0) h[v[i]]++; const l = []; for (let k = 0; k < h.length; k++) if (h[k]) l.push([c.dict[k], h[k]]); l.sort((a, b) => b[1] - a[1]); out[fc] = l.slice(0, 20); } }
    return { total, rows: hits.map(i => ({ id: this.id[i], number: this.number[i], name: this.name[i], rev: this.revl[i], status: this.cols.get('status').dict[this.cols.get('status').v[i]] })), facets: out };
  }
}
module.exports = { ColIndex };
