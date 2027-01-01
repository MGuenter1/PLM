// Der gemeinsame Entwurf der Konfiguration. Jede Eingabe gilt sofort am Bildschirm und wird kurz danach gespeichert.
import type { Client, Output, Problem } from '@plm/contracts';
import { completeSnapshot, mergeSnapshots, type Snapshot } from '@plm/core/config-draft';
import { ClientError } from '../../client/error.ts';

type Server = Output<'draftGet'>;
export type Saving = 'saved' | 'waiting' | 'saving' | 'failed';
export interface DraftState { snapshot: Snapshot; live: Snapshot; /** 0 = es gibt noch keinen Entwurf */ version: number; saving: Saving; problem: Problem | null }
const WAIT = 500;

export class DraftStore {
  #state: DraftState;
  #saved: Snapshot;
  #runs = new Set<() => void>();
  #timer: ReturnType<typeof setTimeout> | undefined;
  #busy: Promise<boolean> | null = null;
  readonly #client: Client;
  /** Dieselbe Angabe wurde gleichzeitig von jemand anderem geändert, die eigene gilt */
  onClash: (paths: string[][]) => void = () => {};

  constructor(client: Client, live: Snapshot, server: Server) { this.#client = client; this.#saved = server.snapshot; this.#state = { snapshot: server.snapshot, live, version: server.version, saving: 'saved', problem: null }; }
  get = (): DraftState => this.#state;
  subscribe = (run: () => void): (() => void) => { this.#runs.add(run); return () => { this.#runs.delete(run); }; };
  #set(change: Partial<DraftState>) { this.#state = { ...this.#state, ...change }; this.#runs.forEach(run => run()); }

  /** Ändert den Entwurf und liefert, was die Änderung zurücknimmt, ohne spätere Eingaben zu verlieren. */
  edit(change: (s: Snapshot) => Snapshot): () => void {
    const before = this.#state.snapshot, after = completeSnapshot(change(before), this.#state.live);
    this.#put(after);
    return () => { this.#put(completeSnapshot(mergeSnapshots(after, before, this.#state.snapshot).snapshot, this.#state.live)); };
  }
  #put(snapshot: Snapshot) { this.#set({ snapshot, saving: 'waiting' }); clearTimeout(this.#timer); this.#timer = setTimeout(() => { void this.flush(); }, WAIT); }

  /** Übernimmt den Stand vom Server, zum Beispiel nach dem Veröffentlichen. Noch nicht Gespeichertes bleibt erhalten. */
  adopt(live: Snapshot, server: Server): void {
    if (this.#busy) return;   // das laufende Speichern bringt den neuesten Stand selbst mit
    const open = this.#state.snapshot !== this.#saved;
    if (!open && server.version === this.#state.version && live === this.#state.live && server.version > 0) return;
    const snapshot = open ? mergeSnapshots(this.#saved, this.#state.snapshot, server.snapshot).snapshot : server.snapshot;
    this.#saved = server.snapshot;
    this.#set({ live, snapshot, version: server.version });
  }

  /** Speichert alles Offene. Ergebnis: ob danach alles gespeichert ist. */
  flush(): Promise<boolean> {
    clearTimeout(this.#timer);
    return this.#busy ??= this.#save().finally(() => { this.#busy = null; });
  }
  async #save(): Promise<boolean> {
    for (let round = 0; this.#state.snapshot !== this.#saved;) {
      const sent = this.#state.snapshot;
      this.#set({ saving: 'saving' });
      try { const { version } = await this.#client.call('draftPut', { body: { version: this.#state.version, snapshot: sent } }); this.#saved = sent; this.#set({ version, problem: null }); }
      catch (error) {
        const problem = error instanceof ClientError ? error.problem : null;
        if (!problem || round++ >= 5 || !['conflict', 'not_found'].includes(problem.code)) { this.#set({ saving: 'failed', problem }); return false; }
        // Jemand anderes hat gespeichert, veröffentlicht oder verworfen: eigene Änderungen auf dessen Stand übertragen
        try {
          const theirs = (problem.current ?? await this.#client.call('draftGet', { body: {} })) as Server, { snapshot, clashes } = mergeSnapshots(this.#saved, this.#state.snapshot, theirs.snapshot);
          this.#saved = theirs.snapshot;
          this.#set({ snapshot, version: theirs.version });
          if (clashes.length) this.onClash(clashes);
        } catch { this.#set({ saving: 'failed', problem }); return false; }
      }
    }
    this.#set({ saving: 'saved', problem: null });
    return true;
  }

  /** Verwirft den Entwurf. Das Ergebnis legt ihn wieder an. */
  async discard(): Promise<() => Promise<void>> {
    await this.flush();
    const old = this.#state.snapshot;
    await this.#client.call('draftDiscard', { body: {} });
    const server = await this.#client.call('draftGet', { body: {} });
    this.#saved = server.snapshot;
    this.#set({ snapshot: server.snapshot, version: server.version, saving: 'saved', problem: null });
    return async () => { this.edit(() => old); if (!await this.flush()) throw new Error('Nicht gespeichert'); };
  }
  async reload(live: Snapshot = this.#state.live): Promise<void> {
    await this.flush();
    const server = await this.#client.call('draftGet', { body: {} });
    this.#saved = server.snapshot;
    this.#set({ live, snapshot: server.snapshot, version: server.version, saving: 'saved', problem: null });
  }
}
