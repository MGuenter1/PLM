import type { Static } from '@sinclair/typebox';
import type { FileInfo } from '@plm/contracts';
import { fileAccess } from './access.ts';
import { dropProposals } from '../design/import.ts';
import { ProblemError } from '../problem.ts';
import { record, recordAll } from '../record.ts';
import type { Ctx, Db, Handlers, JobCtx, JobHandler, UploadStore } from '../runtime.ts';

type Info = Static<typeof FileInfo>;
interface UploadRow { id: string; name: string; size: number; sha256: string | null; chunk_size: number; created_by: number; file_id: number | null }

export const CHUNK_SIZE = 4 * 1024 * 1024;
export const MAX_FILE_SIZE = 4 * 1024 ** 3;
const EDIT = ['part.edit', 'design.edit', 'ebom.edit', 'change.edit', 'config.manage'] as const;
const mayUpload = (ctx: Pick<Ctx, 'actor'>) => { if (!EDIT.some(p => ctx.actor.can(p))) throw new ProblemError('forbidden'); };

const FORMATS: Record<string, [format: string, media: string]> = {
  stp: ['step', 'model/step'], step: ['step', 'model/step'], igs: ['iges', 'model/iges'], iges: ['iges', 'model/iges'], glb: ['glb', 'model/gltf-binary'], gltf: ['gltf', 'model/gltf+json'], stl: ['stl', 'model/stl'], '3mf': ['3mf', 'model/3mf'],
  pdf: ['pdf', 'application/pdf'], png: ['png', 'image/png'], jpg: ['jpg', 'image/jpeg'], jpeg: ['jpg', 'image/jpeg'], webp: ['webp', 'image/webp'], csv: ['csv', 'text/csv'], xlsx: ['xlsx', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'], txt: ['txt', 'text/plain'], json: ['json', 'application/json'],
};
/** Format und Medientyp nach der Endung. Unbekanntes wird nur als Rohdaten ausgeliefert, damit ein Browser es nie ausführt. */
export const formatOf = (name: string): { format: string; media: string } => {
  const ext = /\.([a-z0-9]{1,8})$/i.exec(name)?.[1]?.toLowerCase() ?? '';
  const [format, media] = (Object.hasOwn(FORMATS, ext) ? FORMATS[ext] : undefined) ?? [ext || 'unbekannt', 'application/octet-stream'];
  return { format, media };
};
/** Nur der Dateiname, ohne Pfad und Steuerzeichen */
const cleanName = (name: string) => name.split(/[\\/]/).at(-1)!.replace(/\p{Cc}/gu, '').trim().slice(0, 200);
const chunksOf = (u: Pick<UploadRow, 'size' | 'chunk_size'>) => Math.ceil(u.size / u.chunk_size);
const lengthOf = (u: Pick<UploadRow, 'size' | 'chunk_size'>, nr: number) => Math.min(u.chunk_size, u.size - nr * u.chunk_size);

async function find(db: Db, id: string, userId: number): Promise<UploadRow> {
  const [row] = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? await db.query<UploadRow>('select id, name, size, sha256, chunk_size, created_by, file_id from upload where id = $1::uuid', [id]) : [];
  if (!row || row.created_by !== userId) throw new ProblemError('not_found', { text: { de: 'Dieses Hochladen ist abgelaufen. Bitte die Datei neu auswählen.', en: 'This upload has expired. Please select the file again.' } });
  return row;
}

/** Legt eine Datei an, deren Inhalt schon im Speicher liegt. Gleicher Inhalt liegt nur einmal da, jede Datei behält ihren Namen. */
export async function addFile(ctx: Pick<Ctx, 'db' | 'actor' | 'requestId'>, name: string, blob: { sha256: string; size: number }, sourceSystem?: string): Promise<Info> {
  const { format, media } = formatOf(name);
  return ctx.db.tx(async db => {
    await db.query('insert into blob (sha256, size, media_type) values ($1, $2, $3) on conflict do nothing', [blob.sha256, blob.size, media]);
    const [row] = await db.query<{ id: number }>('insert into file (sha256, name, format, source_system, uploaded_by) values ($1, $2, $3, $4, $5) returning id', [blob.sha256, name, format, sourceSystem ?? null, ctx.actor.id]);
    await record(db, { actorId: ctx.actor.id, objectType: 'file', objectId: row!.id, action: 'uploaded', after: { name, size: blob.size, sha256: blob.sha256 }, requestId: ctx.requestId });
    return { id: row!.id, sha256: blob.sha256, name, format, size: blob.size };
  });
}

export async function readFile(db: Db, id: number): Promise<Info> {
  const [file] = await db.query<Info>('select f.id, f.sha256, f.name, f.format, b.size from file f join blob b using (sha256) where f.id = $1', [id]);
  if (!file) throw new ProblemError('not_found');
  return file;
}

/** Wie `readFile`, aber nur für Dateien, die diese Person lesen darf */
export async function readVisibleFile(ctx: Pick<Ctx, 'db' | 'actor'>, id: number): Promise<Info> {
  const file = await readFile(ctx.db, id);
  if (!(await fileAccess(ctx, file.sha256))) throw new ProblemError('not_found');
  return file;
}

/** Nimmt einen Teil entgegen. Läuft nicht über den Vertrag, weil der Inhalt roh übertragen wird: PUT /api/uploads/:upload/:nr */
export async function writeChunk(ctx: Pick<Ctx, 'db' | 'uploads' | 'actor'>, id: string, nr: number, data: Uint8Array): Promise<void> {
  mayUpload(ctx);
  const upload = await find(ctx.db, id, ctx.actor.id);
  if (!Number.isInteger(nr) || nr < 0 || nr >= chunksOf(upload) || data.byteLength !== lengthOf(upload, nr)) throw new ProblemError('validation', { text: { de: 'Dieser Teil der Datei passt nicht. Bitte das Hochladen neu starten.', en: 'This part of the file does not fit. Please restart the upload.' } });
  await ctx.uploads.write(id, nr, data);
}

async function* readAll(store: UploadStore, upload: UploadRow): AsyncGenerator<Uint8Array> { for (let nr = 0; nr < chunksOf(upload); nr++) yield await store.read(upload.id, nr); }

export const handlers: Handlers = {
  async uploadStart(ctx, { body }) {
    mayUpload(ctx);
    const name = cleanName(body.name);
    if (!name) throw new ProblemError('validation', { fields: [{ path: 'name', code: 'required', message: { de: 'Der Dateiname fehlt.', en: 'The file name is missing.' } }] });
    if (body.size < 1) throw new ProblemError('validation', { text: { de: 'Die Datei ist leer.', en: 'The file is empty.' } });
    if (body.size > MAX_FILE_SIZE) throw new ProblemError('too_large', { text: { de: 'Die Datei ist größer als 4 GB. Bitte die Baugruppe in kleinere Dateien teilen.', en: 'The file is larger than 4 GB. Please split the assembly into smaller files.' } });
    // Nur was die Person ohnehin lesen darf. Sonst verriete die Abkürzung, dass es die Datei gibt, und gäbe sie gleich heraus.
    if (body.sha256 && (await fileAccess(ctx, body.sha256))?.hidden.length === 0 && await ctx.files.has(body.sha256)) {
      const [known] = await ctx.db.query<{ size: number }>('select size from blob where sha256 = $1', [body.sha256]);
      if (known?.size === body.size) return addFile(ctx, name, { sha256: body.sha256, size: body.size });
    }
    const [row] = await ctx.db.query<{ id: string }>('insert into upload (name, size, sha256, chunk_size, created_by) values ($1, $2, $3, $4, $5) returning id', [name, body.size, body.sha256 ?? null, CHUNK_SIZE, ctx.actor.id]);
    return { id: row!.id, chunkSize: CHUNK_SIZE, received: [] };
  },

  async uploadFinish(ctx, { upload: id }) {
    mayUpload(ctx);
    const upload = await find(ctx.db, id, ctx.actor.id);
    if (upload.file_id) return readFile(ctx.db, upload.file_id);
    const got = new Map((await ctx.uploads.list(id)).map(c => [c.nr, c.size]));
    const missing = Array.from({ length: chunksOf(upload) }, (_, nr) => nr).filter(nr => got.get(nr) !== lengthOf(upload, nr));
    if (missing.length) throw new ProblemError('validation', { text: { de: `Es fehlen noch ${missing.length} von ${chunksOf(upload)} Teilen der Datei.`, en: `${missing.length} of ${chunksOf(upload)} parts of the file are still missing.` }, current: { missing } });
    const blob = await ctx.files.put(readAll(ctx.uploads, upload));
    if (blob.size !== upload.size || (upload.sha256 && blob.sha256 !== upload.sha256)) throw new ProblemError('validation', { text: { de: 'Die Datei kam beschädigt an. Bitte erneut hochladen.', en: 'The file arrived damaged. Please upload it again.' } });
    // Die Sperre auf dem Eintrag sorgt dafür, dass zwei gleichzeitige Abschlüsse nur eine Datei ergeben
    const info = await ctx.db.tx(async db => {
      const [row] = await db.query<{ file_id: number | null }>('select file_id from upload where id = $1::uuid for update', [id]);
      if (!row) throw new ProblemError('not_found');
      if (row.file_id) return readFile(db, row.file_id);
      const file = await addFile({ ...ctx, db }, upload.name, blob);
      await db.query('update upload set file_id = $2 where id = $1::uuid', [id, file.id]);
      return file;
    });
    await ctx.uploads.remove(id);
    return info;
  },
};

const EXPORT_DAYS = 7;
/** Ausgegebene Dateien holt man gleich ab. Nach einer Woche verschwinden sie, außer jemand hat sie an ein Bauteil gehängt. */
async function dropExports({ db, files, now }: Pick<JobCtx, 'db' | 'files' | 'now'>): Promise<number> {
  const at = now.toISOString(), gone = await db.tx(async tx => {
    const old = await tx.query<{ id: number; sha256: string; name: string }>(`delete from file f where f.source_system = 'export' and f.uploaded_at < $1::timestamptz - make_interval(days => $2::int)
      and not exists (select 1 from attachment a where a.file_id = f.id) and not exists (select 1 from design_revision d where d.file_id = f.id) and not exists (select 1 from upload u where u.file_id = f.id) returning id, sha256, name`, [at, EXPORT_DAYS]);
    const requestId = crypto.randomUUID();
    await recordAll(tx, old.map(f => ({ actorId: null, requestId, objectType: 'file', objectId: f.id, action: 'deleted', before: { name: f.name, sha256: f.sha256 } })));
    return old;
  });
  // Erst die Zeile, dann die Datei: bricht es dazwischen ab, liegt höchstens eine Datei zu viel da
  const free = await db.query<{ sha256: string }>(`delete from blob b where b.sha256 = any($1::text[]) and not exists (select 1 from file f where f.sha256 = b.sha256) and not exists (select 1 from geometry g where g.thumbnail_sha256 = b.sha256) and not exists (select 1 from design_revision d where d.thumbnail_sha256 = b.sha256) returning sha256`, [gone.map(f => f.sha256)]);
  for (const { sha256 } of free) await files.drop?.(sha256, new Date(now.getTime() - 86_400_000));
  return gone.length;
}

/** Räumt ausgegebene Dateien,  abgebrochenes Hochladen, alte Kennungen und erledigte Aufträge weg. */
export const cleanup: JobHandler = async (job, payload) => {
  const { days = 2 } = (payload ?? {}) as { days?: number };
  const now = job.now.toISOString();
  const old = await job.db.query<{ id: string }>('select id from upload where created_at < $1::timestamptz - make_interval(days => $2::int) order by created_at', [now, days]);
  for (const [i, { id }] of old.entries()) {
    await job.uploads.remove(id);
    await job.db.query('delete from upload where id = $1::uuid', [id]);
    await job.progress((i + 1) / old.length * .8, 'Abgebrochenes Hochladen');
  }
  const count = async (sql: string) => (await job.db.query<{ n: number }>(`with gone as (${sql} returning 1) select count(*) as n from gone`, [now]))[0]!.n;
  const requests = await count("delete from request_log where created_at < $1::timestamptz - interval '2 days'");
  const jobs = await count("delete from job where state = 'done' and finished_at < $1::timestamptz - interval '30 days'");
  // Eine Vorschau gilt einen Tag, Rückgängig 30 Tage
  const bulk = await count("delete from bulk_change where created_at < $1::timestamptz - case when executed_at is null then interval '1 day' else interval '30 days' end");
  // Ein Webhook, den niemand mehr einschaltet, soll nicht ewig Meldungen sammeln
  await count("delete from webhook_delivery where created_at < $1::timestamptz - interval '30 days'");
  // Abgelaufene Anmeldungen, Einladungen und Nachweise
  await count('delete from session where expires_at < $1::timestamptz');
  await count('delete from invite where expires_at < $1::timestamptz');
  await count('delete from sign_proof where expires_at < $1::timestamptz');
  const imports = await dropProposals(job.db, { before: new Date(job.now.getTime() - 30 * 86_400_000).toISOString() });
  const exports = await dropExports(job);
  return { exports, uploads: old.length, requests, jobs, bulk, imports };
};
