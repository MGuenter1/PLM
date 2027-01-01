import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import type { Client } from '@plm/contracts';
import { createRefresher, mentioned, withSaved, type Refresher } from '../src/client/refresh.ts';

const row = (id: number, revisionId = id + 1000) => ({ id, number: String(id), revisionId });
let queries: QueryClient, refresher: Refresher, hidden: boolean;
/** Eine offene Seite mit einer Abfrage, zählt jedes Laden */
function open(name: string, input: object, data: unknown, ms = 10) { const seen = { loads: 0, close: () => {} }; seen.close = new QueryObserver(queries, { queryKey: ['part', name, input], queryFn: async () => { seen.loads++; await new Promise(done => { setTimeout(done, ms); }); return structuredClone(data); } }).subscribe(() => {}); return seen; }
const event = (...partIds: number[]) => refresher.onEvent({ type: 'parts', partIds, indexVersion: 1 });

beforeEach(() => { vi.useFakeTimers(); hidden = false; queries = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: false } } }); refresher = createRefresher(queries, { hidden: () => hidden, random: () => .5 }); });
afterEach(() => { refresher.stop(); queries.clear(); vi.useRealTimers(); });

describe('Auffrischen offener Seiten', () => {
  it('erkennt Bauteile in Listen, Bäumen, Datenblättern und Szenen', () => {
    expect([...mentioned({ rows: [row(1), row(2)] }).parts]).toEqual([1, 2]);
    expect(mentioned({ parts: { id: [5, 6], revisionId: [50, 60], number: ['a', 'b'] }, nodes: { part: [0, 1] } }).revisions).toEqual(new Map([[50, 5], [60, 6]]));
    expect(mentioned({ part: { id: 7, number: 'x' }, revision: { id: 70 } }).revisions.get(70)).toBe(7);
    expect([...mentioned({ nodes: { partId: [8, null, 9] } }).parts]).toEqual([8, 9]);
  });
  it('lädt nach spätestens 2 s neu, was das geänderte Teil zeigt, und anderes erst viel später', async () => {
    const mine = open('partsQuery', { body: 1 }, { rows: [row(1)] }), other = open('partsQuery', { body: 2 }, { rows: [row(2)] });
    await vi.advanceTimersByTimeAsync(5000);
    event(1);
    await vi.advanceTimersByTimeAsync(2000);
    expect([mine.loads, other.loads]).toEqual([2, 1]);
    await vi.advanceTimersByTimeAsync(40_000);
    expect([mine.loads, other.loads]).toEqual([2, 2]);
  });
  it('viele fremde Änderungen ergeben trotzdem nur wenige Abfragen', async () => {
    const list = open('partsQuery', {}, { rows: [row(1)] });
    for (let i = 0; i < 600; i++) { event(1000 + i); await vi.advanceTimersByTimeAsync(100); }   // eine Minute lang zehn je Sekunde
    expect(list.loads).toBeGreaterThan(1); expect(list.loads).toBeLessThan(6);
  });
  it('fragt bei teuren Abfragen seltener', async () => {
    const small = open('partGet', { id: 1 }, { part: row(1) }), big = open('ebomTree', { id: 1001 }, { parts: { id: [1], revisionId: [1001], number: ['1'] } }, 1000);
    await vi.advanceTimersByTimeAsync(2000);
    for (let i = 0; i < 200; i++) { event(1); await vi.advanceTimersByTimeAsync(100); }
    expect(small.loads).toBeGreaterThan(8); expect(big.loads).toBeLessThan(4);
  });
  it('findet über das Datenblatt, zu welchem Teil eine Stückliste gehört', async () => {
    open('partGet', { id: 3 }, { part: row(3), revision: { id: 30 } });
    const lines = open('ebomLines', { id: 30 }, { lines: [{ part: row(4) }] });
    await vi.advanceTimersByTimeAsync(3000);
    event(99); await vi.advanceTimersByTimeAsync(2000); expect(lines.loads).toBe(1);
    event(3); await vi.advanceTimersByTimeAsync(2000); expect(lines.loads).toBe(2);
    event(4); await vi.advanceTimersByTimeAsync(2000); expect(lines.loads).toBe(3);
  });
  it('wartet im Hintergrund und lädt erst beim Ansehen', async () => {
    const page = open('partGet', { id: 1 }, { part: row(1) });
    await vi.advanceTimersByTimeAsync(3000);
    hidden = true; event(1);
    await vi.advanceTimersByTimeAsync(60_000); expect(page.loads).toBe(1);
    hidden = false; event(1);
    await vi.advanceTimersByTimeAsync(1000); expect(page.loads).toBe(2);
  });
  it('zeigt die eigene Änderung sofort, auch in Listen ohne das Teil', async () => {
    const client = withSaved({ call: async () => ({}) } as unknown as Client, refresher.saved), list = open('partsQuery', {}, { rows: [] });
    await vi.advanceTimersByTimeAsync(1000);
    await client.call('partsQuery', { body: {} } as never); await client.call('ebomEdit', { id: 1, body: { dryRun: true } } as never);
    await vi.advanceTimersByTimeAsync(200); expect(list.loads).toBe(1);
    await client.call('partCreate', { body: {} } as never);
    await vi.advanceTimersByTimeAsync(200); expect(list.loads).toBe(2);
  });
  it('lädt nach einer Unterbrechung alles neu, über 3 s verteilt', async () => {
    const list = open('partsQuery', {}, { rows: [row(1)] });
    await vi.advanceTimersByTimeAsync(1000);
    refresher.onEvent({ type: 'resync' });
    await vi.advanceTimersByTimeAsync(1000); expect(list.loads).toBe(1);
    await vi.advanceTimersByTimeAsync(1000); expect(list.loads).toBe(2);
  });
});
