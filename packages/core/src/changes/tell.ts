// Benachrichtigungen zu Revisionen: wartet auf Prüfung, zurückgewiesen, freigegeben
import { loadAccess } from '../access/actor.ts';
import type { Ctx } from '../runtime.ts';
import { excerpt, notify, peopleWith, subscribersOf, type Notice } from './notify.ts';

interface Head { id: number; partId: number; number: string; code: string; name: string; area: number; by: number }
const headsOf = (ctx: Ctx, ids: readonly number[]) => ctx.db.query<Head>('select r.id, p.id as "partId", p.number, r.code, r.name, p.area_id as area, r.created_by as by from part_revision r join part p on p.id = r.part_id where r.id = any($1::bigint[]) order by array_position($1::bigint[], r.id)', [ids]);

/** Statuswechsel ohne Änderung. Mehrere Revisionen aus einem Schritt ergeben je Person eine Nachricht. */
export async function tellRevisions(ctx: Ctx, ids: readonly number[], from: string, to: string, comment = ''): Promise<void> {
  if (!['in_review', 'released'].includes(to) && !(from === 'in_review' && to === 'in_work')) return;
  const heads = await headsOf(ctx, ids), first = heads[0]!, more = heads.length - 1, name = { de: `${first.number} ${first.code} ${first.name}${more ? ` und ${more} weitere` : ''}`, en: `${first.number} ${first.code} ${first.name}${more ? ` and ${more} more` : ''}` };
  const who = ctx.config.me.displayName, said = comment.trim() ? `: „${excerpt(comment)}“` : '', saidEn = comment.trim() ? `: “${excerpt(comment)}”` : '', access = await loadAccess(ctx.db), base = { partId: first.partId, areaId: first.area };
  if (to === 'in_review') return notify(ctx, [{ ...base, kind: 'review', to: (await peopleWith(ctx.db, access, 'revision.release', first.area)).filter(id => !heads.some(h => h.by === id)), text: { de: `${who} bittet um Prüfung: ${name.de}`, en: `${who} asks for a review: ${name.en}` } }], access);
  if (to === 'in_work') return notify(ctx, [{ ...base, kind: 'returned', to: heads.map(h => h.by), text: { de: `${name.de} zurückgewiesen${said}`, en: `${name.en} returned${saidEn}` } }], access);
  await notify(ctx, [{ ...base, kind: 'released', to: heads.map(h => h.by), text: { de: `${name.de} freigegeben`, en: `${name.en} released` } }], access);
  await tellSubscribers(ctx, heads.map(h => h.partId), new Set(heads.map(h => h.by)));
}

/** Wer Teile beobachtet, erfährt von ihrer Freigabe: bei einem mit Link dorthin, bei mehreren aus einer Änderung mit Link zur Änderung. */
export async function tellSubscribers(ctx: Ctx, partIds: readonly number[], except: ReadonlySet<number>, change?: { id: number; number: string; areaId: number }): Promise<void> {
  const watching = (await subscribersOf(ctx.db, partIds)).filter(s => !except.has(s.user) && s.user !== ctx.actor.id);
  if (!watching.length) return;
  const parts = new Map((await ctx.db.query<{ id: number; number: string; name: string; area: number }>('select p.id, p.number, r.name, p.area_id as area from part p join part_revision r on r.id = coalesce(p.released_revision_id, p.latest_revision_id) where p.id = any($1::bigint[])', [watching.map(w => w.part)])).map(p => [p.id, p])), notices: Notice[] = [];
  for (const [user, list] of Map.groupBy(watching, w => w.user)) {
    const p = parts.get(list[0]!.part)!, more = list.length - 1;
    notices.push(more && change ? { kind: 'released', changeId: change.id, areaId: change.areaId, to: [user], text: { de: `${change.number} gibt ${list.length} Teile frei, die du beobachtest`, en: `${change.number} releases ${list.length} parts you are watching` } }
      : { kind: 'released', partId: p.id, areaId: p.area, to: [user], text: { de: `${p.number} ${p.name}${more ? ` und ${more} weitere` : ''} freigegeben`, en: `${p.number} ${p.name}${more ? ` and ${more} more` : ''} released` } });
  }
  await notify(ctx, notices);
}
