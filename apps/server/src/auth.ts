// Wer ruft? `accounts.ts` für den Betrieb, `devAuth` zum Entwickeln, Testen und Vorführen.
import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { ProblemError } from '@plm/core';
import type { Db } from '@plm/core/runtime';

export interface Auth {
  /** `watch`: nur nachsehen, ob die Anmeldung noch gilt. Das zählt nicht als Benutzung. */
  userId(request: FastifyRequest, watch?: boolean): Promise<number | null>;
  register(server: FastifyInstance): void;
  close?(): Promise<void>;
}

export const readCookie = (request: FastifyRequest, name: string): string | undefined => request.headers.cookie?.split(';').map(c => c.trim()).find(c => c.startsWith(`${name}=`))?.slice(name.length + 1);
/** Text mit Unterschrift. So kommt er aus einem Cookie nur unverändert zurück. */
export function createSigner(secret: string) {
  const mark = (text: string) => createHmac('sha256', secret).update(text).digest('base64url');
  return {
    write: (text: string) => `${text}~${mark(text)}`,
    read(value: string | undefined): string | null { const [text = '', given = ''] = (value ?? '').split('~'), wanted = mark(text); return given.length === wanted.length && timingSafeEqual(Buffer.from(given), Buffer.from(wanted)) ? text : null; },
  };
}

const COOKIE = 'plm_session', DAYS = 30;
/**
 * Anmeldung nur für Entwicklung, Tests und Vorführung: Person aus einer Liste wählen, ohne Kennwort.
 * Im Betrieb nur mit PLM_DEV_LOGIN=1, siehe `main.ts`.
 */
export function devAuth(db: Db, secret: string = randomBytes(32).toString('hex')): Auth {
  const signer = createSigner(secret);
  const read = (request: FastifyRequest): number | null => { const [id, until] = (signer.read(readCookie(request, COOKIE)) ?? '').split('.').map(Number); return id && until && until > Date.now() ? id : null; };
  const cookie = (value: string, seconds: number) => `${COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}`;
  return {
    userId: async request => read(request),
    register(server) {
      server.get('/auth/session', async request => ({ mode: 'choose', userId: read(request) }));
      server.get('/auth/users', async () => db.query(`select u.id, u.display_name as name, coalesce(array_agg(distinct a.role_key) filter (where a.role_key is not null), '{}') as roles from app_user u left join role_assignment a on a.user_id = u.id where u.active group by u.id order by u.id limit 100`));
      server.post<{ Body: { userId?: unknown } }>('/auth/login', async (request, reply) => {
        const id = Number(request.body?.userId), [user] = Number.isInteger(id) ? await db.query('update app_user set last_login_at = now() where id = $1 and active returning id', [id]) : [];
        if (!user) throw new ProblemError('unauthenticated');
        reply.header('set-cookie', cookie(signer.write(`${id}.${Date.now() + DAYS * 86_400_000}`), DAYS * 86_400));
        return { userId: id };
      });
      server.post('/auth/logout', async (_, reply) => { reply.header('set-cookie', cookie('', 0)); return {}; });
    },
  };
}
