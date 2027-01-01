// Innere Schnittstellen zwischen den Paketen (Fassung 2). Ziel im Repository: packages/core/src/runtime.ts und packages/viewer/src/types.ts
import type { Alignment, AttrValue, Config, EbomTree, Features, Input, LiveEvent, Output, PartRow, PartsQuery, PartsResult, Permission, RouteName, Scene } from '@plm/contracts';
import type { Vault } from './vault.ts';

/** Eine Datenbank, zwei Umsetzungen: pg (Server) und PGlite (Vorschau, Tests). Fachlogik kennt nur diese Schnittstelle. */
export interface Db { query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>; tx<T>(run: (db: Db) => Promise<T>): Promise<T>; listen(channel: string, onMessage: (payload: string) => void): Promise<() => Promise<void>> }
export interface FileStore { put(data: AsyncIterable<Uint8Array> | Uint8Array): Promise<{ sha256: string; size: number }>; get(sha256: string): Promise<ReadableStream<Uint8Array>>; has(sha256: string): Promise<boolean>; /** freier Platz in Byte, soweit der Speicher ihn kennt */ free?(): Promise<number>; /** Löscht einen Inhalt, den die Datenbank nicht mehr kennt. Was nach `before` geschrieben wurde, bleibt: es könnte gerade wieder gebraucht werden. */ drop?(sha256: string, before: Date): Promise<void> }
/** `can(recht)` = in irgendeinem Bereich, `can(recht, bereich)` = genau dort (auch geerbt von oben), `can(recht, null)` = in allen Bereichen. */
export interface Actor { id: number; can(permission: Permission, areaId?: number | null): boolean; visibleAreas: ReadonlySet<number> | 'all'; roles: ReadonlySet<string> }
/** Teile einer Datei, die gerade hochgeladen wird. Nummern beginnen bei 0. */
export interface UploadStore { write(upload: string, nr: number, data: Uint8Array): Promise<void>; list(upload: string): Promise<{ nr: number; size: number }[]>; read(upload: string, nr: number): Promise<Uint8Array>; remove(upload: string): Promise<void> }
/** Läuft ein Aufruf schreibend, ist `db` schon die laufende Transaktion. `db.tx` darin nimmt bei einem Fehler nur den inneren Teil zurück. */
export interface Ctx { db: Db; files: FileStore; uploads: UploadStore; actor: Actor; config: Config; parts: PartIndex; structure: StructureIndex; now: Date; requestId: string; /** Zustand dieses Prozesses */ process: ProcessInfo; /** Freigaben brauchen einen frischen Nachweis der Anmeldung. Ohne Kennwörter, etwa in der Vorschau, genügt die laufende. */ freshProof: boolean; /** Siegel und Verschlüsselung mit dem Schlüssel des Servers */ vault: Vault }
export interface ProcessInfo { version: string; startedAt: string; /** Seit wann dieser Server eine Sicherung erwartet, leer = keine */ backupSince?: Date; /** Aufrufe seit dem Start, Dauer aus den letzten 500 je Route */ calls(): Output<'systemStatus'>['calls'] }
export type Handler<N extends RouteName> = (ctx: Ctx, input: Input<N>) => Promise<Output<N>>;
export type Handlers = { [N in RouteName]?: Handler<N> };
/** Verschickt eine Meldung an ein anderes System. `status` 0 = nicht angekommen, dann steht der Grund in `error`. Wirft nie. */
export type WebhookSender = (message: { url: string; secret: string; body: string; allowInternal: boolean; /** gleich bei jedem neuen Versuch mit denselben Meldungen */ id: string }) => Promise<{ status: number; error?: { de: string; en?: string } }>;
/** Auftrag im Hintergrund. Läuft außerhalb einer Transaktion und kann nach einem Absturz erneut starten: jeder Schritt muss wiederholbar sein. */
export interface JobCtx { db: Db; files: FileStore; uploads: UploadStore; jobId: number; createdBy: number | null; now: Date; progress(share: number, step?: string): Promise<void> }
export type JobHandler = (ctx: JobCtx, payload: unknown) => Promise<unknown>;
export type JobHandlers = Record<string, JobHandler>;
export interface RecordEntry { /** null = das System selbst */ actorId: number | null; objectType: string; objectId: string | number; partId?: number; action: string; before?: unknown; after?: unknown; changeId?: number; note?: string; requestId: string }
/** Schreibt eine Änderung mit Protokoll in derselben Transaktion. Kein Paket schreibt an "event" vorbei. */
export type Record_ = (db: Db, e: RecordEntry) => Promise<void>;

/** Zustand eines Index. `checkedAt` und `checkOk` stammen vom nächtlichen Vergleich mit der Datenbank. */
export interface IndexStatus { name: string; version: number; rows: number; checkedAt?: string; checkOk?: boolean }
/** Spaltenindex (AP5). Antwortet nur aus dem Speicher und nur mit Teilen, die der Benutzer sehen darf. Kennt den letzten abgeschlossenen Stand, nie die laufende Transaktion. */
export interface PartIndex { readonly version: number; /** Wartet, falls ein Attribut gerade erst veröffentlicht wurde und der Neuaufbau noch läuft. Sonst sofort fertig. */ prepare(keys: readonly string[]): Promise<void>; query(q: PartsQuery, actor: Actor): PartsResult; rows(revisionIds: number[], columns: string[], actor: Actor): PartRow[]; match(q: Pick<PartsQuery, 'text' | 'filters' | 'within' | 'rule'>, actor: Actor): Uint32Array; values(revisionIds: number[], key: string, actor: Actor): (AttrValue | null)[]; suggest(text: string, limit: number, actor: Actor): PartRow[]; status(): IndexStatus }
/**
 * Strukturindex (AP5). Liest nur, geschrieben wird immer in die Datenbank.
 * Eine Regel `baseline:N` braucht vorher `prepare`. Für jede Regel aus der Eingabe einer Route erledigt das der Verteiler.
 * `parents` nennt Mengen in der Grundeinheit des Teils, summiert über alle Wege. Ohne `all` nur die Baugruppen direkt darüber.
 */
export interface StructureIndex { readonly version: number; prepare(rule: string): Promise<void>; explode(rootRevisionId: number, rule: string, actor: Actor, depth?: number): EbomTree; parents(partId: number, all: boolean, rule?: string): { parentRevisionId: number; quantity: number | null; level: number; top: boolean }[]; contains(ancestorPartId: number, partId: number): boolean; status(): IndexStatus }
/** Wird von der Freigabe aufgerufen (AP4) und vom Abgleich bereitgestellt (AP6). */
export interface AlignmentService { status(db: Db, revisionId: number): Promise<Pick<Alignment, 'clean' | 'counts'>> }

// ---------- 3D-Viewer (AP8): ohne React, ohne Kenntnis der API ----------
export type NodeKey = number;                                   // Index in Scene.nodes
export interface Camera { position: [number, number, number]; target: [number, number, number]; up: [number, number, number]; fov: number }
export interface FrameStats { fps: number; frameMsP95: number; drawCalls: number; triangles: number; vertices: number; pixelRatio: number; level: 0 | 1 | 2; gpu: string }
export interface Measurement { kind: 'distance' | 'angle' | 'radius' | 'length'; value: number; unit: 'mm' | 'deg'; exact: boolean; points: [number, number, number][] }
export interface ViewerEvents { select: (nodes: NodeKey[], source: 'click' | 'api') => void; hover: (node: NodeKey | null) => void; measure: (m: Measurement) => void; place: (node: NodeKey, point: [number, number, number]) => void; marker: (id: number) => void; stats: (s: FrameStats) => void; progress: (loaded: number, total: number) => void }
export interface Viewer {
  load(scene: Scene, io: { fetchPack(sha256: string): Promise<ArrayBuffer>; fetchFeatures(geometryId: number): Promise<Features> }): Promise<void>;
  select(nodes: NodeKey[]): void; highlight(node: NodeKey | null): void; show(nodes: NodeKey[] | 'all', visible: boolean): void; isolate(nodes: NodeKey[] | null): void; ghost(nodes: NodeKey[], on: boolean): void;
  colorize(colors: Map<NodeKey, string> | null): void; section(planes: { normal: [number, number, number]; offset: number }[]): void; explode(factor: number): void; measure(mode: Measurement['kind'] | null): void;
  markers(items: { id: number; node: NodeKey; point: [number, number, number]; label: string }[]): void; placeMarker(on: boolean): void;   // Kommentare am Modell, der gewählte Punkt kommt als Ereignis "place"
  compare(other: Scene | null): void; fit(nodes?: NodeKey[]): void; camera(): Camera; setCamera(c: Camera, animate?: boolean): void; snapshot(width: number, height: number): Promise<Blob>;
  setTheme(theme: 'light' | 'dark'): void; stats(): FrameStats; on<E extends keyof ViewerEvents>(event: E, fn: ViewerEvents[E]): () => void; dispose(): void;
}
export type CreateViewer = (canvas: HTMLCanvasElement, opts?: { targetFps?: number; theme?: 'light' | 'dark' }) => Viewer;
export type { LiveEvent };
