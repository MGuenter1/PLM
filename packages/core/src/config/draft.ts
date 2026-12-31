// Entwurf, Probelauf, Veröffentlichen, Zurücknehmen. Es gibt höchstens einen Entwurf, alle in der Administration arbeiten gemeinsam daran.
import { Value } from '@sinclair/typebox/value';
import { ConfigSnapshot, type ConfigCheck, type Output } from '@plm/contracts';
import { demand } from '../access/actor.ts';
import { enqueue } from '../jobs/runner.ts';
import { rebuildUnique } from '../parts/unique.ts';
import { ProblemError, StaleConfig } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx, Db, Handlers } from '../runtime.ts';
import { compareSnapshots, completeSnapshot, type ConfigChange } from './compare.ts';
import { dryRun } from './dry-run.ts';
import { convertValues } from './publish.ts';
import { readSnapshot, writeSnapshot, type Snapshot } from './snapshot.ts';

interface Draft { id: number; version: number; base: number | null; snapshot: Snapshot; check_report: (ConfigCheck & { version: number }) | null }
interface ReleaseRow { id: number; state: 'draft' | 'published'; note: string; published_at: string | null; published_by: number | null }
type Release = Output<'draftPublish'>;

/** Die Konfiguration gilt überall, ein Recht nur in einem Bereich reicht deshalb nicht. */
const demandAll = (ctx: Ctx) => demand(ctx.actor, 'config.manage', null);
const readDraft = async (db: Db, lock = false): Promise<Draft | undefined> => (await db.query<Draft>(`select id, version, base, snapshot, check_report from config_release where state = 'draft'${lock ? ' for update' : ''}`))[0];
const liveOf = ({ config }: Ctx): Snapshot => { const { release: _r, areas: _a, roles: _o, me: _m, ...snapshot } = config; return snapshot; };
const toRelease = (r: ReleaseRow): Release => ({ id: r.id, state: r.state, note: r.note, ...(r.published_at !== null && { publishedAt: r.published_at }), ...(r.published_by !== null && { publishedBy: r.published_by }) });
const summary = (changes: ConfigChange[]) => Object.fromEntries((['added', 'changed', 'retired'] as const).map(action => [action, changes.filter(c => c.action === action).map(c => `${c.kind} ${c.key}`)]));
const NO_DRAFT = { de: 'Es gibt gerade keinen Entwurf. Vielleicht wurde er schon veröffentlicht oder verworfen.', en: 'There is no draft at the moment. It may have been published or discarded.' };
/** Ohne die Zahlen: Ein Teil mehr oder weniger ist kein neuer Befund */
const findingId = (f: ConfigCheck['findings'][number]) => `${f.severity} ${f.code} ${f.attributeKey ?? ''} ${f.classKey ?? ''}${f.attributeKey || f.classKey ? '' : ` ${f.message.de}`}`;

const current = (d: Draft, live: number) => ({ base: d.base ?? live, version: d.version, snapshot: d.snapshot });
const saved = (ctx: Ctx, id: number, action: string, changes: ConfigChange[], note?: string) => record(ctx.db, { actorId: ctx.actor.id, objectType: 'config', objectId: id, action, after: summary(changes), requestId: ctx.requestId, ...(note && { note }) });

async function createDraft(ctx: Ctx, snapshot: Snapshot): Promise<number> {
  const [row] = await ctx.db.query<{ id: number }>("insert into config_release (state, base, snapshot, created_by) values ('draft', $1, $2::jsonb, $3) on conflict do nothing returning id", [ctx.config.release || null, JSON.stringify(snapshot), ctx.actor.id]);
  if (row) return row.id;
  throw new ProblemError('conflict', { text: { de: 'Es gibt schon einen Entwurf. Bitte ihn zuerst veröffentlichen oder verwerfen.', en: 'There already is a draft. Please publish or discard it first.' }, current: current((await readDraft(ctx.db))!, ctx.config.release) });
}

export const handlers: Handlers = {
  /** Ohne Entwurf kommt der gültige Stand mit Version 0. Der erste Entwurf entsteht beim ersten Speichern. */
  async draftGet(ctx) {
    demandAll(ctx);
    const draft = await readDraft(ctx.db);
    return draft ? current(draft, ctx.config.release) : { base: ctx.config.release, version: 0, snapshot: liveOf(ctx) };
  },
  /** Speichert auch Unfertiges. Ob alles passt, sagt der Probelauf. */
  async draftPut(ctx, { body }) {
    demandAll(ctx);
    const live = liveOf(ctx), snapshot = completeSnapshot(Value.Clean(ConfigSnapshot, structuredCopy(body.snapshot)) as Snapshot, live);
    if (body.version === 0) { const id = await createDraft(ctx, snapshot); await saved(ctx, id, 'draft_created', compareSnapshots(live, snapshot)); return { version: 1 }; }
    const draft = await readDraft(ctx.db, true);
    if (!draft) throw new ProblemError('not_found', { text: NO_DRAFT });
    if (draft.version !== body.version) throw new ProblemError('conflict', { current: current(draft, ctx.config.release) });
    const changes = compareSnapshots(draft.snapshot, snapshot);
    if (!changes.length) return { version: draft.version };
    await ctx.db.query('update config_release set snapshot = $2::jsonb, version = version + 1, check_report = null where id = $1', [draft.id, JSON.stringify(snapshot)]);
    await saved(ctx, draft.id, 'draft_saved', changes);
    return { version: draft.version + 1 };
  },
  async draftDiscard(ctx) {
    demandAll(ctx);
    const draft = await readDraft(ctx.db, true);
    if (!draft) return {};
    // Der verworfene Stand bleibt im Protokoll, falls es ein Versehen war
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'config', objectId: draft.id, action: 'draft_discarded', before: draft.snapshot, requestId: ctx.requestId });
    await ctx.db.query('delete from config_release where id = $1', [draft.id]);
    return {};
  },
  async draftCheck(ctx) {
    demandAll(ctx);
    const draft = await readDraft(ctx.db);
    if (!draft) throw new ProblemError('not_found', { text: NO_DRAFT });
    const { report } = await dryRun(ctx.db, liveOf(ctx), draft.snapshot, ctx.actor, ctx.config.roles.map(r => r.key));
    // Merkt sich, was gezeigt wurde. Beim Veröffentlichen darf kein neuer Hinweis dazukommen.
    await ctx.db.query('update config_release set check_report = $3::jsonb where id = $1 and version = $2', [draft.id, draft.version, JSON.stringify({ ...report, version: draft.version })]);
    return report;
  },
  async draftPublish(ctx, { body }) {
    demandAll(ctx);
    const { db } = ctx, draft = await readDraft(db, true), live = liveOf(ctx);
    if (!draft) throw new ProblemError('not_found', { text: NO_DRAFT });
    if (draft.version !== body.version) throw new ProblemError('conflict', { current: current(draft, ctx.config.release) });
    const { report, changes, conversions, recompute, unique } = await dryRun(db, live, draft.snapshot, ctx.actor, ctx.config.roles.map(r => r.key));
    if (!changes.length) throw new ProblemError('validation', { text: { de: 'Der Entwurf unterscheidet sich nicht vom gültigen Stand.', en: 'The draft does not differ from the published version.' } });
    const shown = new Set((draft.check_report?.version === draft.version ? draft.check_report.findings : []).map(findingId));
    if (!report.ok) throw new ProblemError('checks_failed', { text: { de: 'Der Entwurf enthält noch Fehler. Der Probelauf zeigt, was zu tun ist.', en: 'The draft still contains errors. The dry run shows what to do.' }, current: report });
    if (report.findings.some(f => !shown.has(findingId(f)))) throw new ProblemError('checks_failed', { text: { de: 'Dieser Entwurf wirkt sich auf vorhandene Daten aus. Bitte zuerst den Probelauf ansehen.', en: 'This draft affects existing data. Please look at the dry run first.' }, current: report });

    // Ab hier wartet jeder schreibende Aufruf, bis der neue Stand gilt. Läuft gerade etwas Großes, lieber später als alle anhalten.
    await db.query("select set_config('lock_timeout', '5s', true)");
    try { await db.query('select pg_advisory_xact_lock(7462)'); }
    catch (error) { if ((error as { code?: string }).code === '55P03') throw new ProblemError('unavailable', { text: { de: 'Gerade läuft eine große Änderung an den Daten. Bitte in einer Minute erneut veröffentlichen.', en: 'A large change is running at the moment. Please publish again in a minute.' }, cause: error }); throw error; }
    await db.query("select set_config('lock_timeout', '0', true)");
    const [now] = await db.query<{ id: number | null }>("select max(id) as id from config_release where state = 'published'");
    if ((now?.id ?? 0) !== ctx.config.release) throw new StaleConfig();
    if (draft.base !== null && draft.base !== ctx.config.release) throw new ProblemError('conflict', { text: { de: 'Inzwischen gilt ein anderer Stand als der, auf dem dieser Entwurf beruht. Bitte den Entwurf als Datei sichern, verwerfen und neu einlesen.', en: 'Another version than the one this draft is based on is valid by now. Please export the draft, discard it and import it again.' }, current: current(draft, ctx.config.release) });

    await writeSnapshot(db, draft.snapshot);
    const converted = await convertValues(db, conversions, { actorId: ctx.actor.id, requestId: ctx.requestId, note: `Konfiguration ${draft.id}` });
    await rebuildUnique(db, unique);
    // Gespeichert wird, was jetzt in den Tabellen steht: genau das liefert ein späteres Zurücknehmen
    const [row] = await db.query<ReleaseRow>("update config_release set state = 'published', note = $2, snapshot = $3::jsonb, check_report = $4::jsonb, published_by = $5, published_at = now() where id = $1 returning id, state, note, published_at, published_by",
      [draft.id, body.note.trim(), JSON.stringify(await readSnapshot(db)), JSON.stringify(report), ctx.actor.id]);
    await record(db, { actorId: ctx.actor.id, objectType: 'config', objectId: draft.id, action: 'config_published', after: { changes, converted }, requestId: ctx.requestId, ...(body.note.trim() && { note: body.note.trim() }) });
    if (recompute.length) await enqueue(db, 'config.recompute', { classes: recompute, note: `Konfiguration ${draft.id}` }, { createdBy: ctx.actor.id, priority: 10 });
    return toRelease(row!);
  },
  async configReleases(ctx) {
    demandAll(ctx);
    return (await ctx.db.query<ReleaseRow>('select id, state, note, published_at, published_by from config_release order by id desc')).map(toRelease);
  },
  /** Legt einen früheren Stand als Entwurf an. Gültig wird er erst nach Probelauf und Veröffentlichen, wie jede andere Änderung. */
  async configRestore(ctx, { id }) {
    demandAll(ctx);
    const [old] = await ctx.db.query<{ snapshot: unknown }>("select snapshot from config_release where id = $1 and state = 'published'", [id]);
    if (!old || !Value.Check(ConfigSnapshot, old.snapshot)) throw new ProblemError('not_found', { text: { de: 'Diesen Stand gibt es nicht.', en: 'This version does not exist.' } });
    const live = liveOf(ctx), snapshot = completeSnapshot(old.snapshot as Snapshot, live), draft = await createDraft(ctx, snapshot);
    await saved(ctx, draft, 'draft_restored', compareSnapshots(live, snapshot), `Konfiguration ${id}`);
    return { version: 1 };
  },
};
/** `Value.Clean` ändert die Eingabe, die gehört aber dem Aufrufer */
const structuredCopy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
