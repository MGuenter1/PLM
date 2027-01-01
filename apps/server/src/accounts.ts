// Anmeldung im Betrieb: eigene Konten mit Kennwort, Firmenkonto über OpenID Connect und Zugangsschlüssel für Programme.
import { createHash } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { createProof, hashSecret, personFor, ProblemError, randomSecret, readInvite, setPassword, TOKEN_PREFIX, type GroupRoles } from '@plm/core';
import type { Db } from '@plm/core/runtime';
import { createSigner, readCookie, type Auth } from './auth.ts';
import { createLimit } from './limits.ts';
import type { Company } from './oidc.ts';
import { checkPassword, demandGood, hashPassword } from './password.ts';

export interface AccountOptions {
  db: Db;
  /** unterschreibt den kurzen Merker auf dem Weg zum Firmenkonto */
  secret: string;
  /** Adresse, unter der Browser den Server erreichen. Mit https gibt es nur sichere Cookies. */
  publicUrl: string;
  /** Anmeldung mit E-Mail-Adresse und Kennwort, sonst nur mit dem Firmenkonto */
  local?: boolean;
  company?: Company | undefined; groupRoles?: GroupRoles;
  /** Nach der Anmeldung mit dem Firmenkonto: Person und Rollen gelten sofort */
  onPerson: () => Promise<void>;
  log?: (text: string, detail?: unknown) => void;
}

const IDLE_HOURS = 12, DAYS = 14, TOUCH_MS = 5 * 60_000, CACHE_MS = 30_000, FLOW_MINUTES = 10, FRESH_SECONDS = 30;
interface Known { userId: number; /** Sitzung, leer bei einem Zugangsschlüssel */ session?: number; expires: number; touched: number; read: number }
interface Flow { purpose: 'login' | 'confirm'; userId?: number; to: string; at: number; state: string; nonce: string; verifier: string }
/** Nur Adressen dieses Systems, sonst führte ein Link nach der Anmeldung auf eine fremde Seite */
export const safePath = (to: unknown): string => typeof to === 'string' && /^\/(?![/\\])[\w\-./?=&%~+:,]*$/.test(to) ? to : '/';
const textOf = (v: unknown, max = 400) => typeof v === 'string' ? v.slice(0, max) : '';

// Das Fenster für die erneute Anmeldung gibt den Nachweis an die Seite zurück, die es geöffnet hat, und schließt sich.
const DONE_SCRIPT = "const c=new BroadcastChannel('plm-nachweis');c.postMessage(location.hash.slice(1));history.replaceState(null,'','/auth/fertig');setTimeout(()=>{c.close();close()},200)";
const page = (title: string, text: string) => `<!doctype html><html lang="de"><meta charset="utf-8"><title>PLM</title><body style="font:16px system-ui;padding:40px"><h1>${title}</h1><p>${text.replace(/[&<>]/g, c => `&#${c.charCodeAt(0)};`)}</p>`;
const DONE_PAGE = `${page('Bestätigt', 'Dieses Fenster kann geschlossen werden.')}<script>${DONE_SCRIPT}</script>`;
const DONE_RULES = `default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${createHash('sha256').update(DONE_SCRIPT).digest('base64')}'; frame-ancestors 'none'`;

export async function accountAuth({ db, secret, publicUrl, local = true, company, groupRoles = {}, onPerson, log = () => {} }: AccountOptions): Promise<Auth> {
  const secure = publicUrl.startsWith('https:'), COOKIE = secure ? '__Host-plm' : 'plm_session', FLOW = secure ? '__Host-plm-weg' : 'plm_weg', NOTE = secure ? '__Host-plm-hinweis' : 'plm_hinweis', signer = createSigner(`${secret}|oidc`);
  const cookie = (name: string, value: string, seconds: number) => `${name}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${seconds}${secure ? '; Secure' : ''}`;
  // Falsche Kennwörter zählen je Adresse und Konto zusammen, dazu großzügiger für jedes allein: so sperrt ein Fremder niemanden schnell aus.
  const perPair = createLimit(8, 900), perUser = createLimit(60, 900), perPlace = createLimit(60, 900), perSecret = createLimit(30, 900);

  const cache = new Map<string, Known>(), forget = await db.listen('plm_session', () => cache.clear());
  async function find(token: string): Promise<Known | null> {
    const hash = await hashSecret(token), t = Date.now(), known = cache.get(hash);
    if (known && t - known.read < CACHE_MS && t < known.expires) return known;
    const program = token.startsWith(TOKEN_PREFIX);
    const [row] = program
      ? await db.query<{ user_id: number; expires_at: string | null; seen_at: string | null }>('select user_id, expires_at, last_used_at as seen_at from api_token where token_hash = $1 and revoked_at is null and (expires_at is null or expires_at > now())', [hash])
      : await db.query<{ id: number; user_id: number; expires_at: string; seen_at: string }>("select id, user_id, least(expires_at, seen_at + make_interval(hours => $2::int)) as expires_at, seen_at from session where token_hash = $1 and expires_at > now() and seen_at > now() - make_interval(hours => $2::int)", [hash, IDLE_HOURS]);
    if (!row) { cache.delete(hash); return null; }
    if (cache.size > 20_000) cache.clear();
    const fresh: Known = { userId: row.user_id, ...('id' in row && { session: row.id as number }), expires: row.expires_at ? Date.parse(row.expires_at) : Infinity, touched: row.seen_at ? Date.parse(row.seen_at) : 0, read: t };
    cache.set(hash, fresh);
    return fresh;
  }
  async function identify(request: FastifyRequest, watch = false): Promise<Known | null> {
    const header = request.headers.authorization, bearer = header?.startsWith('Bearer ') ? header.slice(7).trim() : undefined;
    // Ein mitgeschickter Schlüssel gilt allein. Ist er falsch, hilft kein Cookie weiter.
    const token = header !== undefined ? bearer?.startsWith(TOKEN_PREFIX) ? bearer : undefined : readCookie(request, COOKIE), known = token && !(header === undefined && token.startsWith(TOKEN_PREFIX)) ? await find(token) : null;
    if (known && !watch && Date.now() - known.touched > TOUCH_MS) {
      known.touched = Date.now();
      cache.delete(await hashSecret(token!));   // die neue Frist liest der nächste Aufruf
      await (known.session === undefined ? db.query('update api_token set last_used_at = now() where token_hash = $1', [await hashSecret(token!)]) : db.query('update session set seen_at = now() where id = $1', [known.session]));
    }
    return known;
  }
  const signedIn = async (request: FastifyRequest): Promise<Known & { session: number }> => { const known = await identify(request); if (known?.session === undefined) throw new ProblemError('unauthenticated'); return known as Known & { session: number }; };

  async function begin(reply: FastifyReply, userId: number, method: 'password' | 'oidc'): Promise<void> {
    const token = randomSecret();
    await db.query('insert into session (token_hash, user_id, method, expires_at) values ($1, $2, $3, now() + make_interval(days => $4::int))', [await hashSecret(token), userId, method, DAYS]);
    await db.query('update app_user set last_login_at = now() where id = $1', [userId]);
    reply.header('set-cookie', cookie(COOKIE, token, DAYS * 86_400));
  }
  /** Prüft ein Kennwort und bremst beim Raten. `null` = passt nicht. */
  async function prove(place: string, who: { email: string } | { userId: number }, password: string): Promise<number | null> {
    const [row] = await db.query<{ id: number; password_hash: string }>(`select u.id, a.password_hash from app_user u join account a on a.user_id = u.id where u.active and ${'email' in who ? 'lower(u.email) = $1' : 'u.id = $1'}`, ['email' in who ? who.email : who.userId]);
    const name = 'email' in who ? who.email : `#${who.userId}`, pair = `${place} ${name}`, limits = [[perPlace, place], [perUser, name], [perPair, pair]] as const;
    if (!limits.every(([limit, key]) => limit.take(key))) { log('Anmeldung gebremst, zu viele Fehlversuche', { place }); throw new ProblemError('too_many', { text: { de: 'Zu viele falsche Versuche. Bitte einige Minuten warten.', en: 'Too many failed attempts. Please wait a few minutes.' } }); }
    if (!await checkPassword(password, row?.password_hash)) { log('Anmeldung fehlgeschlagen', { place }); return null; }
    for (const [limit, key] of limits) limit.giveBack(key);
    return row!.id;
  }
  const demandLocal = () => { if (!local) throw new ProblemError('not_found'); };
  const guess = (request: FastifyRequest) => { if (!perSecret.take(request.ip)) throw new ProblemError('too_many'); };
  const wrongPassword = (de: string, en: string) => new ProblemError('validation', { text: { de, en }, fields: [{ path: 'password', code: 'wrong', message: { de, en } }] });
  /** Ein Fehler auf dem Weg über das Firmenkonto steht danach auf der Anmeldeseite, im Fenster für die Freigabe gleich dort. Der Text reist unterschrieben, nie in der Adresse. */
  const back = (reply: FastifyReply, error: unknown, confirm: boolean) => {
    if (!(error instanceof ProblemError)) log('FEHLER Firmenkonto', error);
    const text = error instanceof ProblemError ? error.text : { de: 'Die Anmeldung mit dem Firmenkonto hat nicht geklappt. Bitte erneut versuchen.', en: 'Signing in with the company account did not work. Please try again.' };
    if (confirm) return reply.headers({ 'set-cookie': cookie(FLOW, '', 0), 'content-type': 'text/html; charset=utf-8', 'content-security-policy': DONE_RULES }).send(page('Nicht bestätigt', `${text.de} Dieses Fenster kann geschlossen werden.`));
    return reply.header('set-cookie', [cookie(FLOW, '', 0), cookie(NOTE, signer.write(Buffer.from(JSON.stringify(text)).toString('base64url')), 60)]).redirect('/');
  };

  return {
    userId: async (request, watch) => (await identify(request, watch))?.userId ?? null,
    close: () => forget(),
    register(server: FastifyInstance) {
      // Nichts hier darf ein Zwischenspeicher behalten
      const plain = { onRequest: async (_: FastifyRequest, reply: FastifyReply) => { reply.header('cache-control', 'no-store'); }, bodyLimit: 10_000 };
      server.get('/auth/session', plain, async (request, reply) => {
        const note = signer.read(readCookie(request, NOTE));
        if (note !== null) reply.header('set-cookie', cookie(NOTE, '', 0));
        return { mode: 'account', userId: (await identify(request))?.userId ?? null, local, ...(company && { company: company.label }), ...(note !== null && { note: JSON.parse(Buffer.from(note, 'base64url').toString()) as object }) };
      });
      server.post<{ Body: { email?: unknown; password?: unknown } | null }>('/auth/login', plain, async (request, reply) => {
        demandLocal();
        const email = textOf(request.body?.email).trim().toLowerCase(), userId = await prove(request.ip, { email }, textOf(request.body?.password));
        if (userId === null) throw new ProblemError('unauthenticated', { text: { de: 'E-Mail-Adresse oder Kennwort stimmt nicht.', en: 'The email address or password is not correct.' } });
        await begin(reply, userId, 'password');
        return { userId };
      });
      server.post<{ Body: { everywhere?: unknown } | null }>('/auth/logout', plain, async (request, reply) => {
        const known = await identify(request, true);
        if (known?.session !== undefined) await db.query(request.body?.everywhere === true ? 'delete from session where user_id = $1' : 'delete from session where id = $1', [request.body?.everywhere === true ? known.userId : known.session]);
        cache.clear();
        reply.header('set-cookie', cookie(COOKIE, '', 0));
        return {};
      });
      // Erneute Anmeldung für eine Freigabe
      server.post<{ Body: { password?: unknown } | null }>('/auth/confirm', plain, async request => {
        demandLocal();
        const { userId } = await signedIn(request);
        if (await prove(request.ip, { userId }, textOf(request.body?.password)) === null) throw wrongPassword('Das Kennwort stimmt nicht.', 'The password is not correct.');
        return { token: await createProof(db, userId, 'password') };
      });
      server.get('/auth/me', plain, async request => {
        const { userId } = await signedIn(request), [row] = await db.query<{ password: boolean; company: boolean; email: string | null }>("select exists (select 1 from account a where a.user_id = u.id) as password, subject like 'oidc:%' as company, email from app_user u where id = $1", [userId]);
        return { password: local && !!row?.password, company: !!company && !!row?.company, ...(row?.email && { email: row.email }) };
      });
      server.post<{ Body: { secret?: unknown } | null }>('/auth/invite', plain, async request => { demandLocal(); guess(request); const { name, email } = await readInvite(db, textOf(request.body?.secret)); perSecret.giveBack(request.ip); return { name, email }; });
      server.post<{ Body: { secret?: unknown; current?: unknown; password?: unknown } | null }>('/auth/password', plain, async (request, reply) => {
        demandLocal();
        const password = typeof request.body?.password === 'string' ? request.body.password.slice(0, 1000) : '', invite = textOf(request.body?.secret);
        if (invite) {
          guess(request);
          const person = await readInvite(db, invite);
          demandGood(password, [person.name, person.email]);
          const hash = await hashPassword(password);
          // Noch einmal in der Transaktion: von zwei gleichzeitigen Versuchen mit demselben Link zählt einer
          await db.tx(async tx => { const [used] = await tx.query('delete from invite where token_hash = $1 returning user_id', [await hashSecret(invite)]); if (!used) throw new ProblemError('not_found'); await setPassword(tx, person.userId, hash); });
          cache.clear();
          await begin(reply, person.userId, 'password');
          return { userId: person.userId };
        }
        const { userId, session } = await signedIn(request), [about] = await db.query<{ display_name: string; email: string | null }>('select display_name, email from app_user where id = $1', [userId]);
        if (await prove(request.ip, { userId }, textOf(request.body?.current)) === null) { const message = { de: 'Das bisherige Kennwort stimmt nicht.', en: 'The current password is not correct.' }; throw new ProblemError('validation', { text: message, fields: [{ path: 'current', code: 'wrong', message }] }); }
        demandGood(password, [about!.display_name, about!.email]);
        const hash = await hashPassword(password);
        await db.tx(tx => setPassword(tx, userId, hash, session));
        cache.clear();
        return { userId };
      });
      server.get('/auth/fertig', plain, async (_, reply) => reply.headers({ 'content-type': 'text/html; charset=utf-8', 'content-security-policy': DONE_RULES }).send(DONE_PAGE));

      if (!company) return;
      server.get<{ Querystring: { to?: string; confirm?: string } }>('/auth/oidc/start', plain, async (request, reply) => {
        const confirm = request.query.confirm === '1';
        try {
          const userId = confirm ? (await signedIn(request)).userId : undefined, { url, ...secrets } = await company.start(confirm);
          const flow: Flow = { purpose: confirm ? 'confirm' : 'login', ...(userId !== undefined && { userId }), to: safePath(request.query.to), at: Math.floor(Date.now() / 1000), ...secrets };
          return reply.header('set-cookie', cookie(FLOW, signer.write(Buffer.from(JSON.stringify(flow)).toString('base64url')), FLOW_MINUTES * 60)).redirect(url);
        } catch (error) { return back(reply, error, confirm); }
      });
      server.get('/auth/oidc/callback', plain, async (request, reply) => {
        let confirm = false;
        try {
          const text = signer.read(readCookie(request, FLOW)), flow = text === null ? null : JSON.parse(Buffer.from(text, 'base64url').toString()) as Flow;
          confirm = flow?.purpose === 'confirm';
          if (!flow || flow.at < Date.now() / 1000 - FLOW_MINUTES * 60) throw new ProblemError('validation', { text: { de: 'Die Anmeldung hat zu lange gedauert. Bitte erneut versuchen.', en: 'Signing in took too long. Please try again.' } });
          const who = await company.finish(new URL(request.url, publicUrl), flow);
          if (confirm) {
            const known = await signedIn(request), [same] = await db.query('select 1 from app_user where id = $1 and subject = $2', [known.userId, who.subject]);
            if (known.userId !== flow.userId || !same) throw new ProblemError('forbidden', { text: { de: 'Das war ein anderes Firmenkonto als das angemeldete.', en: 'This was a different company account than the one signed in.' } });
            // Ohne Zeitpunkt oder mit einem alten hat der Anbieter nicht neu gefragt
            if (who.authTime === undefined || who.authTime < flow.at - FRESH_SECONDS) throw new ProblemError('forbidden', { text: { de: 'Der Anbieter des Firmenkontos hat keine neue Anmeldung bestätigt.', en: 'The company account provider did not confirm a new sign-in.' } });
            const token = await createProof(db, known.userId, 'oidc');
            return await reply.header('set-cookie', cookie(FLOW, '', 0)).redirect(`/auth/fertig#${token}`);
          }
          const userId = await personFor(db, who, groupRoles, log);
          await onPerson();
          await begin(reply, userId, 'oidc');
          return await reply.header('set-cookie', cookie(FLOW, '', 0)).redirect(flow.to);
        } catch (error) { return back(reply, error, confirm); }
      });
    },
  };
}
