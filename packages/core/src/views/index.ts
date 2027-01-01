// AP9 Gespeicherte Ansichten: Filter, Spalten und Sortierung unter einem Namen, für sich selbst oder geteilt
import type { Output } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx, Handlers } from '../runtime.ts';

type View = Output<'viewSave'>;
interface Row { id: number; name: string; target: View['target']; definition: unknown; shared: View['shared']; areaId: number | null; ownerId: number; version: number }
const COLUMNS = 'id, name, target, definition, shared, area_id as "areaId", owner_id as "ownerId", version', MAX_NAME = 80, MAX_DEFINITION = 20_000;
const toView = ({ areaId, ...row }: Row): View => ({ ...row, ...(areaId !== null && { areaId }) });
const invalid = (path: string, code: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code, message: { de, en } }] });
const visible = (ctx: Ctx, v: Row) => v.ownerId === ctx.actor.id || v.shared === 'all' || (v.shared === 'area' && v.areaId !== null && canSee(ctx.actor, v.areaId));

/** Nur die eigene Ansicht lässt sich ändern. Fremde und nicht vorhandene klingen gleich. */
async function open(ctx: Ctx, id: number): Promise<Row> {
  const [row] = await ctx.db.query<Row>(`select ${COLUMNS} from saved_view where id = $1 for update`, [id]);
  if (!row || !visible(ctx, row)) throw new ProblemError('not_found');
  return row;
}

export const handlers: Handlers = {
  viewList: async (ctx, { target }) => (await ctx.db.query<Row>(`select ${COLUMNS} from saved_view where target = $1 and (owner_id = $2 or shared <> 'private') order by lower(name), id`, [target, ctx.actor.id])).filter(v => visible(ctx, v)).map(toView),

  async viewSave(ctx, { body }) {
    const { db, actor } = ctx, name = body.name.trim(), definition = JSON.stringify(body.definition ?? null), areaId = body.shared === 'area' ? body.areaId : undefined;
    if (!name) throw invalid('name', 'required', 'Bitte einen Namen eingeben.', 'Please enter a name.');
    if (name.length > MAX_NAME) throw invalid('name', 'max_length', `Höchstens ${MAX_NAME} Zeichen.`, `At most ${MAX_NAME} characters.`);
    if (definition.length > MAX_DEFINITION) throw new ProblemError('too_large');
    if (body.shared === 'area' && (areaId === undefined || !canSee(actor, areaId))) throw invalid('areaId', 'required', 'Bitte einen Bereich wählen.', 'Please choose an area.');
    // Was andere sehen, darf anlegen, wer auch Bauteile ändern darf
    if (body.shared !== 'private') demand(actor, 'part.edit', areaId);
    const entry = { actorId: actor.id, requestId: ctx.requestId, objectType: 'view', after: { name, target: body.target, shared: body.shared } };
    if (body.id === undefined) {
      const [made] = await db.query<Row>(`insert into saved_view (owner_id, name, target, definition, shared, area_id) values ($1, $2, $3, $4::jsonb, $5, $6) returning ${COLUMNS}`, [actor.id, name, body.target, definition, body.shared, areaId ?? null]);
      await record(db, { ...entry, objectId: made!.id, action: 'created' });
      return toView(made!);
    }
    const old = await open(ctx, body.id);
    if (old.ownerId !== actor.id) throw new ProblemError('forbidden', { text: { de: 'Diese Ansicht gehört jemand anderem. Speichere sie unter einem eigenen Namen.', en: 'This view belongs to someone else. Save it under your own name.' } });
    if (old.version !== body.version) throw new ProblemError('conflict', { current: toView(old) });
    const [row] = await db.query<Row>(`update saved_view set name = $2, target = $3, definition = $4::jsonb, shared = $5, area_id = $6, version = version + 1 where id = $1 returning ${COLUMNS}`, [body.id, name, body.target, definition, body.shared, areaId ?? null]);
    await record(db, { ...entry, objectId: body.id, action: 'changed', before: { name: old.name, target: old.target, shared: old.shared } });
    return toView(row!);
  },

  /** Die eigene Ansicht, geteilte räumt auch die Verwaltung auf */
  async viewDelete(ctx, { id }) {
    const old = await open(ctx, id);
    if (old.ownerId !== ctx.actor.id) demand(ctx.actor, 'config.manage');
    await ctx.db.query('delete from saved_view where id = $1', [id]);
    await record(ctx.db, { actorId: ctx.actor.id, requestId: ctx.requestId, objectType: 'view', objectId: id, action: 'deleted', before: toView(old) });
    return {};
  },
};
