// Eindeutige Attribute wie die SAP-Nummer. Die Tabelle `unique_value` sorgt dafür, dass auch zwei gleichzeitige Änderungen nicht denselben Wert vergeben.
import { canSee } from '../access/actor.ts';
import { lookup } from '../config/attributes.ts';
import { ProblemError, type Field } from '../problem.ts';
import type { Ctx, Db } from '../runtime.ts';

const keysOf = (ctx: Pick<Ctx, 'config'>) => ctx.config.attributes.filter(a => a.isUnique && a.state === 'active').map(a => a.key);
/** Werte, die Bauteile gerade belegen: am Bauteil und an jeder nicht verworfenen Revision. Zusammengeführte Teile geben ihre frei. */
const WANTED = (where: string) => `select distinct k.key as attribute_key, lower(v.value) as value, p.id as part_id from part p cross join unnest($1::text[]) as k(key)
  cross join lateral (select p.attrs ->> k.key as value union all select r.attrs ->> k.key from part_revision r where r.part_id = p.id and r.state <> 'withdrawn') v
  where p.merged_into is null and v.value <> ''${where}`;

/** Nach jeder Änderung an Werten aufrufen. Ist ein Wert schon vergeben, nennt der Fehler das Attribut und, wenn sichtbar, das andere Bauteil. */
export async function syncUnique(ctx: Ctx, partIds: readonly number[], changedKeys?: readonly string[]): Promise<void> {
  const keys = keysOf(ctx).filter(k => !changedKeys || changedKeys.includes(k)), ids = [...new Set(partIds)];
  if (!keys.length || !ids.length) return;
  const wanted = WANTED(' and p.id = any($2::bigint[])');
  await ctx.db.query(`delete from unique_value u where u.attribute_key = any($1::text[]) and u.part_id = any($2::bigint[]) and not exists (select 1 from (${wanted}) w where w.attribute_key = u.attribute_key and w.value = u.value and w.part_id = u.part_id)`, [keys, ids]);
  await ctx.db.query(`insert into unique_value (attribute_key, value, part_id) ${wanted} order by 1, 2 on conflict do nothing`, [keys, ids]);
  const taken = await ctx.db.query<{ key: string; value: string; number: string; area: number }>(`select w.attribute_key as key, w.value, o.number, o.area_id as area from (${wanted}) w join unique_value u using (attribute_key, value) join part o on o.id = u.part_id where u.part_id <> w.part_id order by 1, 2 limit 20`, [keys, ids]);
  if (taken.length) throw new ProblemError('duplicate', { fields: taken.map(({ key, value, number, area }): Field => {
    const label = lookup(ctx.config).defs.get(key)?.label ?? { de: key }, seen = canSee(ctx.actor, area);
    return { path: key, code: 'duplicate', message: { de: `${label.de}: „${value}“ hat schon ${seen ? `das Bauteil ${number}` : 'ein anderes Bauteil'}.`, en: `${label.en ?? label.de}: “${value}” is already used by ${seen ? `part ${number}` : 'another part'}.` } };
  }) });
}

/** Doppelte Werte eines Attributs, für den Probelauf, bevor es eindeutig wird. */
export const findDuplicates = (db: Db, attributeKey: string, limit = 100): Promise<{ value: string; partIds: number[] }[]> =>
  db.query(`select value, array_agg(part_id order by part_id) as "partIds" from (${WANTED('')}) w group by value having count(*) > 1 order by value limit ${Math.trunc(limit)}`, [[attributeKey]]);

/** Füllt die belegten Werte neu, wenn ein Attribut eindeutig wird oder seinen Typ wechselt. Bei doppelten Werten kommt `duplicate`. */
export async function rebuildUnique(db: Db, attributeKeys: readonly string[]): Promise<void> {
  if (!attributeKeys.length) return;
  await db.query('delete from unique_value where attribute_key = any($1::text[])', [attributeKeys]);
  await db.query(`insert into unique_value (attribute_key, value, part_id) ${WANTED('')}`, [attributeKeys]);
}
