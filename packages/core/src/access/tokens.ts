// Zugangsschlüssel für Skripte und andere Systeme. Ein Schlüssel handelt als seine Person und mit genau deren Rechten. Freigeben kann er nicht, dafür fehlt ihm der frische Nachweis.
import { ProblemError } from '../problem.ts';
import { record } from '../record.ts';
import type { Handlers } from '../runtime.ts';
import { hashSecret, randomSecret } from '../secret.ts';
import { demand } from './actor.ts';

export const TOKEN_PREFIX = 'plmt_';
const COLUMNS = 'id, name, user_id as "userId", expires_at as "expiresAt", last_used_at as "lastUsedAt", created_at as "createdAt"';
type Row = { id: number; name: string; userId: number; createdAt: string; expiresAt?: string; lastUsedAt?: string };
const clean = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as Row;

export const handlers: Handlers = {
  async tokenList(ctx) { demand(ctx.actor, 'user.manage', null); return (await ctx.db.query(`select ${COLUMNS} from api_token where revoked_at is null order by id desc`)).map(clean); },
  async tokenCreate(ctx, { body }) {
    demand(ctx.actor, 'user.manage', null);
    const wrong = (path: string, code: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code, message: { de, en } }] }), name = body.name.trim().slice(0, 200);
    if (!name) throw wrong('name', 'required', 'Bitte angeben, wofür der Zugang ist.', 'Please say what the access is for.');
    if (!(await ctx.db.query('select 1 from app_user where id = $1 and active', [body.userId])).length) throw wrong('userId', 'unknown', 'Diese Person gibt es nicht, oder sie ist gesperrt.', 'This person does not exist or is deactivated.');
    const until = body.expiresAt === undefined ? null : Date.parse(body.expiresAt);
    if (until !== null && !(until > ctx.now.getTime())) throw wrong('expiresAt', 'min', 'Das Ende muss in der Zukunft liegen.', 'The end must be in the future.');
    const secret = randomSecret(TOKEN_PREFIX), [row] = await ctx.db.query(`insert into api_token (user_id, name, token_hash, expires_at, created_by) values ($1, $2, $3, $4::timestamptz, $5) returning ${COLUMNS}`, [body.userId, name, await hashSecret(secret), until === null ? null : new Date(until).toISOString(), ctx.actor.id]), token = clean(row!);
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'token', objectId: token.id, action: 'created', after: { name, userId: body.userId, expiresAt: token.expiresAt ?? null }, requestId: ctx.requestId });
    return { token, secret };
  },
  async tokenRevoke(ctx, { id }) {
    demand(ctx.actor, 'user.manage', null);
    const [row] = await ctx.db.query<{ name: string; user_id: number }>('update api_token set revoked_at = now() where id = $1 and revoked_at is null returning name, user_id', [id]);
    if (!row) throw new ProblemError('not_found');
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'token', objectId: id, action: 'revoked', before: { name: row.name, userId: row.user_id }, requestId: ctx.requestId });
    return {};
  },
};
