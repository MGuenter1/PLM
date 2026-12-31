import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDispatch, recordAll, StaleConfig, toProblem } from '@plm/core';
import { startSystem, type TestSystem } from '@plm/testdata/testing';

let s: TestSystem;
beforeAll(async () => { s = await startSystem(); });
afterAll(() => s?.stop());
const code = async (run: Promise<unknown>) => { try { await run; } catch (e) { return toProblem(e, 'x').code; } return 'erlaubt'; };

describe('Protokoll', () => {
  it('schreibt viele Einträge auf einmal, der Reihe nach und vollständig', async () => {
    const requestId = randomUUID(), actorId = s.user['dev:alle'], partId = s.part['100411']!;
    await recordAll(s.db, Array.from({ length: 5001 }, (_, i) => ({ actorId, requestId, objectType: 'probe', objectId: i, action: 'viele', after: { i }, ...(i === 0 && { partId, before: { i: null }, note: 'erste' }) })));
    const rows = await s.db.query<{ object_id: string }>('select object_id, part_id, before, after, note, actor_id from event where request_id = $1::uuid order by id', [requestId]);
    expect(rows).toHaveLength(5001);
    expect(rows[0]).toEqual({ object_id: '0', part_id: partId, before: { i: null }, after: { i: 0 }, note: 'erste', actor_id: actorId });
    expect(rows[5000]).toMatchObject({ object_id: '5000', part_id: null, before: null, note: null });
    await recordAll(s.db, []);
  });
});

describe('Schutz gesperrter Stände', () => {
  const change = (patch: object, convert = '') => code(s.db.tx(async db => {
    await db.query("select set_config('plm.convert', $1, true)", [convert]);
    await db.query('update part_revision set attrs = attrs || $2::jsonb where id = $1', [s.revision['100411B'], JSON.stringify(patch)]);
  }));
  it('lässt nur berechnete und gerade umgewandelte Werte durch', async () => {
    expect(await change({ modul: 9 })).toBe('locked');
    expect(await change({ teilkreis: 1 })).toBe('erlaubt');
    expect(await change({ modul: '2,25' }, 'modul')).toBe('erlaubt');
    expect(await change({ modul: 3, breite: 1 }, 'modul')).toBe('locked');
    expect(await change({ modul: 4 })).toBe('locked');   // die Ausnahme endet mit der Transaktion
  });
  it('schützt Positionen einer gesperrten Stückliste ebenso', async () => {
    const [line] = await s.db.query<{ id: number }>("select l.id from ebom_line l join part_revision r on r.id = l.revision_id where r.state = 'released' limit 1");
    const edit = (set: string, convert: string) => code(s.db.tx(async db => { await db.query("select set_config('plm.convert', $1, true)", [convert]); await db.query(`update ebom_line set ${set} where id = $1`, [line!.id]); }));
    expect(await edit(`attrs = '{"hinweis":"x"}'`, '')).toBe('locked');
    expect(await edit(`attrs = '{"hinweis":"x"}'`, 'hinweis')).toBe('erlaubt');
    expect(await edit(`attrs = '{"hinweis":"y"}', quantity = 99`, 'hinweis')).toBe('locked');
    expect(await edit('quantity = 99', 'hinweis')).toBe('locked');
  });
});

describe('Veraltete Konfiguration', () => {
  const publish = () => s.db.query("insert into config_release (state, snapshot, published_at) values ('published', '{}', now())");
  it('speichert nie nach alten Regeln, sondern liest neu und wiederholt', async () => {
    const who = { userId: s.user['dev:alle'] }, base = s.app.context(who.userId);
    await publish();
    // sofort danach, ohne auf die Meldung der Datenbank zu warten
    await s.app.call('mePatch', { body: { settings: { a: 1 } } }, who);
    expect(s.app.context(who.userId).config.release).toBe(base.config.release + 1);
    let runs = 0;
    const dispatch = createDispatch({ handlers: { mePatch: async ctx => { runs++; return ctx.config.me; } } });
    await expect(dispatch('mePatch', { body: {} }, base)).rejects.toBeInstanceOf(StaleConfig);
    expect(runs).toBe(0);
    expect(s.errors).toEqual([]);
  });
});
