// Kommentare am Bauteil. Antworten hängen immer am ersten Kommentar, erledigt ist ein ganzes Gespräch.
import type { Input, Output } from '@plm/contracts';
import { canSee, demand } from '../access/actor.ts';
import { ProblemError } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx } from '../runtime.ts';
import { excerpt, notify } from './notify.ts';

type Comment = Output<'commentCreate'>;
interface Row { id: number; partId: number; revisionId: number | null; parentId: number | null; body: string; anchor: Comment['anchor'] | null; authorId: number; createdAt: string; resolvedAt: string | null }
const COLUMNS = 'id, part_id as "partId", revision_id as "revisionId", parent_id as "parentId", body, anchor, author_id as "authorId", created_at as "createdAt", resolved_at as "resolvedAt"', MAX = 10_000;
const toComment = ({ revisionId, parentId, anchor, resolvedAt, ...row }: Row): Comment => ({ ...row, ...(revisionId !== null && { revisionId }), ...(parentId !== null && { parentId }), ...(anchor && { anchor }), ...(resolvedAt !== null && { resolvedAt }) });
const invalid = (path: string, code: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code, message: { de, en } }] });

async function areaOf(ctx: Ctx, partId: number): Promise<number> {
  const [part] = await ctx.db.query<{ area: number }>('select area_id as area from part where id = $1', [partId]);
  if (!part || !canSee(ctx.actor, part.area)) throw new ProblemError('not_found');
  return part.area;
}

export async function listComments(ctx: Ctx, { id }: Input<'commentList'>): Promise<Output<'commentList'>> {
  await areaOf(ctx, id);
  return (await ctx.db.query<Row>(`select ${COLUMNS} from comment where part_id = $1 order by id`, [id])).map(toComment);
}

export async function createComment(ctx: Ctx, { id, body }: Input<'commentCreate'>): Promise<Comment> {
  const { db, actor } = ctx, text = body.body.trim();
  demand(actor, 'comment', await areaOf(ctx, id));
  if (!text) throw invalid('body', 'required', 'Bitte einen Text eingeben.', 'Please enter a text.');
  if (text.length > MAX) throw invalid('body', 'max_length', `Höchstens ${MAX} Zeichen.`, `At most ${MAX} characters.`);
  if (body.revisionId !== undefined && !(await db.query('select 1 from part_revision where id = $1 and part_id = $2', [body.revisionId, id])).length) throw invalid('revisionId', 'not_found', 'Diese Revision gehört nicht zum Bauteil.', 'This revision does not belong to the part.');
  // Ein Punkt am Modell muss zu einem Stand gehören, den diese Person sehen darf
  if (body.anchor && !(await db.query<{ area: number }>('select d.area_id as area from design_revision dr join design d on d.id = dr.design_id where dr.id = $1', [body.anchor.designRevisionId])).some(d => canSee(actor, d.area))) throw invalid('anchor', 'not_found', 'Diesen Modellstand gibt es nicht.', 'This model version does not exist.');
  let parent: number | null = null;
  if (body.parentId !== undefined) {
    const [first] = await db.query<{ id: number }>('select coalesce(parent_id, id) as id from comment where id = $1 and part_id = $2', [body.parentId, id]);
    if (!first) throw invalid('parentId', 'not_found', 'Diesen Kommentar gibt es nicht mehr.', 'This comment no longer exists.');
    parent = first.id;
    // Wer auf Erledigtes antwortet, öffnet das Gespräch wieder
    await db.query('update comment set resolved_at = null where id = $1', [parent]);
  }
  const [row] = await db.query<Row>(`insert into comment (part_id, revision_id, parent_id, body, anchor, author_id) values ($1, $2, $3, $4, $5::jsonb, $6) returning ${COLUMNS}`, [id, body.revisionId ?? null, parent, text, body.anchor ? JSON.stringify(body.anchor) : null, actor.id]);
  await record(db, { actorId: actor.id, requestId: ctx.requestId, objectType: 'comment', objectId: row!.id, partId: id, action: 'created', after: { body: text, ...(parent !== null && { parentId: parent }) } });
  await tell(ctx, row!, text);
  return toComment(row!);
}

/** Erfahren sollen es alle, die das Teil beobachten, im Gespräch stehen oder an der neuesten Revision arbeiten. */
async function tell(ctx: Ctx, { id, partId, parentId }: Row, text: string): Promise<void> {
  const [part] = await ctx.db.query<{ number: string; name: string; area: number; to: number[] }>(
    `select p.number, r.name, p.area_id as area, array(select r.created_by union select user_id from subscription where part_id = p.id union select author_id from comment where id = $2 or parent_id = $2) as to from part p join part_revision r on r.id = p.latest_revision_id where p.id = $1`, [partId, parentId]);
  const who = ctx.config.me.displayName, said = excerpt(text);
  await notify(ctx, [{ kind: 'comment', partId, commentId: id, areaId: part!.area, to: part!.to, text: { de: `${who} zu ${part!.number} ${part!.name}: „${said}“`, en: `${who} on ${part!.number} ${part!.name}: “${said}”` } }]);
}

export async function resolveComment(ctx: Ctx, { id }: Input<'commentResolve'>): Promise<Comment> {
  const { db, actor } = ctx, [found] = await db.query<Row>(`select ${COLUMNS} from comment where id = (select coalesce(parent_id, id) from comment where id = $1) for update`, [id]);
  if (!found) throw new ProblemError('not_found');
  demand(actor, 'comment', await areaOf(ctx, found.partId));
  if (found.resolvedAt !== null) return toComment(found);
  const [row] = await db.query<Row>(`update comment set resolved_at = now() where id = $1 returning ${COLUMNS}`, [found.id]);
  await record(db, { actorId: actor.id, requestId: ctx.requestId, objectType: 'comment', objectId: found.id, partId: found.partId, action: 'resolved' });
  return toComment(row!);
}
