import type { Db } from '@plm/core/runtime';

export type Row = Record<string, unknown>;
/** Reihenfolge beachtet die Verweise zwischen den Tabellen */
const TABLES = ['app_user', 'area', 'role_assignment', 'part', 'change_order', 'part_revision', 'change_item', 'ebom_line', 'ebom_substitute', 'baseline', 'baseline_item', 'blob', 'file', 'geometry', 'design', 'design_revision', 'design_position', 'part_design', 'revision_design', 'alignment', 'alignment_exception', 'comment', 'notification', 'event'] as const;
export type Table = (typeof TABLES)[number];
const WITH_ID = new Set<Table>(['app_user', 'area', 'role_assignment', 'part', 'change_order', 'part_revision', 'ebom_line', 'baseline', 'file', 'geometry', 'design', 'design_revision', 'design_position', 'alignment_exception', 'comment', 'notification']);

/**
 * Schreibt fertige Zeilen schnell und mit festen Nummern. Nur für Beispiel- und Testdaten:
 * Die Schutzregeln der Datenbank ruhen dabei, damit auch freigegebene Stände mit Vorgeschichte entstehen können.
 */
export function createLoader(db: Db) {
  const rows = new Map<Table, Row[]>(), next = new Map<Table, number>();
  const add = (table: Table, row: Row) => { (rows.get(table) ?? rows.set(table, []).get(table)!).push(row); };
  return {
    /** Beginnt hinter den vorhandenen Nummern */
    async prepare() { for (const t of WITH_ID) next.set(t, ((await db.query<{ m: number | null }>(`select max(id) as m from ${t}`))[0]?.m ?? 0) + 1); },
    insert(table: Table, row: Row): number { if (!WITH_ID.has(table)) { add(table, row); return 0; } const id = next.get(table)!; next.set(table, id + 1); add(table, { id, ...row }); return id; },
    rows: (table: Table): readonly Row[] => rows.get(table) ?? [],
    async flush(chunk = 5000) {
      await db.query('set constraints all deferred');   // der vorige Lauf hat sie auf sofort gestellt
      for (const table of TABLES) {
        const list = rows.get(table);
        if (!list?.length) continue;
        const columns = Object.keys(list[0]!).join(', ');
        await db.query(`alter table ${table} disable trigger user`);
        for (let i = 0; i < list.length; i += chunk) await db.query(`insert into ${table} (${columns}) ${WITH_ID.has(table) ? 'overriding system value ' : ''}select ${columns} from jsonb_populate_recordset(null::plm.${table}, $1::jsonb)`, [JSON.stringify(list.slice(i, i + chunk))]);
        if (WITH_ID.has(table)) await db.query(`select setval(pg_get_serial_sequence('plm.${table}', 'id'), (select max(id) from ${table}))`);
      }
      // Erst wieder scharf schalten, wenn alle verzögerten Prüfungen gelaufen sind
      await db.query('set constraints all immediate');
      for (const table of TABLES) if (rows.get(table)?.length) await db.query(`alter table ${table} enable trigger user`);
      rows.clear();
    },
  };
}
export type Loader = ReturnType<typeof createLoader>;
