import type { DbHandle } from './handle.ts';

export interface Migration { id: string; sql: string }

/** Prüfsumme gegen nachträglich geänderte Migrationen (FNV-1a, 64 Bit). Kein Sicherheitsmerkmal, nur ein Schutz vor Versehen. */
export function fingerprint(text: string): string {
  let h = 0xcbf29ce484222325n;
  for (const byte of new TextEncoder().encode(text.replace(/\r\n/g, '\n'))) h = BigInt.asUintN(64, (h ^ BigInt(byte)) * 0x100000001b3n);
  return h.toString(16).padStart(16, '0');
}

/**
 * Spielt fehlende Migrationen der Reihe nach ein, jede in einer eigenen Transaktion. Nur vorwärts.
 * Nummernkreise: 0001 Grundschema, danach je Arbeitspaket ein Zehnerblock (AP1 0010–0019, AP3 0030–0039 …).
 * Weil Pakete gleichzeitig entstehen, darf eine kleinere Nummer auch nach einer größeren dazukommen.
 */
export async function migrate(db: DbHandle, migrations: Migration[]): Promise<string[]> {
  const sorted = [...migrations].sort((a, b) => a.id < b.id ? -1 : 1);
  await db.tx(async tx => {
    await tx.query('select pg_advisory_xact_lock(7461)');   // auch „if not exists“ scheitert, wenn zwei es zugleich versuchen
    await tx.query('create schema if not exists plm_meta');
    await tx.query('create table if not exists plm_meta.migration (id text primary key, fingerprint text not null, applied_at timestamptz not null default now())');
  });
  const done: string[] = [];
  for (const m of sorted) {
    const print = fingerprint(m.sql);
    await db.tx(async tx => {
      await tx.query('select pg_advisory_xact_lock(7461)');   // zwei Serverprozesse starten gleichzeitig: nur einer arbeitet
      const [known] = await tx.query<{ fingerprint: string }>('select fingerprint from plm_meta.migration where id = $1', [m.id]);
      if (known) {
        if (known.fingerprint !== print) throw new Error(`Migration ${m.id} wurde nach dem Einspielen geändert. Bitte eine neue Migration anlegen.`);
        return;
      }
      for (const statement of splitSql(m.sql)) await tx.query(statement);
      await tx.query('set local search_path = plm, public');
      await tx.query('insert into plm_meta.migration (id, fingerprint) values ($1, $2)', [m.id, print]);
      done.push(m.id);
    });
  }
  return done;
}

/** Zerlegt eine SQL-Datei in Anweisungen. Beachtet Zeichenketten, $$-Blöcke und Kommentare. */
export function splitSql(sql: string): string[] {
  const out: string[] = [];
  let start = 0, i = 0;
  const push = (end: number) => { const text = sql.slice(start, end).trim(); if (text.replace(/--[^\n]*(\n|$)|\/\*[\s\S]*?\*\//g, '').trim()) out.push(text); };
  while (i < sql.length) {
    const c = sql[i]!;
    if (c === '-' && sql[i + 1] === '-') { const n = sql.indexOf('\n', i); i = n < 0 ? sql.length : n + 1; }
    else if (c === '/' && sql[i + 1] === '*') { const n = sql.indexOf('*/', i + 2); i = n < 0 ? sql.length : n + 2; }
    else if (c === "'" || c === '"') { i++; while (i < sql.length) { if (sql[i] === c) { if (sql[i + 1] === c) i += 2; else break; } else i++; } i++; }
    else if (c === '$') { const tag = /^\$[a-zA-Z_]*\$/.exec(sql.slice(i, i + 64))?.[0]; if (tag) { const n = sql.indexOf(tag, i + tag.length); i = n < 0 ? sql.length : n + tag.length; } else i++; }
    else if (c === ';') { push(i); start = ++i; }
    else i++;
  }
  push(sql.length);
  return out;
}
