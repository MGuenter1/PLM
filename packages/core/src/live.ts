import type { Config, LiveEvent, NoticePayload } from '@plm/contracts';
import { readJob } from './jobs/runner.ts';
import type { Actor, Db } from './runtime.ts';

export interface Subscriber { actor: Actor; send(event: LiveEvent): void }
export interface LiveHub { subscribe(s: Subscriber): () => void; send(event: LiveEvent, to?: (actor: Actor) => boolean): void; size(): number }

/** Verteilt Meldungen an angemeldete Oberflächen. Ein kaputter Empfänger stört die anderen nicht. */
export function createHub(): LiveHub {
  const all = new Set<Subscriber>();
  return {
    subscribe(s) { all.add(s); return () => { all.delete(s); }; },
    send(event, to) { for (const s of all) if (!to || to(s.actor)) { try { s.send(event); } catch { all.delete(s); } } },
    size: () => all.size,
  };
}

const RESYNC = 'resync';
export interface WatchOptions {
  db: Db; hub: LiveHub; config: () => Config['release'];
  onParts(ids: number[]): Promise<number>; /** `ready` meldet, wann der Neuaufbau fertig ist. Andere Meldungen warten nicht darauf. */ onConfig(): Promise<{ ready: Promise<void> }>; onAccess(): Promise<void>; onResync(): Promise<{ ready: Promise<void> }>; onJob(): void; onError(error: unknown): void;
}

/** Hört auf die Meldungen der Datenbank, hält damit Indizes und Konfiguration aktuell und meldet es danach den Oberflächen. */
export async function watchDatabase(o: WatchOptions): Promise<() => Promise<void>> {
  const queue = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | undefined, last: Promise<void> = Promise.resolve(), building: Promise<void> = Promise.resolve(), stopped = false;
  // Alles der Reihe nach: eine Meldung darf erst hinaus, wenn der Index sie schon enthält
  const inOrder = (run: () => Promise<void>) => { last = last.then(() => stopped ? undefined : run()).catch(o.onError); };
  const flush = () => { timer = undefined; const ids = [...queue]; queue.clear(); inOrder(async () => { const indexVersion = await o.onParts(ids); o.hub.send(ids.length > 5000 ? { type: 'resync' } : { type: 'parts', partIds: ids, indexVersion }); }); };
  const later = ({ ready }: { ready: Promise<void> }, event: () => LiveEvent) => { building = ready.then(() => { if (!stopped) o.hub.send(event()); }, error => { if (!stopped) o.onError(error); }); };
  const resync = () => { clearTimeout(timer); timer = undefined; queue.clear(); inOrder(async () => { later(await o.onResync(), () => ({ type: 'resync' })); }); };
  const on = (channel: string, run: (payload: string) => void) => o.db.listen(channel, payload => { if (!stopped) payload === RESYNC ? resync() : run(payload); });
  const offs = [
    // Eine Massenänderung meldet jede Zeile einzeln: 15 ms sammeln, dann einmal nachführen
    await on('plm_part', payload => { const id = Number(payload.slice(payload.indexOf(':') + 1)); if (id) queue.add(id); timer ??= setTimeout(flush, 15); }),
    await on('plm_config', () => inOrder(async () => { later(await o.onConfig(), () => ({ type: 'config', release: o.config() })); })),
    await on('plm_access', () => inOrder(o.onAccess)),
    await on('plm_job', payload => { o.onJob(); inOrder(async () => { if (!o.hub.size()) return; const hit = await readJob(o.db, Number(payload)); if (hit) o.hub.send({ type: 'job', job: hit.job }, a => a.id === hit.createdBy || a.can('system.operate')); }); }),
    await on('plm_notification', payload => inOrder(async () => {
      if (!o.hub.size()) return;
      const [n] = await o.db.query<{ id: number; user_id: number; kind: string; payload: NoticePayload; created_at: string }>('select id, user_id, kind, payload, created_at from notification where id = $1', [Number(payload)]);
      if (n) o.hub.send({ type: 'notification', notification: { id: n.id, kind: n.kind, payload: n.payload, createdAt: n.created_at } }, a => a.id === n.user_id);
    })),
  ];
  return async () => { stopped = true; clearTimeout(timer); await last; await building; for (const off of offs) await off(); };
}
