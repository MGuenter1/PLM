import type { Config, Input, LiveEvent, Output, RouteName } from '@plm/contracts';
import { handlers as access } from './access/index.ts';
import { loadAccess, type Access } from './access/actor.ts';
import { handlers as bom } from './bom/index.ts';
import { handlers as changes } from './changes/index.ts';
import { reminders } from './changes/reminders.ts';
import { handlers as config } from './config/index.ts';
import { recompute } from './config/publish.ts';
import { readSnapshot, type Snapshot } from './config/snapshot.ts';
import { handlers as design } from './design/index.ts';
import { sealJob } from './access/audit.ts';
import { createDispatch, type CallRecord } from './dispatch.ts';
import { cleanup, handlers as files, writeChunk } from './files/uploads.ts';
import { handlers as indexParts } from './index-parts/index.ts';
import { createIndexes, type IndexCheck } from './index-store/indexes.ts';
import { handlers as indexStructure } from './index-structure/index.ts';
import { exportJob } from './io/export.ts';
import { handlers as io } from './io/index.ts';
import { noSender, webhookJobs } from './io/webhooks.ts';
import { createRunner, enqueue, handlers as jobs } from './jobs/runner.ts';
import { createHub, watchDatabase } from './live.ts';
import { handlers as parts } from './parts/index.ts';
import { ProblemError, StaleConfig, toProblemError } from './problem.ts';
import type { Ctx, Db, FileStore, Handlers, JobHandlers, UploadStore, WebhookSender } from './runtime.ts';
import { callStats, handlers as system } from './system/index.ts';
import { beat, leave } from './system/processes.ts';
import { findTrouble, tellTrouble } from './system/trouble.ts';
import { createVault } from './vault.ts';
import { handlers as views } from './views/index.ts';

/** Alle Umsetzungen der Routen. Jedes Paket trägt nur in seinem eigenen Ordner ein. */
export const allHandlers: Handlers = { ...config, ...files, ...jobs, ...parts, ...indexParts, ...indexStructure, ...bom, ...design, ...changes, ...views, ...io, ...access, ...system };
/** Hintergrundaufträge, die überall laufen. STEP und IGES holt `apps/converter` ab, die Vorschau bringt ihren eigenen Ersatz mit. */
export const coreJobs: JobHandlers = { 'system.cleanup': cleanup, 'config.recompute': recompute, 'system.reminders': reminders };

export interface AppOptions {
  db: Db; files: FileStore; uploads: UploadStore;
  jobs?: JobHandlers;
  /** Verschickt Webhooks. Fehlt es, kommen sie nirgends an, so in der Vorschau. */
  sendWebhook?: WebhookSender;
  /** Freigaben verlangen einen frischen Nachweis der Anmeldung, so im Betrieb. Nur wo sich alle ohne Kennwort anmelden, genügt die laufende. */
  freshProof?: boolean;
  /** Schlüssel des Servers: siegelt das Protokoll und verschlüsselt gespeicherte Geheimnisse. Muss dauerhaft gleich bleiben. */
  secret?: string;
  /** 0 = dieser Prozess holt keine Aufträge ab */
  parallelJobs?: number;
  checkOutput?: boolean;
  /** Fassung, die der Zustand des Systems nennt */
  version?: string;
  /** Im Betrieb: eine fehlende Sicherung ist eine Störung */
  expectBackup?: boolean;
  log?: (level: 'info' | 'error', text: string, detail?: unknown) => void;
  onCall?: (call: CallRecord) => void;
}
export interface Caller { userId: number; requestId?: string | undefined }
export interface App {
  call<N extends RouteName>(name: N, input: Input<N>, caller: Caller): Promise<Output<N>>;
  /** Wie `call`, für ungeprüfte Angaben aus dem Netz */
  callRaw(name: RouteName, input: unknown, caller: Caller): Promise<unknown>;
  writeChunk(upload: string, nr: number, data: Uint8Array, caller: Caller): Promise<void>;
  /** Kontext für Skripte, Tests und Adapter außerhalb des Vertrags */
  context(userId: number): Omit<Ctx, 'requestId'>;
  subscribe(userId: number, send: (event: LiveEvent) => void): () => void;
  enqueue: (kind: string, payload: unknown, o?: Parameters<typeof enqueue>[3]) => ReturnType<typeof enqueue>;
  /** Liest Personen und Rollen neu, nach einer Änderung außerhalb der Routen. Die Meldung der Datenbank käme eine Spur zu spät. */
  reloadAccess(): Promise<void>;
  /** Vergleicht die Indizes dieses Prozesses mit der Datenbank, nachts aufzurufen */
  checkIndexes(): Promise<IndexCheck>;
  /** Baut die Indizes dieses Prozesses neu auf. Danach enthalten sie alles, was vorher gespeichert war. */
  rebuildIndexes(): Promise<void>;
  /** Einmal in der Minute aufzurufen: Lebenszeichen dieses Servers, neue Störungen melden */
  watch(name: string, memoryBytes: number): Promise<void>;
  stop(): Promise<void>;
}
/** Ansichtsregeln `baseline:N` irgendwo in der Eingabe. Ihre Einträge müssen im Speicher sein, bevor ein Handler den Strukturindex fragt. */
function baselineRules(value: unknown, depth = 0): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value) || depth > 5) return [];
  return Object.entries(value).flatMap(([key, v]) => key === 'rule' && typeof v === 'string' ? (/^baseline:\d+$/.test(v) ? [v] : []) : baselineRules(v, depth + 1));
}

/** Setzt das System zusammen. Server, Vorschau und Tests starten genau hier und unterscheiden sich nur in Datenbank und Dateispeicher. */
export async function createApp({ db, files, uploads, jobs = {}, sendWebhook = noSender, freshProof = false, secret, parallelJobs = 1, checkOutput = false, version = '0.1.0', expectBackup = false, log = () => {}, onCall }: AppOptions): Promise<App> {
  const vault = await createVault(secret);
  let snapshot: Snapshot, release: number, access: Access, bare: Config;
  // Alles aus einem Guss: während des Lesens kann ein neuer Stand veröffentlicht werden
  const loadConfig = async () => {
    [snapshot, release] = await db.tx(async tx => {
      await tx.query('set transaction isolation level repeatable read');
      const [row] = await tx.query<{ id: number | null }>("select max(id) as id from config_release where state = 'published'");
      return [await readSnapshot(tx), row?.id ?? 0] as const;
    });
  };
  // Ohne angemeldete Person, für Indizes und Hintergrund
  const compose = () => { bare = { ...snapshot, release, areas: access.areas, roles: access.roles, me: { id: 0, displayName: '', locale: 'de', settings: {}, grants: [] } }; };
  await loadConfig();
  access = await loadAccess(db);
  compose();
  let loading: Promise<void> = Promise.resolve();
  const reloadConfig = () => { const mine = loading.then(async () => { await loadConfig(); compose(); }); loading = mine.catch(() => {}); return mine; };

  // Nacheinander, damit ein älterer Stand nie einen neueren überschreibt
  let reading: Promise<void> = Promise.resolve();
  const reloadAccess = () => { const mine = reading.then(async () => { access = await loadAccess(db); compose(); }); reading = mine.catch(() => {}); return mine; };

  const hub = createHub(), fail = (what: string) => (error: unknown) => log('error', what, error);
  const indexes = createIndexes({ db, config: () => bare, onError: fail('Index') }), { parts, structure, refresh } = indexes;
  const runner = createRunner({ db, files, uploads, jobs: { ...coreJobs, 'io.export': exportJob(userId => context(userId)), ...webhookJobs(sendWebhook, vault), 'audit.seal': sealJob(vault, text => log('info', text)), ...jobs }, parallel: parallelJobs, onError: (error, job) => {
    // Eine unlesbare Datei ist kein Fehler des Systems, die Meldung steht am Auftrag
    if (error instanceof ProblemError && error.code !== 'internal' && error.code !== 'unavailable') log('info', `Auftrag ${job.kind} ${job.id}: ${error.message}`); else log('error', `Auftrag ${job.kind} ${job.id}`, error);
  } });

  // Erst zuhören, dann einlesen: so geht keine Änderung dazwischen verloren
  const unwatch = await watchDatabase({
    db, hub, config: () => release, onError: fail('Meldung der Datenbank'), onJob: () => { if (parallelJobs > 0) runner.wake(); },
    onParts: async ids => { const before = indexes.areasOf(ids); await refresh(ids); const after = indexes.areasOf(ids); return { version: parts.version, areas: id => [before.get(id), after.get(id)].filter(a => a !== undefined) }; },
    onConfig: async () => { await reloadConfig(); return { ready: indexes.rebuild() }; },
    onAccess: reloadAccess,
    onResync: async () => { await reloadConfig(); await reloadAccess(); if (parallelJobs > 0) runner.wake(); return { ready: indexes.rebuild() }; },
  });
  await indexes.rebuild();
  if (parallelJobs > 0) runner.wake();

  const stats = callStats(), started = new Date(), id = crypto.randomUUID(), process = { version, startedAt: started.toISOString(), calls: stats.list, ...(expectBackup && { backupSince: started }) };
  let watched = false;
  const dispatch = createDispatch({ handlers: allHandlers, checkOutput, onCommitted: refresh, onCall: call => {
    onCall?.(call);
    stats.add(call);
    if (call.error && toProblemError(call.error).code === 'internal') log('error', `Aufruf ${call.route}`, call.error);
  } });
  const context = (userId: number): Omit<Ctx, 'requestId'> => {
    const { actor, me } = access.actor(userId);
    return { db, files, uploads, actor, config: { ...bare, me }, parts, structure, now: new Date(), process, freshProof, vault };
  };
  // Eine eigene Änderung an Einstellungen gilt sofort, die Meldung der Datenbank käme eine Spur zu spät
  const own = new Set<RouteName>(['mePatch', 'userCreate', 'userSave', 'roleSave', 'areaSave']);
  const callRaw = async (name: RouteName, input: unknown, { userId, requestId }: Caller) => {
    for (const rule of baselineRules(input)) await structure.prepare(rule);
    let out: unknown;
    for (let round = 1; ; round++) {
      try { out = await dispatch(name, input, context(userId), requestId); break; }
      catch (error) { if (!(error instanceof StaleConfig) || round >= 5) throw error; await reloadConfig(); }   // die Meldung der Datenbank ist noch unterwegs
    }
    if (name === 'draftPublish') await reloadConfig();
    if (own.has(name)) await reloadAccess();
    return out;
  };
  return {
    call: (name, input, caller) => callRaw(name, input, caller) as never,
    callRaw,
    writeChunk: async (upload, nr, data, { userId }) => writeChunk(context(userId), upload, nr, data),
    context,
    subscribe: (userId, send) => { context(userId); return hub.subscribe({ actor: () => access.actor(userId).actor, send }); },
    enqueue: (kind, payload, o) => enqueue(db, kind, payload, o),
    reloadAccess,
    checkIndexes: () => indexes.check(),
    rebuildIndexes: () => indexes.rebuild(),
    async watch(name, memoryBytes) {
      watched = true;
      await beat(db, { id, kind: 'server', name, version, startedAt: process.startedAt, memoryBytes: Math.round(memoryBytes), ...stats.sum() });
      await tellTrouble(db, await findTrouble({ db, files }, new Date(), process.backupSince));
    },
    async stop() { indexes.stop(); if (watched) await leave(db, id).catch(() => {}); await unwatch(); await runner.stop(); },
  };
}
