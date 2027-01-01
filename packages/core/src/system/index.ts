// Zustand des Systems für die Verwaltung. Sicherung und Überwachung ergänzt AP15.
import type { Output } from '@plm/contracts';
import { demand } from '../access/actor.ts';
import type { CallRecord } from '../dispatch.ts';
import { toProblemError } from '../problem.ts';
import type { Handlers } from '../runtime.ts';

type Calls = Output<'systemStatus'>['calls'];
const KEPT = 500;
/** Zählt Aufrufe je Route. Als Fehler gilt nur, was am System liegt, nicht eine abgelehnte Eingabe. */
export function callStats() {
  const all = new Map<string, { count: number; errors: number; times: number[] }>();
  return {
    add({ route, ms, error }: CallRecord): void {
      const s = all.get(route) ?? all.set(route, { count: 0, errors: 0, times: [] }).get(route)!;
      s.times[s.count++ % KEPT] = ms;
      if (error && ['internal', 'unavailable'].includes(toProblemError(error).code)) s.errors++;
    },
    list: (): Calls => [...all].map(([route, { count, errors, times }]) => ({ route, count, errors, p95Ms: Math.round([...times].sort((a, b) => a - b)[Math.ceil(times.length * .95) - 1]! * 10) / 10 })).sort((a, b) => b.count - a.count),
  };
}

export const handlers: Handlers = {
  async systemStatus(ctx) {
    demand(ctx.actor, 'system.operate', null);
    const [jobs] = await ctx.db.query<{ waiting: number; running: number; failed: number }>("select count(*) filter (where state = 'waiting')::int as waiting, count(*) filter (where state = 'running')::int as running, count(*) filter (where state = 'failed')::int as failed from job");
    const [blobs] = await ctx.db.query<{ bytes: number }>('select coalesce(sum(size), 0)::bigint as bytes from blob');
    return { version: ctx.process.version, startedAt: ctx.process.startedAt, indexes: [ctx.parts.status(), ctx.structure.status()], jobs: jobs!, storage: { usedBytes: blobs!.bytes, freeBytes: await ctx.files.free?.().catch(() => null) ?? null }, calls: ctx.process.calls() };
  },
};
