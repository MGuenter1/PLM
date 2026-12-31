import type { Db } from '@plm/core/runtime';

/** Vollständiger Zugang zu einer Datenbank. Fachlogik sieht davon nur `Db`, Migration und Start brauchen den Rest. */
export interface DbHandle extends Db {
  readonly kind: 'postgres' | 'pglite';
  /** Mehrere Anweisungen ohne Parameter, liefert die Zeilen der letzten Anweisung. */
  exec(sql: string): Promise<Record<string, unknown>[]>;
  close(): Promise<void>;
}

/** Diese Nachricht ersetzt alles, was während einer Unterbrechung verloren ging: Empfänger müssen neu einlesen. */
export const RESYNC = 'resync';

export const iso = (value: string): string => {
  // PostgreSQL liefert „2026-12-31 08:00:00.123+00“, der Vertrag verlangt ISO 8601 in UTC
  const date = new Date(value.replace(' ', 'T').replace(/([+-]\d\d)$/, '$1:00'));
  return Number.isNaN(date.getTime()) ? value : date.toISOString();
};

/** Typen, die beide Umsetzungen gleich liefern: Zahlen als Zahl, Tage als „JJJJ-MM-TT“, Zeitpunkte als ISO 8601. */
export const OID = { int8: 20, numeric: 1700, date: 1082, timestamp: 1114, timestamptz: 1184 } as const;
export const parsers: Record<number, (value: string) => unknown> = {
  [OID.int8]: Number, [OID.numeric]: Number, [OID.date]: v => v, [OID.timestamp]: v => iso(v + '+00'), [OID.timestamptz]: iso,
};
