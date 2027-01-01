import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate, splitSql, type DbHandle } from '@plm/db';
import { installCatalog } from '@plm/db/catalog';
import { readMigrations } from '@plm/db/migrations';
import { openPg } from '@plm/db/pg';
import { openTemplate } from '@plm/db/testing';

const until = async (check: () => boolean) => { for (let i = 0; i < 200 && !check(); i++) await new Promise(done => setTimeout(done, 10)); };

// Beide Umsetzungen müssen sich gleich verhalten, sonst gilt ein Test auf PGlite nicht für den Server.
describe('Datenbankzugang', () => {
  let db: DbHandle;
  beforeAll(async () => { db = await openTemplate('schema'); await db.exec('create table plm.probe (id bigint generated always as identity primary key, n numeric(14,4), at timestamptz, day date, doc jsonb, tags text[], ids bigint[], uids uuid[])'); });
  afterAll(() => db?.close());

  it('liefert Zahlen, Tage, Zeitpunkte, JSON und Felder in derselben Form', async () => {
    const uid = '0b6f1c1e-1111-4222-8333-123456789abc';
    const [row] = await db.query(
      'insert into probe (n, at, day, doc, tags, ids, uids) values ($1, $2, $3, $4, $5, $6, $7) returning *, (select count(*) from unit) + 1 as anzahl',
      [2.4, '2026-12-31T08:00:00.123Z', '2026-12-31', JSON.stringify({ a: [1, 'x', null] }), ['ä', 'b "c"'], [1, 2], [uid]]);
    expect(row).toEqual({ id: 1, n: 2.4, at: '2026-12-31T08:00:00.123Z', day: '2026-12-31', doc: { a: [1, 'x', null] }, tags: ['ä', 'b "c"'], ids: [1, 2], uids: [uid], anzahl: 1 });
  });
  it('schreibt leere und einfache JSON-Werte richtig', async () => {
    for (const value of ['text', 7, true, [], {}]) expect((await db.query<{ doc: unknown }>('insert into probe (doc) values ($1) returning doc', [JSON.stringify(value)]))[0]!.doc).toEqual(value);
    expect((await db.query<{ doc: unknown }>('insert into probe (doc) values ($1) returning doc', [null]))[0]!.doc).toBeNull();
  });
  it('nimmt bei einem Fehler alles zurück und behält beim inneren Fehler das Äußere', async () => {
    const count = async () => (await db.query<{ n: number }>('select count(*) n from probe where n = 99'))[0]!.n;
    await expect(db.tx(async tx => { await tx.query('insert into probe (n) values (99)'); throw new Error('Abbruch'); })).rejects.toThrow('Abbruch');
    expect(await count()).toBe(0);
    await db.tx(async tx => {
      await tx.query('insert into probe (n) values (99)');
      await expect(tx.tx(async inner => { await inner.query('insert into probe (n) values (99)'); await inner.query('select 1/0'); })).rejects.toMatchObject({ code: '22012' });
      await tx.tx(async inner => { await inner.query('insert into probe (n) values (99)'); });
    });
    expect(await count()).toBe(2);
  });
  it('meldet Fehler mit dem Fehlercode von PostgreSQL', async () => {
    await expect(db.query("insert into value_list (key, label) values ('x', null)")).rejects.toMatchObject({ code: '23502' });
  });
  it('stellt Meldungen erst nach dem Abschluss zu und lässt sich abmelden', async () => {
    const got: string[] = [], off = await db.listen('plm_probe', text => got.push(text));
    await db.tx(async tx => { await tx.query("select pg_notify('plm_probe', 'eins')"); await new Promise(done => setTimeout(done, 30)); expect(got).toEqual([]); });
    await until(() => got.length > 0);
    expect(got).toEqual(['eins']);
    await off();
    await db.query("select pg_notify('plm_probe', 'zwei')");
    await new Promise(done => setTimeout(done, 50));
    expect(got).toEqual(['eins']);
  });
});

describe('Migrationen', () => {
  it('spielt nichts doppelt ein und bemerkt eine geänderte Migration', async () => {
    const db = await openTemplate('schema');
    try {
      expect(await migrate(db, readMigrations())).toEqual([]);
      const extra = { id: '9990_probe', sql: "create table plm.spaeter (a text default ';'); -- Kommentar; mit Strichpunkt\ninsert into plm.spaeter values ('x');" };
      expect(await migrate(db, [...readMigrations(), extra])).toEqual(['9990_probe']);
      expect(await db.query('select a from spaeter')).toEqual([{ a: 'x' }]);
      await expect(migrate(db, [{ ...extra, sql: extra.sql + ' ' + 'select 1;' }])).rejects.toThrow('geändert');
      await expect(migrate(db, [{ id: '9991_kaputt', sql: 'create table plm.halb (a int); select 1/0;' }])).rejects.toThrow();
      expect(await db.query("select to_regclass('plm.halb') t")).toEqual([{ t: null }]);
    } finally { await db.close(); }
  });
  it('richtet beim gleichzeitigen Start zweier Serverprozesse nur einmal ein', async () => {
    const db = await openTemplate('schema');
    const second = db.url ? openPg({ url: db.url, max: 2 }) : db;   // PGlite hat nur eine Verbindung
    try {
      await db.exec('drop schema plm cascade; drop schema plm_meta cascade');
      const start = async (handle: DbHandle) => { await migrate(handle, readMigrations()); return installCatalog(handle); };
      expect((await Promise.all([start(db), start(second)])).sort()).toEqual([false, true]);
      expect(await db.query("select count(*)::int n from plm.config_release where state = 'published'")).toEqual([{ n: 1 }]);
    } finally { if (second !== db) await second.close(); await db.close(); }
  });
  it('zerlegt SQL an den richtigen Stellen', () => {
    expect(splitSql("select ';'; -- a;b\n create function f() returns int language sql as $$ select 1; $$; /* ; */ select $x$;$x$ ;;")).toHaveLength(3);
  });
});
