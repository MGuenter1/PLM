import pg from 'pg';
import type { Db } from '@plm/core/runtime';
import { parsers, RESYNC, type DbHandle } from './handle.ts';

type Parse = (value: string) => unknown;
const arrays: Record<number, Parse> = {
  1016: v => ((pg.types.getTypeParser(1007 as never) as Parse)(v) as (number | string)[]).map(Number),   // int8[]
  2951: pg.types.getTypeParser(1009 as never) as Parse,                   // uuid[]
};
const types = { getTypeParser: (oid: number, format?: string) => (format !== 'binary' && (parsers[oid] ?? arrays[oid])) || pg.types.getTypeParser(oid, format as 'text') };

export interface PgOptions { url: string; max?: number; onError?: (error: unknown) => void }

/** Umsetzung für den Server: PostgreSQL über einen Verbindungspool. */
export function openPg({ url, max = 10, onError = () => {} }: PgOptions): DbHandle {
  const config = { connectionString: url, types: types as unknown as pg.CustomTypesConfig, options: '-c search_path=plm,public' };
  const pool = new pg.Pool({ ...config, max });
  pool.on('error', onError);

  const scope = (client: pg.ClientBase, depth: number): Db => ({
    async query<T>(sql: string, params: unknown[] = []) { return (await client.query(sql, params)).rows as T[]; },
    async tx(run) {
      const point = `s${depth}`;
      await client.query(`savepoint ${point}`);
      try { const out = await run(scope(client, depth + 1)); await client.query(`release savepoint ${point}`); return out; }
      catch (error) { await client.query(`rollback to savepoint ${point}`); throw error; }
    },
    listen: () => { throw new Error('listen ist in einer Transaktion nicht möglich'); },
  });

  // Eine einzige Verbindung hört alle Kanäle ab. Bricht sie weg, wird sie neu aufgebaut und jeder Empfänger liest neu ein.
  const channels = new Map<string, Set<(payload: string) => void>>();
  let listener: Promise<pg.Client> | null = null, closed = false;
  const connect = async (): Promise<pg.Client> => {
    const client = new pg.Client(config);
    client.on('error', onError);
    client.on('notification', m => channels.get(m.channel)?.forEach(fn => fn(m.payload ?? '')));
    client.once('end', () => { if (closed) return; listener = retry(250); listener.catch(onError); });
    await client.connect();
    for (const channel of channels.keys()) await client.query(`listen ${pg.escapeIdentifier(channel)}`);
    return client;
  };
  const retry = async (wait: number): Promise<pg.Client> => {
    for (;;) {
      await new Promise(done => setTimeout(done, wait));
      if (closed) throw new Error('Datenbank ist geschlossen');
      try { const client = await connect(); for (const set of channels.values()) set.forEach(fn => fn(RESYNC)); return client; }
      catch (error) { onError(error); wait = Math.min(wait * 2, 10_000); }
    }
  };

  return {
    kind: 'postgres',
    async query<T>(sql: string, params: unknown[] = []) { return (await pool.query(sql, params)).rows as T[]; },
    async tx(run) {
      const client = await pool.connect();
      let broken: Error | undefined;
      try {
        await client.query('begin');
        const out = await run(scope(client, 1));
        await client.query('commit');
        return out;
      } catch (error) { await client.query('rollback').catch(e => { broken = e as Error; }); throw error; }
      finally { client.release(broken); }
    },
    async listen(channel, onMessage) {
      const known = channels.get(channel), set = known ?? new Set<(payload: string) => void>();
      set.add(onMessage);
      if (!known) channels.set(channel, set);
      listener ??= connect();
      if (!known) await (await listener).query(`listen ${pg.escapeIdentifier(channel)}`);
      return async () => {
        set.delete(onMessage);
        if (set.size || closed) return;
        channels.delete(channel);
        await (await listener)?.query(`unlisten ${pg.escapeIdentifier(channel)}`);
      };
    },
    async exec(sql) { const out = await pool.query(sql) as unknown as pg.QueryResult | pg.QueryResult[]; return (Array.isArray(out) ? out.at(-1)?.rows : out.rows) ?? []; },
    async close() { closed = true; const client = listener; listener = null; await client?.then(c => c.end(), () => {}); await pool.end(); },
  };
}
