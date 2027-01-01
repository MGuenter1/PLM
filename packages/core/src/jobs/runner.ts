import type { Static } from '@sinclair/typebox';
import type { Job } from '@plm/contracts';
import { ProblemError, toProblemError } from '../problem.ts';
import type { Actor, Db, FileStore, Handlers, JobHandlers, UploadStore } from '../runtime.ts';

type JobData = Static<typeof Job>;
interface Row { id: number; kind: string; state: JobData['state']; progress: number | null; step: string | null; result: unknown; error: JobData['error'] | null; created_at: string; finished_at: string | null; created_by: number | null }
const COLUMNS = 'id, kind, state, progress, step, result, error, created_at, finished_at, created_by';
const toJob = (r: Row): JobData => ({
  id: r.id, kind: r.kind, state: r.state, progress: r.progress === null ? null : Math.round(r.progress * 1000) / 1000, createdAt: r.created_at,
  ...(r.step !== null && { step: r.step }), ...(r.result !== null && { result: r.result }), ...(r.error !== null && { error: r.error }), ...(r.finished_at !== null && { finishedAt: r.finished_at }),
});

export async function readJob(db: Db, id: number): Promise<{ job: JobData; createdBy: number | null } | null> {
  const [row] = await db.query<Row>(`select ${COLUMNS} from job where id = $1`, [id]);
  return row ? { job: toJob(row), createdBy: row.created_by } : null;
}

/** Der Auftrag, wie ihn diese Person sehen darf. Der Betrieb sieht fremde Aufträge ohne Ergebnis: darin stehen Dateien und Meldungen zu Teilen. */
export function jobFor(actor: Actor, { job, createdBy }: { job: JobData; createdBy: number | null }): JobData | null {
  if (createdBy === actor.id) return job;
  if (!actor.can('system.operate')) return null;
  const { result: _, error, ...rest } = job;
  return { ...rest, ...(error && { error: actor.visibleAreas === 'all' ? error : { de: 'Der Auftrag ist fehlgeschlagen.', en: 'The job failed.' } }) };
}

/** Stellt einen Auftrag ein. Innerhalb einer Transaktion startet er erst, wenn sie abgeschlossen ist. */
export async function enqueue(db: Db, kind: string, payload: unknown, o: { createdBy?: number; priority?: number; runAfter?: Date } = {}): Promise<JobData> {
  const [row] = await db.query<Row>(`insert into job (kind, payload, priority, created_by, run_after) values ($1, $2::jsonb, $3, $4, coalesce($5::timestamptz, now())) returning ${COLUMNS}`,
    [kind, JSON.stringify(payload ?? {}), o.priority ?? 0, o.createdBy ?? null, o.runAfter?.toISOString() ?? null]);
  return toJob(row!);
}

export const handlers: Handlers = {
  async jobGet(ctx, { id }) {
    const hit = await readJob(ctx.db, id), job = hit && jobFor(ctx.actor, hit);
    if (!job) throw new ProblemError('not_found');
    return job;
  },
};

export interface RunnerOptions {
  db: Db; files: FileStore; uploads: UploadStore; jobs: JobHandlers;
  /** Aufträge gleichzeitig in diesem Prozess */
  parallel?: number;
  /** Ohne Lebenszeichen gilt ein Auftrag nach dieser Zeit als abgestürzt und startet neu */
  staleMs?: number;
  attempts?: number;
  onError?: (error: unknown, job: { id: number; kind: string }) => void;
}

/** Holt wartende Aufträge ab. Mehrere Prozesse dürfen gleichzeitig laufen, jeder Auftrag läuft nur einmal. */
export function createRunner({ db, files, uploads, jobs, parallel = 1, staleMs = 60_000, attempts = 3, onError = () => {} }: RunnerOptions) {
  const kinds = Object.keys(jobs), active = new Set<Promise<void>>();
  let stopped = false, timer: ReturnType<typeof setTimeout> | undefined, checking = false, again = false;

  const claim = async () => (await db.query<{ id: number; kind: string; payload: unknown; attempts: number; created_by: number | null }>(
    `update job set state = 'running', attempts = attempts + 1, locked_at = now(), progress = 0, step = null where id = (
       select id from job where kind = any($1::text[]) and ((state = 'waiting' and run_after <= now()) or (state = 'running' and locked_at < now() - make_interval(secs => $2::float8)))
       order by priority desc, id limit 1 for update skip locked) returning id, kind, payload, attempts, created_by`, [kinds, staleMs / 1000]))[0];

  const execute = async (job: NonNullable<Awaited<ReturnType<typeof claim>>>) => {
    // Nur der Lauf mit der aktuellen Versuchszahl darf noch schreiben. So stört ein verspäteter Vorgänger nicht.
    const own = `id = $1 and state = 'running' and attempts = ${Number(job.attempts)}`;
    let beat: ReturnType<typeof setTimeout> | undefined, over = false;
    const alive = () => { beat = setTimeout(() => { db.query(`update job set locked_at = now() where ${own}`, [job.id]).catch(e => onError(e, job)).finally(() => { if (!over) alive(); }); }, staleMs / 3); };
    try {
      if (job.attempts > attempts) throw new ProblemError('internal', { text: { de: 'Der Auftrag ist mehrmals abgebrochen und wurde beendet.', en: 'The job was interrupted several times and has been stopped.' } });
      alive();
      const result = await jobs[job.kind]!({
        db, files, uploads, jobId: job.id, createdBy: job.created_by, now: new Date(),
        progress: async (share, step) => { await db.query(`update job set progress = $2, step = $3, locked_at = now() where ${own}`, [job.id, Math.min(1, Math.max(0, share)), step ?? null]); },
      }, job.payload);
      await db.query(`update job set state = 'done', progress = 1, step = null, result = $2::jsonb, finished_at = now(), locked_at = null where ${own}`, [job.id, JSON.stringify(result ?? null)]);
    } catch (error) {
      onError(error, job);
      const problem = toProblemError(error);
      // Ist nur die Datenbank oder ein Dienst kurz weg, lohnt ein neuer Versuch. Alles andere bleibt auch beim zweiten Mal falsch.
      const retry = problem.code === 'unavailable' && job.attempts < attempts;
      await (retry ? db.query(`update job set state = 'waiting', locked_at = null, run_after = now() + make_interval(secs => ${5 * Number(job.attempts)}) where ${own}`, [job.id])
        : db.query(`update job set state = 'failed', error = $2::jsonb, finished_at = now(), locked_at = null where ${own}`, [job.id, JSON.stringify(problem.text)])).catch(e => onError(e, job));
    } finally { over = true; clearTimeout(beat); }
  };

  const check = async (): Promise<void> => {
    if (stopped || !kinds.length) return;
    if (checking) { again = true; return; }
    checking = true;
    try {
      do {
        again = false;
        while (!stopped && active.size < parallel) {
          const job = await claim();
          if (!job) break;
          const run: Promise<void> = execute(job).finally(() => { active.delete(run); void check(); });
          active.add(run);
        }
      } while (again && !stopped);
    } catch (error) { onError(error, { id: 0, kind: 'abholen' }); }
    finally { checking = false; }
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(() => { void check(); }, 5000);   // fängt später fällige und abgestürzte Aufträge
  };

  return {
    /** Sofort nachsehen, zum Beispiel nach einer Meldung auf `plm_job` */
    wake: (): void => { void check(); },
    async stop(): Promise<void> { stopped = true; clearTimeout(timer); await Promise.allSettled([...active]); },
  };
}
export type Runner = ReturnType<typeof createRunner>;
