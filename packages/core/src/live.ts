import type { Config, LiveEvent, NoticePayload } from '@plm/contracts';
import { canSee } from './access/actor.ts';
import { jobFor, readJob } from './jobs/runner.ts';
import type { Actor, Db } from './runtime.ts';

/** `actor` fragt bei jeder Meldung neu: entzogene Rechte gelten sofort. Ohne Konto wirft er, dann geht nichts hinaus. */
export interface Subscriber { actor(): Actor; send(event: LiveEvent): void }
export interface LiveHub { subscribe(s: Subscriber): () => void; send(event: LiveEvent | ((actor: Actor) => LiveEvent | null)): void; size(): number }

/** Verteilt Meldungen an angemeldete Oberflächen. Ein kaputter Empfänger stört die anderen nicht. */
export function createHub(): LiveHub {
  const all = new Set<Subscriber>();
  return {
    subscribe(s) { all.add(s); return () => { all.delete(s); }; },
    send(event) {
      for (const s of all) {
        let own: LiveEvent | null;
        try { const actor = s.actor(); own = typeof event === 'function' ? event(actor) : event; } catch { continue; }
        if (own) try { s.send(own); } catch { all.delete(s); }
      }
    },
    size: () => all.size,
  };
}

const RESYNC = 'resync';
export interface WatchOptions {
  db: Db; hub: LiveHub; config: () => Config['release'];
  /** `areas`: Bereiche vor und nach der Änderung, damit niemand von gesperrten Teilen hört */ onParts(ids: number[]): Promise<{ version: number; areas(id: number): number[] }>; /** `ready` meldet, wann der Neuaufbau fertig ist. Andere Meldungen warten nicht darauf. */ onConfig(): Promise<{ ready: Promise<void> }>; onAccess(): Promise<void>; onResync(): Promise<{ ready: Promise<void> }>; onJob(): void; onError(error: unknown): void;
}

/** Hört auf die Meldungen der Datenbank, hält damit Indizes und Konfiguration aktuell und meldet es danach den Oberflächen. */
export async function watchDatabase(o: WatchOptions): Promise<() => Promise<void>> {
  const queue = new Set<number>();
  let timer: ReturnType<typeof setTimeout> | undefined, last: Promise<void> = Promise.resolve(), building: Promise<void> = Promise.resolve(), stopped = false;
  // Alles der Reihe nach: eine Meldung darf erst hinaus, wenn der Index sie schon enthält
  const inOrder = (run: () => Promise<void>) => { last = last.then(() => stopped ? undefined : run()).catch(o.onError); };
  const flush = () => { timer = undefined; const ids = [...queue]; queue.clear(); inOrder(async () => { 
    const { version: indexVersion, areas } = await o.onParts(ids);
    if (ids.length > 5000) { o.hub.send({ type: 'resync' }); return; }
    o.hub.send(actor => { const partIds = actor.visibleAreas === 'all' ? ids : ids.filter(id => areas(id).some(a => canSee(actor, a))); return partIds.length ? { type: 'parts', partIds, indexVersion } : null; });
  }); };
  const later = ({ ready }: { ready: Promise<void> }, event: () => LiveEvent) => { building = ready.then(() => { if (!stopped) o.hub.send(event()); }, error => { if (!stopped) o.onError(error); }); };
  const resync = () => { clearTimeout(timer); timer = undefined; queue.clear(); inOrder(async () => { later(await o.onResync(), () => ({ type: 'resync' })); }); };
  const on = (channel: string, run: (payload: string) => void) => o.db.listen(channel, payload => { if (!stopped) payload === RESYNC ? resync() : run(payload); });
  const offs = [
    // Eine Massenänderung meldet jede Zeile einzeln: 15 ms sammeln, dann einmal nachführen
    await on('plm_part', payload => { const id = Number(payload.slice(payload.indexOf(':') + 1)); if (id) queue.add(id); timer ??= setTimeout(flush, 15); }),
    await on('plm_config', () => inOrder(async () => { later(await o.onConfig(), () => ({ type: 'config', release: o.config() })); })),
    await on('plm_access', () => inOrder(o.onAccess)),
    await on('plm_job', payload => { o.onJob(); inOrder(async () => { if (!o.hub.size()) return; const hit = await readJob(o.db, Number(payload)); if (hit) o.hub.send(a => { const job = jobFor(a, hit); return job && { type: 'job', job }; }); }); }),
    await on('plm_notification', payload => inOrder(async () => {
      if (!o.hub.size()) return;
      const [n] = await o.db.query<{ id: number; user_id: number; kind: string; payload: NoticePayload; created_at: string }>('select id, user_id, kind, payload, created_at from notification where id = $1', [Number(payload)]);
      if (n) o.hub.send(a => a.id === n.user_id ? { type: 'notification', notification: { id: n.id, kind: n.kind, payload: n.payload, createdAt: n.created_at } } : null);
    })),
  ];
  return async () => { stopped = true; clearTimeout(timer); await last; await building; for (const off of offs) await off(); };
}
