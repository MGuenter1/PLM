// Gleiche Teile zusammenfassen: sechs Modelle „Reifen_VL“, „Reifen_VR“ … mit derselben Form werden ein Modell mit sechs Einbauorten. Reine Rechnung ohne Datenbank.
//
// Die Form allein genügt nicht: zwei Schrauben können gleich aussehen und aus verschiedenem Werkstoff sein. Deshalb dürfen sich auch die Namen nur in Angaben zum Ort oder in einer laufenden Nummer unterscheiden.
import type { Converted, RawModel } from './converted.ts';
import { compose } from './match.ts';
import { isStandard } from './standard.ts';

export interface Member { name: string; /** Einbauorte: Baugruppe und Stelle darin */ places: { model: number; child: number }[] }
export interface Combined { root: number; models: RawModel[]; /** zu jedem zusammengefassten Modell, woraus es entstand */ members: Map<number, Member[]> }

const PLACE = new Set('l r li re vl vr hl hr fl fr rl rr left right links rechts linke linker linkes rechte rechter rechtes front rear back vorn vorne vordere vorderer vorderes hinten hintere hinterer hinteres top bottom upper lower oben unten obere oberer oberes untere unterer unteres inner outer innen aussen außen mitte middle center copy kopie'.split(' '));
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
interface Word { before: string; word: string; /** sagt nur, wo oder das wievielte */ place: boolean }
function words(name: string): Word[] {
  const found = [...name.matchAll(/([^\p{L}\d]*)(\p{Lu}+(?!\p{Ll})|\p{Lu}?\p{Ll}+|\p{L}+|\d+)/gu)].map(m => ({ before: m[1]!, word: m[2]! })), norm = isStandard(name);
  return found.map((w, i) => {
    if (!/\d/.test(w.word)) return { ...w, place: PLACE.has(w.word.toLowerCase()) };
    // „8.8“, „8x20“, „A2“ und „PN16“ sind Maße und Werkstoffe, „Rad2“ und „Rad_12“ zählen nur durch
    const last = found[i - 1], next = found[i + 1], part = /[.,/×]/;
    return { ...w, place: !norm && i > 0 && w.word.length <= 3 && !part.test(w.before) && !(next && part.test(next.before)) && !(w.before === '' && last!.word.length <= 2) && !(next?.before === '' && /^x$/i.test(next.word)) };
  });
}
const join = (list: Word[]) => list.map((w, i) => i ? w.before + w.word : w.word).join('');
/** Was vom Namen bleibt, wenn Ort und laufende Nummer weg sind. Leer = nichts Brauchbares */
export const stem = (name: string): string => fold(join(words(name).filter(w => !w.place)));
/** Gemeinsamer Name: „Reifen_VL“ und „Reifen_VR“ heißen „Reifen“ */
export function commonName(names: string[]): string {
  if (new Set(names).size === 1) return names[0]!;
  const all = names.map(words), [first] = all as [Word[]], even = all.every(w => w.length === first.length);
  return join(first.filter((w, i) => !w.place || even && all.every(o => fold(o[i]!.word) === fold(w.word))));
}

/** `keep` nennt Modelle, die es unter ihrem eigenen Namen schon gibt. Sie bleiben einzeln. */
export function combine({ root, models, shapes, twins }: Pick<Converted, 'root' | 'models' | 'shapes' | 'twins'>, keep: Iterable<string>): Combined {
  const known = new Set([...keep].map(fold)), groups = new Map<string, number[]>(), same = { root, models, members: new Map<number, Member[]>() };
  const placed = new Set(models.flatMap(m => m.children.map(c => c.model)));
  models.forEach((m, i) => {
    if (i === root || !placed.has(i) || m.children.length || m.shape < 0 || !shapes[m.shape] || known.has(fold(m.name))) return;
    const word = stem(m.name);
    if (!word) return;
    const number = fold(m.number) === fold(m.name) ? '' : fold(m.number), key = JSON.stringify([twins?.[m.shape]?.shape ?? m.shape, m.color ?? '', m.partNumber ?? '', number, word]);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(i);
  });
  const several = [...groups.values()].filter(g => g.length > 1);
  if (!several.length) return same;
  const into = new Map<number, { model: number; at: number[] | null }>(), names = new Map<number, string>();
  for (const group of several) {
    // Die erste Form der Datei ist das Vorbild, alle anderen sind sie in anderer Lage
    const own = (i: number) => twins?.[models[i]!.shape] ?? null, lead = group.find(i => !own(i));
    if (lead === undefined) continue;
    for (const i of group) if (i !== lead) into.set(i, { model: lead, at: own(i)?.at ?? null });
    names.set(lead, commonName(group.map(i => models[i]!.name)));
  }
  if (!into.size) return same;
  const left = models.flatMap((_, i) => into.has(i) ? [] : [i]), at = new Map(left.map((old, now) => [old, now])), used = new Map<string, number>(), members = new Map<number, Map<number, Member>>();
  for (const i of left) { const n = fold(names.get(i) ?? models[i]!.name); used.set(n, (used.get(n) ?? 0) + 1); }
  const out = left.map((old, now): RawModel => {
    const m = models[old]!, common = names.get(old);
    return {
      ...m, ...(common !== undefined && { name: used.get(fold(common))! > 1 ? m.name : common, number: '' }),
      children: m.children.map((c, child) => {
        const move = into.get(c.model), target = at.get(move?.model ?? c.model)!;
        if (move || names.has(c.model)) { const list = members.get(target) ?? members.set(target, new Map()).get(target)!, own = list.get(c.model) ?? list.set(c.model, { name: models[c.model]!.name, places: [] }).get(c.model)!; own.places.push({ model: now, child }); }
        return { ...c, model: target, ...(move?.at && { transform: compose(c.transform, move.at).map(v => Math.round(v * 1e9) / 1e9 + 0) }) };
      }),
    };
  });
  // Das Vorbild zuerst: es behält beim Trennen das Modell
  return { root: at.get(root)!, models: out, members: new Map([...members].map(([now, list]) => [now, [...list].sort(([a], [b]) => Number(into.has(a)) - Number(into.has(b)) || a - b).map(([, m]) => m)])) };
}
