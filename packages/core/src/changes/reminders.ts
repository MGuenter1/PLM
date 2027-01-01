// Einmal am Tag: an ablaufende Daten und Termine erinnern, Änderungen an ihrem Stichtag abschließen.
// Jeder Schritt ist wiederholbar. Was erinnert ist, steht in `reminder`, auch wenn mehrere Server zugleich laufen.
import { loadAccess } from '../access/actor.ts';
import { readSnapshot } from '../config/snapshot.ts';
import { record } from '../record.ts';
import type { Db, JobHandler } from '../runtime.ts';
import { notify, subscribersOf, type Notice } from './notify.ts';

const DUE_DAYS = 3, SINGLE = 5;
const show = (day: string, lang: 'de' | 'en') => lang === 'de' ? day.split('-').reverse().join('.') : day.split('-').reverse().join('/');
/** Merkt sich neue Erinnerungen und liefert nur die, die es noch nicht gab */
const claim = async (db: Db, rows: { subject: string; key: string; due: string }[]): Promise<Set<string>> => new Set((await db.query<{ subject: string }>(
  'insert into reminder (subject, key, due) select subject, key, due from jsonb_to_recordset($1::jsonb) as x(subject text, key text, due date) on conflict do nothing returning subject', [JSON.stringify(rows)])).map(r => r.subject));

export const reminders: JobHandler = async ({ db, now }) => {
  const today = now.toISOString().slice(0, 10), config = await readSnapshot(db), access = await loadAccess(db), count = { dates: 0, changes: 0, implemented: 0 };

  for (const def of config.attributes.filter(a => a.state === 'active' && a.dataType === 'date' && a.remindDays !== undefined && (a.scope.includes('part') || a.scope.includes('revision')))) await db.tx(async tx => {
    // Es gilt die freigegebene Revision, vor der ersten Freigabe die in Arbeit. Ein Wert, der kein Datum ist, zählt nicht.
    const due = await tx.query<{ part: number; number: string; name: string; area: number; by: number; due: string }>(
      `select x.part, x.number, x.name, x.area, x.by, x.due from (select p.id as part, p.number, r.name, p.area_id as area, r.created_by as by, coalesce(r.attrs ->> $1, p.attrs ->> $1) as due from part p join part_revision r on r.id = coalesce(p.released_revision_id, p.latest_revision_id)
         where p.merged_into is null and p.usage_state <> 'blocked' and r.state <> 'withdrawn' and (r.attrs ? $1 or p.attrs ? $1)) x
       where x.due ~ '^\\d{4}-\\d{2}-\\d{2}$' and x.due <= ($2::date + $3::int)::text and not exists (select 1 from reminder m where m.subject = 'part:' || x.part and m.key = $1 and m.due::text = x.due) order by x.due, x.number`, [def.key, today, def.remindDays]);
    if (!due.length) return;
    const claimed = await claim(tx, due.map(d => ({ subject: `part:${d.part}`, key: def.key, due: d.due }))), fresh = due.filter(d => claimed.has(`part:${d.part}`)), byPerson = new Map<number, typeof due>();
    const add = (user: number, d: (typeof due)[number]) => { const list = byPerson.get(user) ?? byPerson.set(user, []).get(user)!; if (!list.includes(d)) list.push(d); };
    for (const d of fresh) add(d.by, d);
    const byPart = new Map(fresh.map(d => [d.part, d]));
    for (const s of await subscribersOf(tx, [...byPart.keys()])) add(s.user, byPart.get(s.part)!);
    const label = { de: def.label.de, en: def.label.en ?? def.label.de }, notices: Notice[] = [];
    for (const [user, all] of byPerson) for (const [areaId, list] of Map.groupBy(all, d => d.area)) {
      if (list.length <= SINGLE) for (const d of list) { const past = d.due < today; notices.push({ kind: 'reminder', partId: d.part, areaId, to: [user], text: { de: `${d.number} ${d.name}: „${label.de}“ ${past ? 'ist abgelaufen' : 'läuft ab'} am ${show(d.due, 'de')}`, en: `${d.number} ${d.name}: “${label.en}” ${past ? 'expired' : 'expires'} on ${show(d.due, 'en')}` } }); }
      // Nach dem Einlesen vieler Teile eine Nachricht statt Hunderter
      else notices.push({ kind: 'reminder', partId: list[0]!.part, areaId, to: [user], text: { de: `„${label.de}“ läuft bei ${list.length} Bauteilen ab, zuerst bei ${list[0]!.number} am ${show(list[0]!.due, 'de')}`, en: `“${label.en}” expires for ${list.length} parts, first for ${list[0]!.number} on ${show(list[0]!.due, 'en')}` } });
    }
    await notify({ db: tx }, notices, access);
    count.dates += fresh.length;
  });

  await db.tx(async tx => {
    const due = await tx.query<{ id: number; number: string; title: string; area: number; owner: number; due: string }>("select id, number, title, area_id as area, owner_id as owner, due_on as due from change_order where state in ('draft', 'in_review') and due_on <= $1::date + $2::int", [today, DUE_DAYS]);
    const claimed = await claim(tx, due.map(c => ({ subject: `change:${c.id}`, key: 'due_on', due: c.due }))), fresh = due.filter(c => claimed.has(`change:${c.id}`));
    await notify({ db: tx }, fresh.map(c => ({ kind: 'reminder', changeId: c.id, areaId: c.area, to: [c.owner], text: { de: `${c.number} ${c.title} ist ${c.due < today ? 'seit' : 'zum'} ${show(c.due, 'de')} fällig`, en: `${c.number} ${c.title} ${c.due < today ? 'was' : 'is'} due on ${show(c.due, 'en')}` } })), access);
    count.changes = fresh.length;
  });

  await db.tx(async tx => {
    const done = await tx.query<{ id: number; number: string; title: string; area: number; owner: number }>("update change_order set state = 'implemented', closed_at = now(), version = version + 1 where state = 'approved' and (effective_on is null or effective_on <= $1::date) returning id, number, title, area_id as area, owner_id as owner", [today]);
    const requestId = crypto.randomUUID();
    for (const c of done) await record(tx, { actorId: null, requestId, objectType: 'change', objectId: c.id, changeId: c.id, action: 'implemented', before: { state: 'approved' }, after: { state: 'implemented' } });
    await notify({ db: tx }, done.map(c => ({ kind: 'released', changeId: c.id, areaId: c.area, to: [c.owner], text: { de: `${c.number} ${c.title} gilt ab heute`, en: `${c.number} ${c.title} is effective from today` } })), access);
    count.implemented = done.length;
  });
  return count;
};
