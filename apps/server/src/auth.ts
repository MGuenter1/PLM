import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ProblemError } from '@plm/core';
import type { Db } from '@plm/core/runtime';

/** Wer ruft? AP14 setzt hier die Anmeldung über OpenID Connect und Zugangsschlüssel ein. */
export interface Auth { userId(request: FastifyRequest): number | null; register(server: FastifyInstance): void }

const COOKIE = 'plm_session', DAYS = 30;
const cookieOf = (request: FastifyRequest) => request.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(`${COOKIE}=`))?.slice(COOKIE.length + 1);

/**
 * Anmeldung nur für Entwicklung, Tests und Vorführung: Person aus einer Liste wählen, ohne Kennwort.
 * Außerhalb davon startet der Server damit nicht, siehe `main.ts`.
 */
export function devAuth(db: Db, secret: string = randomBytes(32).toString('hex')): Auth {
  const sign = (text: string) => createHmac('sha256', secret).update(text).digest('base64url');
  const read = (request: FastifyRequest): number | null => {
    const [text = '', mark = ''] = (cookieOf(request) ?? '').split('~'), wanted = sign(text);
    if (mark.length !== wanted.length || !timingSafeEqual(Buffer.from(mark), Buffer.from(wanted))) return null;
    const [id, until] = text.split('.').map(Number);
    return id && until && until > Date.now() ? id : null;
  };
  const cookie = (value: string, seconds: number) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
  return {
    userId: read,
    register(server) {
      server.get('/auth/session', async request => ({ mode: 'choose', userId: read(request) }));
      server.get('/auth/users', async () => db.query(`select u.id, u.display_name as name, coalesce(array_agg(distinct a.role_key) filter (where a.role_key is not null), '{}') as roles from app_user u left join role_assignment a on a.user_id = u.id where u.active group by u.id order by u.id limit 100`));
      server.post<{ Body: { userId?: unknown } }>('/auth/login', async (request, reply) => {
        const id = Number(request.body?.userId), [user] = Number.isInteger(id) ? await db.query('update app_user set last_login_at = now() where id = $1 and active returning id', [id]) : [];
        if (!user) throw new ProblemError('unauthenticated');
        const text = `${id}.${Date.now() + DAYS * 86_400_000}`;
        reply.header('set-cookie', cookie(`${text}~${sign(text)}`, DAYS * 86_400));
        return { userId: id };
      });
      server.post('/auth/logout', async (_, reply) => { reply.header('set-cookie', cookie('', 0)); return {}; });
    },
  };
}
