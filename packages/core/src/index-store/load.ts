import type { Db } from '../runtime.ts';
import type { Heads, Lines, Loaded } from './store.ts';

const day = (column: string) => `(${column} at time zone 'UTC')::date - date '1970-01-01'`, OPEN = "('draft', 'in_review', 'approved')";
/** Ein einziges JSON-Dokument mit einem Feld je Spalte: ein Vielfaches schneller als eine Zeile nach der anderen */
const columns = (sql: string, names: string[]) => `select json_build_object(${names.map(n => `'${n}', coalesce(json_agg(x.${n}), '[]')`).join(', ')}) as doc from (${sql}) x`;

const HEADS = columns(`
  select p.id as part, p.number, p.class_key as cls, p.area_id as area, p.usage_state as usage, p.base_unit as unit, p.latest_revision_id as latest, p.released_revision_id as released, p.merged_into as merged,
    r.id, r.code, r.state, r.name, nullif(r.names, '{}') as names, p.attrs || r.attrs as attrs, r.created_by as author, floor(extract(epoch from r.updated_at) * 1000)::float8 as updated,
    ${day('r.released_at')} as day, r.valid_from - date '1970-01-01' as valid, ${day('r.withdrawn_at')} as withdrawn,
    exists (select 1 from change_item i join change_order c on c.id = i.change_id where i.part_id = p.id and c.state in ${OPEN}) or exists (select 1 from change_order c where c.id = r.change_id and c.state in ${OPEN}) as change,
    m.thumbnail, m.revision_id is not null as geometry
  from part p join part_revision r on r.part_id = p.id left join (
    select d.revision_id, (array_agg(coalesce(dr.thumbnail_sha256, g.thumbnail_sha256) order by array_position(array['primary', 'alternative', 'simplified'], coalesce(pd.role, 'primary')), dr.design_id) filter (where coalesce(dr.thumbnail_sha256, g.thumbnail_sha256) is not null))[1] as thumbnail
    from part_revision o join revision_design d on d.revision_id = o.id join design_revision dr on dr.id = d.design_revision_id left join part_design pd on pd.design_id = dr.design_id and pd.part_id = o.part_id left join geometry g on g.id = dr.geometry_id
    where o.part_id = any($1::bigint[]) and (dr.geometry_id is not null or dr.file_id is not null) group by d.revision_id
  ) m on m.revision_id = r.id
  where p.id = any($1::bigint[]) order by p.id, r.seq`,
['part', 'number', 'cls', 'area', 'usage', 'unit', 'latest', 'released', 'merged', 'id', 'code', 'state', 'name', 'names', 'attrs', 'author', 'updated', 'day', 'valid', 'withdrawn', 'change', 'thumbnail', 'geometry'] satisfies (keyof Heads)[]);

const LINES = columns(`
  select l.revision_id as rev, l.id, l.find_no as find, l.child_part_id as child, coalesce(l.child_revision_id, 0) as frozen, l.quantity as qty, l.unit
  from ebom_line l join part_revision r on r.id = l.revision_id where r.part_id = any($1::bigint[]) order by l.revision_id, l.find_no, l.id`,
['rev', 'id', 'find', 'child', 'frozen', 'qty', 'unit'] satisfies (keyof Lines)[]);

/** Liest Teile mit allen Revisionen und EBOM-Zeilen */
export async function loadParts(db: Db, ids: readonly number[]): Promise<Loaded> {
  const [heads, lines] = await Promise.all([db.query<{ doc: Heads }>(HEADS, [ids]), db.query<{ doc: Lines }>(LINES, [ids])]);
  return { heads: heads[0]!.doc, lines: lines[0]!.doc };
}

export const chunks = (ids: readonly number[], size: number): number[][] => Array.from({ length: Math.ceil(ids.length / size) }, (_, i) => ids.slice(i * size, (i + 1) * size));
/** Liest viele Teile stückweise, wenige Stücke gleichzeitig. `take` bekommt sie in der ursprünglichen Reihenfolge, dazwischen kommen andere Aufrufe an die Reihe. */
export async function loadMany(db: Db, ids: readonly number[], take: (ids: number[], loaded: Loaded) => void, { size = 2000, ahead = 3 } = {}): Promise<void> {
  const parts = chunks(ids, size), running: Promise<Loaded>[] = [];
  for (let i = 0, next = 0; i < parts.length; i++) {
    while (next < parts.length && next < i + ahead) { const run = loadParts(db, parts[next]!); run.catch(() => {}); running[next++] = run; }
    take(parts[i]!, await running[i]!);
    delete running[i];
    await new Promise<void>(done => { setTimeout(done, 0); });
  }
}
/** Alle Teile in der Reihenfolge ihrer Nummern, dann liegen sie im Speicher so, wie sie meistens gelesen werden */
export const allPartIds = async (db: Db): Promise<number[]> => (await db.query<{ ids: number[] | null }>('select json_agg(id order by length(number), number collate "C") as ids from part'))[0]?.ids ?? [];
export const countAll = async (db: Db): Promise<{ parts: number; revisions: number; lines: number }> => (await db.query<{ parts: number; revisions: number; lines: number }>('select (select count(*) from part) as parts, (select count(*) from part_revision) as revisions, (select count(*) from ebom_line) as lines'))[0]!;
