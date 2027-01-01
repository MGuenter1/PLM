// Webhooks: andere Systeme erfahren von Änderungen. Was ansteht, schreibt ein Auslöser der Datenbank in dieselbe Transaktion wie die Änderung, verschickt wird danach als Auftrag.
import type { Input, Output, Webhook } from '@plm/contracts';
import { demand } from '../access/actor.ts';
import { enqueue } from '../jobs/runner.ts';
import { ProblemError, type Text } from '../problem.ts';
import { record } from '../record.ts';
import type { Ctx, Db, Handlers, JobCtx, JobHandlers, WebhookSender } from '../runtime.ts';
import type { Vault } from '../vault.ts';

const BATCH = 200, BUSY_SECONDS = 120;
/** Wartezeiten in Minuten, zusammen gut drei Tage. Danach ruht der Webhook, seine Meldungen warten weiter. */
export const RETRY_MINUTES = [1, 5, 15, 60, 240, 720, 1440, 1440];
const COLUMNS = `w.id, w.url, w.events, w.active, w.allow_internal as "allowInternal", w.last_status as "lastStatus", w.last_at as "lastAt", w.last_error as "lastError", (select count(*) from webhook_delivery d where d.webhook_id = w.id)::int as waiting`;
const clean = (row: Record<string, unknown>) => Object.fromEntries(Object.entries(row).filter(([, v]) => v !== null)) as Webhook;
const wrong = (path: string, code: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code, message: { de, en } }] });
/** Fürs Protokoll ohne Pfad und Abfrage: dort stehen bei manchen Diensten geheime Schlüssel */
const origin = (url: string) => { const u = new URL(url); return `${u.protocol}//${u.hostname}`; };
const read = async (db: Db, id: number, lock = false) => (await db.query<Webhook & Record<string, unknown>>(`select ${COLUMNS} from webhook w where w.id = $1${lock ? ' for update of w' : ''}`, [id]))[0];

function checkUrl(text: string, internal: boolean): string {
  let url: URL;
  try { url = new URL(text.trim()); } catch { throw wrong('url', 'pattern', 'Das ist keine vollständige Adresse. Sie beginnt mit https://.', 'This is not a complete address. It starts with https://.'); }
  if (url.username || url.password) throw wrong('url', 'pattern', 'Bitte keinen Benutzernamen und kein Passwort in die Adresse schreiben.', 'Please do not put a user name or password into the address.');
  if (url.protocol !== 'https:' && !(internal && url.protocol === 'http:')) throw wrong('url', 'pattern', internal ? 'Die Adresse muss mit https:// oder http:// beginnen.' : 'Die Adresse muss mit https:// beginnen.', internal ? 'The address must start with https:// or http://.' : 'The address must start with https://.');
  return url.href;
}

export const webhookHandlers: Handlers = {
  async webhookList(ctx) { demand(ctx.actor, 'system.operate', null); return (await ctx.db.query(`select ${COLUMNS} from webhook w order by w.id`)).map(clean); },
  async webhookSave(ctx, { body }: Input<'webhookSave'>): Promise<Output<'webhookSave'>> {
    const { db, actor, requestId } = ctx;
    demand(actor, 'system.operate', null);
    const before = body.id === undefined ? undefined : await read(db, body.id, true);
    if (body.id !== undefined && !before) throw new ProblemError('not_found');
    const moved = before?.url !== undefined && body.url.trim() !== before.url, internal = body.allowInternal ?? (moved ? false : before?.allowInternal ?? false), url = checkUrl(body.url, internal), events = [...new Set(body.events)].sort();
    // Ins eigene Netz zu rufen kann dort etwas auslösen. Das gibt nur frei, wer auch Rechte vergibt.
    if (internal && (!before?.allowInternal || moved) && !actor.can('user.manage', null)) throw new ProblemError('forbidden', { text: { de: 'Adressen im eigenen Netz kann nur freigeben, wer auch Personen und Rollen verwaltet.', en: 'Only someone who manages people and roles can allow addresses in your own network.' } });
    const secret = before ? undefined : `plm_${crypto.randomUUID()}${crypto.randomUUID()}`.replaceAll('-', '');
    const [row] = before ? await db.query<{ id: number }>('update webhook set url = $2, events = $3::text[], active = $4, allow_internal = $5, attempts = 0, next_at = null, last_error = null where id = $1 returning id', [before.id, url, events, body.active, internal])
      : await db.query<{ id: number }>('insert into webhook (url, events, active, allow_internal, secret, created_by) values ($1, $2::text[], $3, $4, $5, $6) returning id', [url, events, body.active, internal, await ctx.vault.lock(secret!), actor.id]);
    const said = (w: { url: string; events: string[]; active: boolean; allowInternal: boolean }) => ({ url: origin(w.url), events: w.events, active: w.active, allowInternal: w.allowInternal });
    await record(db, { actorId: actor.id, objectType: 'webhook', objectId: row!.id, action: before ? 'changed' : 'created', ...(before && { before: said(before) }), after: said({ url, events, active: body.active, allowInternal: internal }), requestId });
    const webhook = clean((await read(db, row!.id))!);
    if (webhook.active && webhook.waiting) await enqueue(db, 'webhook.deliver', {}, { priority: 5 });
    return { webhook, ...(secret && { secret }) };
  },
  async webhookDelete(ctx, { id }) {
    demand(ctx.actor, 'system.operate', null);
    const was = await read(ctx.db, id, true);
    if (!was) throw new ProblemError('not_found');
    await ctx.db.query('delete from webhook where id = $1', [id]);
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'webhook', objectId: id, action: 'deleted', before: { url: origin(was.url), events: was.events }, requestId: ctx.requestId });
    return {};
  },
  async webhookTest(ctx: Ctx, { id }) {
    demand(ctx.actor, 'system.operate', null);
    if (!await read(ctx.db, id)) throw new ProblemError('not_found');
    return enqueue(ctx.db, 'webhook.test', { id }, { createdBy: ctx.actor.id, priority: 10 });
  },
};

interface Target { id: number; url: string; secret: string; internal: boolean; attempts: number }
interface Waiting { delivery: number; id: number; name: string; at: string; type: string; object: string; action: string; part: number | null; number: string | null; secret: boolean | null; change: number | null }
/** Nur Kennungen, nie Werte: der Empfänger holt sich Einzelheiten über die Schnittstelle, und dort gelten Rechte. */
const messageOf = (w: Waiting) => ({ id: w.id, event: w.name, at: w.at, action: w.action, object: { type: w.type, id: w.object }, ...(w.part !== null && { part: { id: w.part, ...(w.number !== null && !w.secret && { number: w.number }) } }), ...(w.change !== null && { changeId: w.change }) });
const RESULT = (status: number): Text => status >= 300 && status < 400 ? { de: `Die Adresse leitet weiter (Antwort ${status}). Bitte das endgültige Ziel eintragen.`, en: `The address redirects (response ${status}). Please enter the final target.` } : { de: `Der Empfänger hat mit ${status} geantwortet.`, en: `The receiver answered with ${status}.` };

export function webhookJobs(send: WebhookSender, vault: Vault): JobHandlers {
  const post = async (t: Target, body: unknown, id: string) => {
    const sent = await send({ url: t.url, secret: await vault.open(t.secret), allowInternal: t.internal, id, body: JSON.stringify(body) }), ok = sent.status >= 200 && sent.status < 300;
    return { ok, status: sent.status, error: ok ? null : sent.error ?? RESULT(sent.status) };
  };
  async function deliver(job: JobCtx, t: Target): Promise<number> {
    const { db } = job;
    for (let count = 0; ;) {
      const rows = await db.query<Waiting>(
        `with recursive secret(id) as (select id from area where restricted union select a.id from area a join secret s on a.parent_id = s.id)
         select d.id as delivery, e.id, d.name, e.at, e.object_type as type, e.object_id as object, e.action, e.part_id as part, p.number, p.area_id in (select id from secret) as secret, e.change_id as change
         from webhook_delivery d join event e on e.id = d.event_id left join part p on p.id = e.part_id where d.webhook_id = $1 order by d.id limit ${BATCH}`, [t.id]);
      if (!rows.length) return count;
      const got = await post(t, { webhookId: t.id, events: rows.map(messageOf) }, `${t.id}-${rows[0]!.delivery}-${rows.at(-1)!.delivery}`);
      if (got.ok) {
        await db.tx(async tx => {
          await tx.query('delete from webhook_delivery where id = any($1::bigint[])', [rows.map(r => r.delivery)]);
          await tx.query(`update webhook set last_status = $2, last_at = now(), last_error = null, attempts = 0, next_at = null, busy_until = now() + interval '${BUSY_SECONDS} seconds' where id = $1`, [t.id, got.status]);
        });
        count += rows.length; t.attempts = 0;
        continue;
      }
      const wait = RETRY_MINUTES[t.attempts];
      await db.query(`update webhook set last_status = $2, last_at = now(), last_error = $3::jsonb, attempts = attempts + 1, next_at = now() + make_interval(mins => $4::int), active = active and $5 where id = $1`, [t.id, got.status, JSON.stringify(wait === undefined ? { de: `${got.error!.de} Nach ${RETRY_MINUTES.length + 1} Versuchen abgeschaltet.`, en: `${got.error!.en ?? got.error!.de} Switched off after ${RETRY_MINUTES.length + 1} attempts.` } : got.error), wait ?? 0, wait !== undefined]);
      if (wait !== undefined) await enqueue(db, 'webhook.deliver', {}, { priority: 5, runAfter: new Date(Date.now() + wait * 60_000 + 500) });
      return count;
    }
  }
  return {
    async 'webhook.deliver'(job) {
      const { db } = job, due = await db.query<{ id: number; busy: boolean }>('select w.id, coalesce(w.busy_until > now(), false) as busy from webhook w where w.active and (w.next_at is null or w.next_at <= now()) and exists (select 1 from webhook_delivery d where d.webhook_id = w.id) order by w.id');
      let sent = 0, later = false;
      await Promise.all(due.map(async ({ id }) => {
        // Je Empfänger verschickt immer nur einer, damit die Reihenfolge stimmt
        const [t] = await db.query<Target>(`update webhook set busy_until = now() + interval '${BUSY_SECONDS} seconds' where id = $1 and active and (busy_until is null or busy_until <= now()) returning id, url, secret, allow_internal as internal, attempts`, [id]);
        if (!t) { later = true; return; }
        try { sent += await deliver(job, t); } finally { await db.query('update webhook set busy_until = null where id = $1', [id]); }
      }));
      if (later) await enqueue(db, 'webhook.deliver', {}, { priority: 5, runAfter: new Date(Date.now() + 3000) });
      return { sent };
    },
    async 'webhook.test'(job, payload) {
      const { id } = payload as { id: number }, [t] = await job.db.query<Target>('select id, url, secret, allow_internal as internal, attempts from webhook where id = $1', [id]);
      if (!t) throw new ProblemError('not_found');
      const got = await post(t, { webhookId: t.id, test: true, events: [] }, `${t.id}-test-${job.jobId}`);
      await job.db.query('update webhook set last_status = $2, last_at = now(), last_error = $3::jsonb where id = $1', [id, got.status, got.error && JSON.stringify(got.error)]);
      return { ok: got.ok, status: got.status, ...(got.error && { error: got.error }) };
    },
  };
}
/** Wo niemand verschicken kann, zum Beispiel in der Vorschau im Browser */
export const noSender: WebhookSender = async () => ({ status: 0, error: { de: 'Hier läuft kein Server, der Meldungen verschicken könnte.', en: 'There is no server here that could send messages.' } });
