// Zeilen aus Excel in Einträge einer Werteliste übersetzen. Erst entsteht nur ein Vorschlag.
import { freeItemKey, patched, type Item, type List } from './model.ts';

export type RowState = 'new' | 'changed' | 'same' | 'twice' | 'empty';
export interface ItemRow { row: number; state: RowState; item: Item; was?: Item }
const HEADS = { key: /^(kürzel|kuerzel|schlüssel|schluessel|key|code|id)$/i, en: /^(englisch|english|en|label en|name en)$/i, color: /^(farbe|colou?r)$/i, de: /^(bezeichnung|benennung|name|wert|eintrag|deutsch|de|label|text|value|german|beschreibung)$/i };

export function readItems(cells: readonly (readonly string[])[], list: List): ItemRow[] {
  const first = cells.findIndex(c => c.some(Boolean));
  if (first < 0) return [];
  const heads = cells[first]!.map(c => (Object.keys(HEADS) as (keyof typeof HEADS)[]).find(k => HEADS[k].test(c.trim()))), named = heads.includes('de') || heads.includes('key');
  const at = named ? { key: heads.indexOf('key'), de: heads.indexOf('de'), en: heads.indexOf('en'), color: heads.indexOf('color') } : { de: 0, en: 1, key: 2, color: 3 };
  const byKey = new Map(list.items.map(i => [i.key, i])), byName = new Map(list.items.map(i => [i.label.de.toLowerCase(), i])), taken = new Set(byKey.keys()), seen = new Set<string>(), names = new Set<string>();
  let sort = list.items.reduce((n, i) => Math.max(n, i.sort), 0);
  return cells.flatMap((c, i): ItemRow[] => {
    if (i < first || (named && i === first) || !c.some(Boolean)) return [];
    const get = (k: keyof typeof at) => (c[at[k]] ?? '').trim(), given = get('key'), de = get('de') || given, en = get('en'), color = /^#[0-9a-f]{6}$/i.test(get('color')) ? get('color').toLowerCase() : undefined, was = given ? byKey.get(given) : byName.get(de.toLowerCase());
    if (!de) return [{ row: i + 1, state: 'empty', item: { key: '', label: { de: '' }, sort: 0, active: true } }];
    const key = was?.key ?? (given && given.length <= 64 ? given : freeItemKey(de, taken)), twice = seen.has(key) || names.has(de.toLowerCase());
    seen.add(key); taken.add(key); names.add(de.toLowerCase());
    // Was die Tabelle nicht nennt, bleibt, wie es ist
    const item = was ? patched(was, { label: { ...was.label, de, ...(en && { en }) }, active: true, ...(color && { color }) }) : patched<Item>({ key, label: en ? { de, en } : { de }, sort: sort += 10, active: true }, { color });
    return [{ row: i + 1, item, ...(was && { was }), state: twice ? 'twice' : !was ? 'new' : was.label.de === item.label.de && was.label.en === item.label.en && was.color === item.color && was.active ? 'same' : 'changed' }];
  });
}
/** `complete`: Die Tabelle nennt alle Einträge, was fehlt, wird stillgelegt */
export function applyItems(list: List, rows: readonly ItemRow[], complete: boolean): List {
  const good = new Map(rows.filter(r => r.state !== 'twice' && r.state !== 'empty').map(r => [r.item.key, r.item])), known = new Set(list.items.map(i => i.key));
  return { ...list, items: [...list.items.map(i => good.get(i.key) ?? (complete && i.active ? { ...i, active: false } : i)), ...[...good.values()].filter(i => !known.has(i.key))] };
}
