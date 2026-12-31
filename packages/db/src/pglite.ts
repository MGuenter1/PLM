import type { PGlite, Transaction } from '@electric-sql/pglite';
import type { Db } from '@plm/core/runtime';
import { parsers, type DbHandle } from './handle.ts';

/**
 * Umsetzung für Vorschau und Tests: PostgreSQL als WebAssembly in einem einzigen Prozess.
 * PGlite hat genau eine Verbindung. Wer innerhalb einer Transaktion die äußere Datenbank anspricht, wartet ewig:
 * in einem Handler deshalb immer `ctx.db` und das übergebene `db` verwenden.
 */
export async function wrapPglite(lite: PGlite): Promise<DbHandle> {
  await lite.waitReady;
  await lite.exec('set search_path = plm, public');
  const options = { parsers };
  const scope = (tx: Transaction, depth: number): Db => ({
    async query<T>(sql: string, params: unknown[] = []) { return (await tx.query<T>(sql, params, options)).rows; },
    async tx(run) {
      const point = `s${depth}`;
      await tx.exec(`savepoint ${point}`);
      try { const out = await run(scope(tx, depth + 1)); await tx.exec(`release savepoint ${point}`); return out; }
      catch (error) { await tx.exec(`rollback to savepoint ${point}`); throw error; }
    },
    listen: () => { throw new Error('listen ist in einer Transaktion nicht möglich'); },
  });
  return {
    kind: 'pglite',
    async query<T>(sql: string, params: unknown[] = []) { return (await lite.query<T>(sql, params, options)).rows; },
    tx: run => lite.transaction(tx => run(scope(tx, 1))),
    async listen(channel, onMessage) { const off = await lite.listen(channel, onMessage); return async () => { await off(); }; },
    async exec(sql) { return ((await lite.exec(sql, options)).at(-1)?.rows ?? []) as Record<string, unknown>[]; },
    close: () => lite.close(),
  };
}
