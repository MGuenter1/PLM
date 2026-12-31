// Vergleich des Speichers mit der Datenbank: Teil für Teil gegen frisch gelesene Zeilen und in Summe gegen eine eigene, unabhängige Abfrage
import type { Db } from '../runtime.ts';
import { NONE, Store, type Loaded } from './store.ts';

/** Hängen von anderen Teilen ab, `totalsAgree` prüft sie mit */
const DERIVED = new Set(['$used', '$missing', '~old_numbers']);

function describe(s: Store, id: number): string {
  const part = s.partSlots.get(id);
  if (part < 0 || !s.alive[part]) return '';
  const name = (r: number) => r === NONE ? 0 : s.revisionId[r]!, out: unknown[] = [name(s.latest[part]!), name(s.released[part]!), s.merged[part], s.baseUnit[part]];
  for (let r = s.firstRevision[part]!; r !== NONE; r = s.nextRevision[r]!) {
    out.push(s.revisionId[r], s.updated[r], s.releasedDay[r], s.validDay[r], s.withdrawnDay[r]);
    for (const [key, c] of s.columns) if (c.codes[r] && !DERIVED.has(key)) out.push(key, c.get(r));
    for (let l = s.lineStart[r]!, end = l + s.lineCount[r]!; l < end; l++) out.push(s.lineId[l], s.lineFind[l], s.partId[s.lineChild[l]!], s.lineFrozen[l], s.lineQuantity[l], s.units[s.lineUnit[l]!]);
  }
  return JSON.stringify(out);
}
/** Teile, die im Speicher anders aussehen als in der Datenbank */
export function compare(s: Store, ids: readonly number[], loaded: Loaded): number[] {
  const fresh = new Store(s.config);
  fresh.apply(ids, loaded);
  return ids.filter(id => describe(s, id) !== describe(fresh, id));
}

const near = (a: number, b: number) => Math.abs(a - b) <= 1e-7 * Math.max(1, Math.abs(a), Math.abs(b));
export async function totalsAgree(db: Db, s: Store): Promise<boolean> {
  // Eine einzige Anweisung, damit alle Zahlen denselben Stand meinen
  const [sql] = await db.query<{ attrs: Record<string, [count: number, sum: number]> | null; groups: Record<string, number> | null; lines: number; quantity: number; used: number; open: number }>(`
    with now as (select p.id, p.class_key, r.id as revision, r.state, p.attrs || r.attrs as attrs from part p join part_revision r on r.id = p.latest_revision_id where p.merged_into is null),
    line as (select l.child_part_id as child, l.quantity from ebom_line l join part p on p.latest_revision_id = l.revision_id)
    select (select json_object_agg(key, json_build_array(n, total)) from (select e.key, count(*) as n, coalesce(sum(case when jsonb_typeof(e.value) = 'number' then e.value::float8 end), 0) as total from now cross join lateral jsonb_each(now.attrs) e join attribute_def d on d.key = e.key
        where case when d.data_type in ('number', 'integer') then jsonb_typeof(e.value) = 'number' when d.data_type = 'boolean' then jsonb_typeof(e.value) = 'boolean' when d.data_type = 'range' then jsonb_typeof(e.value) = 'object' when d.data_type = 'multilist' then jsonb_typeof(e.value) in ('array', 'string')
          when d.data_type = 'date' then jsonb_typeof(e.value) = 'string' and e.value #>> '{}' ~ '^\\d{4}-\\d\\d-\\d\\d$' when d.data_type in ('text', 'longtext', 'list') then jsonb_typeof(e.value) = 'string' else true end group by e.key) a) as attrs,
      (select json_object_agg(class_key || ' ' || state, n) from (select class_key, state, count(*) as n from now group by 1, 2) g) as groups,
      (select count(*) from line) as lines, (select coalesce(sum(quantity), 0)::float8 from line) as quantity, (select count(*) from now where id in (select child from line)) as used,
      (select count(distinct (l.revision_id, l.child_part_id)) from ebom_line l join now on now.revision = l.revision_id join part c on c.id = l.child_part_id where now.state in ('in_work', 'in_review') and c.released_revision_id is null) as open`);
  const rows = s.view('latest'), groups = new Map<string, number>();
  for (const r of rows) { const key = `${s.value(r, '$class')} ${s.value(r, '$state')}`; groups.set(key, (groups.get(key) ?? 0) + 1); }
  if (groups.size !== Object.keys(sql!.groups ?? {}).length || [...groups].some(([key, n]) => sql!.groups![key] !== n)) return false;
  for (const [key, c] of s.columns) {
    if (key[0] === '$' || key[0] === '~') continue;
    let n = 0, sum = 0;
    for (const r of rows) { const v = c.get(r); if (v === undefined) continue; n++; if (typeof v === 'number') sum += v; }
    const [count, total] = sql!.attrs?.[key] ?? [0, 0];
    if (n !== count || !near(sum, total)) return false;
  }
  let lines = 0, quantity = 0, used = 0, open = 0;
  for (let p = 0; p < s.parts; p++) {
    const r = s.latest[p]!;
    if (r === NONE) continue;
    if (!s.merged[p] && s.value(r, '$used')) used++;
    const children = new Set<number>(), counts = !s.merged[p] && ['in_work', 'in_review'].includes(String(s.value(r, '$state')));
    for (let l = s.lineStart[r]!, end = l + s.lineCount[r]!; l < end; l++) { lines++; quantity += s.lineQuantity[l]! || 0; if (counts && s.released[s.lineChild[l]!] === NONE) children.add(s.lineChild[l]!); }
    open += children.size;
  }
  return lines === sql!.lines && near(quantity, sql!.quantity) && used === sql!.used && open === sql!.open;
}
