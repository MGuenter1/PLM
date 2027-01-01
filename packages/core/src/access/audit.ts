// Protokoll lesen und siegeln. Ein Siegel umfasst einen Abschnitt und das vorige Siegel: wer hinten nichts ändert, kann auch vorn nichts ändern.
import type { Output } from '@plm/contracts';
import type { Db, Handlers, JobHandler } from '../runtime.ts';
import type { Vault } from '../vault.ts';
import { demand } from './actor.ts';
import { EVENT_COLUMNS, presentEvents, type EventData } from './events.ts';

const CHUNK = 5000;
interface Seal { id: number; from: number; to: number; count: number; hash: string; previous: string | null; keyId: string | null; at: string }
const SEAL = 'id, from_event as "from", to_event as "to", count, hash, previous_hash as previous, key_id as "keyId", sealed_at as at';

/** Prüfsumme über alle Spalten eines Abschnitts. Zeitpunkte zählen in Sekunden, damit die Zeitzone der Verbindung keine Rolle spielt. */
async function digest(db: Db, from: number, to: number): Promise<{ count: number; digest: string }> {
  const [row] = await db.query<{ count: number; digest: string }>(
    `select count(*)::int as count, encode(sha256(coalesce(string_agg(sha256(convert_to(jsonb_build_array(id, extract(epoch from at), actor_id, request_id, object_type, object_id, part_id, action, before, after, change_id, note)::text, 'UTF8')), ''::bytea order by id), ''::bytea)), 'hex') as digest
     from event where id between $1 and $2`, [from, to]);
  return row!;
}
const textOf = (from: number, to: number, count: number, sum: string, previous: string | null) => JSON.stringify([previous, from, to, count, sum]);
const lastSeal = async (db: Db): Promise<Seal | undefined> => (await db.query<Seal>(`select ${SEAL} from event_seal order by id desc limit 1`))[0];

/** Siegelt alles seit dem letzten Mal. Läuft stündlich und ist wiederholbar. */
export async function sealEvents(db: Db, vault: Vault): Promise<Seal[]> {
  // Kurz warten, bis alle fertig geschrieben haben. Sonst käme später noch ein Eintrag mit kleinerer Nummer.
  const end = await db.tx(async tx => {
    await tx.query("set local lock_timeout = '3s'");
    await tx.query('lock table event in share mode');
    return (await tx.query<{ id: number | null }>('select max(id) as id from event'))[0]!.id ?? 0;
  });
  const made: Seal[] = [];
  for (let more = true; more;) more = await db.tx(async tx => {
    await tx.query('select pg_advisory_xact_lock(71401)');   // laufen mehrere Server, siegelt einer nach dem anderen
    const last = await lastSeal(tx), from = (last?.to ?? 0) + 1;
    if (from > end) return false;
    const [chunk] = await tx.query<{ to: number | null; full: boolean }>(`select max(id) as to, count(*) = ${CHUNK} as full from (select id from event where id between $1 and $2 order by id limit ${CHUNK}) x`, [from, end]);
    if (chunk!.to === null) return false;
    const to = chunk!.full ? chunk!.to : end, { count, digest: sum } = await digest(tx, from, to);
    const [seal] = await tx.query<Seal>(`insert into event_seal (from_event, to_event, count, hash, previous_hash, key_id) values ($1, $2, $3, $4, $5, $6) returning ${SEAL}`, [from, to, count, await vault.seal(textOf(from, to, count, sum, last?.hash ?? null)), last?.hash ?? null, vault.keyId]);
    made.push(seal!);
    return to < end;
  });
  return made;
}

export async function checkEvents(db: Db, vault: Vault): Promise<Output<'auditCheck'>> {
  const seals = await db.query<Seal>(`select ${SEAL} from event_seal order by id`);
  let previous: string | null = null, next = 1, checkedEvents = 0, firstBroken: number | null = null;
  for (const s of seals) {
    const { count, digest: sum } = await digest(db, s.from, s.to);
    if (s.from !== next || s.previous !== previous || s.count !== count || s.keyId !== vault.keyId || s.hash !== await vault.seal(textOf(s.from, s.to, count, sum, previous))) { firstBroken = Math.min(next, s.from); break; }
    checkedEvents += count; previous = s.hash; next = s.to + 1;
  }
  const last = seals.at(-1), [open] = await db.query<{ n: number }>('select count(*)::int as n from event where id > $1', [last?.to ?? 0]);
  return { ok: firstBroken === null, checkedEvents, firstBroken, ...(last && { sealedAt: last.at, seal: last.hash }), unsealed: open!.n };
}

export const sealJob = (vault: Vault, log: (text: string) => void): JobHandler => async job => {
  const made = await sealEvents(job.db, vault), last = made.at(-1);
  // Das Siegel steht so auch außerhalb der Datenbank: im Log des Servers
  if (last) log(`Protokoll gesiegelt bis Eintrag ${last.to}: ${last.hash}`);
  return { seals: made.length, events: made.reduce((n, s) => n + s.count, 0) };
};

export const handlers: Handlers = {
  async auditList(ctx, { actorId, objectType, from, to, before, limit = 50 }) {
    demand(ctx.actor, 'system.operate', null);
    return presentEvents(ctx, await ctx.db.query<EventData>(
      `select ${EVENT_COLUMNS} from event where ($1::bigint is null or actor_id = $1) and ($2::text is null or object_type = $2) and ($3::date is null or at >= $3::date) and ($4::date is null or at < $4::date + 1) and ($5::bigint is null or id < $5) order by id desc limit $6`,
      [actorId ?? null, objectType ?? null, from ?? null, to ?? null, before ?? null, limit]));
  },
  async auditCheck(ctx) { demand(ctx.actor, 'system.operate', null); return checkEvents(ctx.db, ctx.vault); },
};
