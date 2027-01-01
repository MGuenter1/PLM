// Zustand des Systems für die Verwaltung
import type { Output } from '@plm/contracts';
import { demand } from '../access/actor.ts';
import type { CallRecord } from '../dispatch.ts';
import { toProblemError } from '../problem.ts';
import type { Handlers } from '../runtime.ts';
import { findTrouble, readBackup } from './trouble.ts';

type Calls = Output<'systemStatus'>['calls'];
const KEPT = 500;
/** Zählt Aufrufe je Route. Als Fehler gilt nur, was am System liegt, nicht eine abgelehnte Eingabe. */
export function callStats() {
  const all = new Map<string, { count: number; errors: number; times: number[] }>();
  const p95 = (times: number[]) => times.length ? Math.round([...times].sort((a, b) => a - b)[Math.ceil(times.length * .95) - 1]! * 10) / 10 : 0;
  return {
    add({ route, ms, error }: CallRecord): void {
      const s = all.get(route) ?? all.set(route, { count: 0, errors: 0, times: [] }).get(route)!;
      s.times[s.count++ % KEPT] = ms;
      if (error && ['internal', 'unavailable'].includes(toProblemError(error).code)) s.errors++;
    },
    list: (): Calls => [...all].map(([route, { count, errors, times }]) => ({ route, count, errors, p95Ms: p95(times) })).sort((a, b) => b.count - a.count),
    sum: () => { const list = [...all.values()]; return { calls: list.reduce((n, s) => n + s.count, 0), errors: list.reduce((n, s) => n + s.errors, 0), p95Ms: p95(list.flatMap(s => s.times)) }; },
  };
}

export const handlers: Handlers = {
  async systemStatus(ctx) {
    demand(ctx.actor, 'system.operate', null);
    const [jobs] = await ctx.db.query<{ waiting: number; running: number; failed: number }>("select count(*) filter (where state = 'waiting')::int as waiting, count(*) filter (where state = 'running')::int as running, count(*) filter (where state = 'failed')::int as failed from job");
    const [blobs] = await ctx.db.query<{ bytes: number }>('select coalesce(sum(size), 0)::bigint as bytes from blob');
    const { state, test } = await readBackup(ctx.db), warnings = await findTrouble(ctx, ctx.now, ctx.process.backupSince);
    const processes = await ctx.db.query<Output<'systemStatus'>['processes'][number]>('select kind, name, version, started_at as "startedAt", seen_at as "seenAt", calls, errors, p95_ms as "p95Ms", memory_bytes as "memoryBytes" from server_process order by kind desc, name, started_at');
    const backup = (state || test) && {
      ...(state?.secured_at && { securedAt: state.secured_at }), ...(state?.base_at && { baseAt: state.base_at }), ...(state?.restorable_from && { restorableFrom: state.restorable_from }), ...(state && state.free_bytes !== null && { freeBytes: state.free_bytes }),
      ...(test && { test: { at: test.finished_at, ok: test.ok, seconds: Math.round((Date.parse(test.finished_at) - Date.parse(test.started_at)) / 1000), ...(test.loss_seconds !== null && { lossSeconds: test.loss_seconds }), ...(test.note && { note: test.note }) } }),
    };
    return { version: ctx.process.version, warnings, processes, ...(backup && { backup }), startedAt: ctx.process.startedAt, indexes: [ctx.parts.status(), ctx.structure.status()], jobs: jobs!, storage: { usedBytes: blobs!.bytes, freeBytes: await ctx.files.free?.().catch(() => null) ?? null }, calls: ctx.process.calls() };
  },
};
