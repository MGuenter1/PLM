// Wiedererkennen beim erneuten Einlesen einer 3D-Datei. Reine Rechnung ohne Datenbank.
//
// Sicher ist ein Treffer nur, wenn zwei Merkmale zusammenpassen, etwa Name und Form oder Modell und Lage. Alles andere gilt als unsicher und wartet auf eine Entscheidung.
// Fortlaufende Nummern verschieben sich, sobald jemand ein Teil einfügt oder löscht, in Kennungen („NAUO12“) genauso wie in Namen („Schraube:12“). Sie beweisen bei mehreren gleichen Teilen nichts.
import type { RawChild, RawModel } from './converted.ts';

export type Method = 'source_id' | 'name_and_part' | 'geometry' | 'location' | 'none';
export interface Shape { hash: string; volume: number | null; area: number; centroid: number[]; bbox: number[] }
export interface OldPosition { uid: string; name: string; source: string | null; design: number; transform: number[]; reference: boolean }
export interface OldModel {
  design: number; name: string; kind: 'part' | 'assembly'; shape: Shape | null; /** Nummer aus der früheren Datei */ source: string | null; color: string | null;
  /** Nummern, unter denen das Modell bekannt ist: seine eigene und die seiner Bauteile */
  numbers: string[]; positions: OldPosition[];
  /** steckt nicht in der bisherigen Baugruppe: `found` = anderswo im System gefunden, `near` = Unterteil eines so gefundenen Modells */
  outside?: 'found' | 'near';
}
export interface ModelMatch { design: number | null; method: Method; confidence: number; changed: boolean }
export type Change = 'same' | 'new' | 'replaced' | 'moved';
export interface PositionMatch { uid: string | null; change: Change; method: Method; confidence: number; /** Name oder Modell vorher */ previous?: string; reference: boolean }
export interface Match { models: ModelMatch[]; /** je Modell und Einbauort */ positions: PositionMatch[][]; removed: { /** bisherige Baugruppe */ parent: number; position: OldPosition; /** die Baugruppe selbst ist auch weg */ dissolved: boolean }[] }
/** Ab hier gilt ein Treffer als sicher */
export const SURE = .9;

const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
/** Namen, die ein Programm von selbst vergibt. Sie sagen nichts darüber, welches Teil es ist. */
const GENERIC = /^(solid|body|part|shape|compound|assembly|mesh|object|cube|cylinder|sphere|plane|component|volumenkörper|körper|bauteil|baugruppe|teil|ohne namen|unnamed|product|open cascade.*)[\s._:#-]*\d*$/;
/** Teilenummern stehen vorn oder hinten im Namen, etwa „100410 Zwischenwelle“ oder „Zwischenwelle_100410“ */
export function numbersIn(model: Pick<RawModel, 'name' | 'number' | 'partNumber'>): string[] {
  const out = new Set<string>();
  for (const text of [model.number, model.name]) { const t = text.trim(); if (!t) continue; const words = t.split(/[\s_,;()[\]|/]+/).filter(Boolean); out.add(t); out.add(words[0] ?? t); out.add(words.at(-1) ?? t); }
  return [...out];
}

const near = (a: number, b: number, tolerance: number) => Math.abs(a - b) <= tolerance;
const sizeOf = (s: Shape) => Math.max(1e-6, Math.hypot(s.bbox[3]! - s.bbox[0]!, s.bbox[4]! - s.bbox[1]!, s.bbox[5]! - s.bbox[2]!));
/** Dieselbe Form, auch wenn ein anderes Programm sie eine Spur anders gerundet hat */
export function sameShape(a: Shape | null, b: Shape | null): boolean {
  if (!a || !b) return a === b;
  if (a.hash === b.hash) return true;
  const size = sizeOf(a), slack = size * 1e-4, ratio = (x: number, y: number) => near(x, y, Math.max(Math.abs(x), Math.abs(y)) * 1e-4);
  return (a.volume === null) === (b.volume === null) && ratio(a.volume ?? 0, b.volume ?? 0) && ratio(a.area, b.area) && a.bbox.every((v, i) => near(v, b.bbox[i]!, slack)) && a.centroid.every((v, i) => near(v, b.centroid[i]!, slack));
}
/** Könnte die eine Form eine Überarbeitung der anderen sein? */
function alike(a: Shape, b: Shape): boolean {
  const within = (x: number, y: number, k: number) => x <= y * k && y <= x * k, edges = (s: Shape) => [0, 1, 2].map(i => s.bbox[i + 3]! - s.bbox[i]!).sort((x, y) => x - y), ea = edges(a), eb = edges(b);
  return within(a.area, b.area, 2.5) && ea.every((v, i) => within(Math.max(v, 1e-3), Math.max(eb[i]!, 1e-3), 2));
}
const IDENTITY = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export const samePlace = (a: readonly number[], b: readonly number[]): boolean => a.every((v, i) => near(v, b[i]!, i % 4 === 3 ? .01 + Math.abs(v) * 1e-6 : 1e-4));
const distance = (a: readonly number[], b: readonly number[]) => Math.hypot(a[3]! - b[3]!, a[7]! - b[7]!, a[11]! - b[11]!);
/** Verkettung zweier Lagen, je 12 Zahlen zeilenweise */
export function compose(a: readonly number[], b: readonly number[]): number[] {
  const out: number[] = [];
  for (let r = 0; r < 12; r += 4) for (let c = 0; c < 4; c++) out.push(a[r]! * b[c]! + a[r + 1]! * b[4 + c]! + a[r + 2]! * b[8 + c]! + (c === 3 ? a[r + 3]! : 0));
  return out;
}

const groupBy = <T, K>(items: Iterable<T>, key: (item: T) => K): Map<K, T[]> => { const out = new Map<K, T[]>(); for (const i of items) { const k = key(i); (out.get(k) ?? out.set(k, []).get(k)!).push(i); } return out; };

// ---------- Welches Modell ist welches? ----------
function matchModels(models: RawModel[], shapes: (Shape | null)[], root: number, target: number | null, olds: OldModel[]): (Omit<ModelMatch, 'changed'> | null)[] {
  const found: (Omit<ModelMatch, 'changed'> | null)[] = models.map(() => null), free = new Map(olds.map(o => [o.design, o])), shapeOf = (m: number) => models[m]!.shape >= 0 ? shapes[models[m]!.shape] ?? null : null;
  const kindOf = (m: number) => models[m]!.children.length ? 'assembly' : 'part';
  // Ein von Hand angelegtes Modell ohne Inhalt darf noch das eine oder das andere werden
  const fits = (m: number, o: OldModel) => kindOf(m) === o.kind || (o.kind === 'part' ? !o.shape : !o.positions.length);
  const take = (m: number, o: OldModel, method: Method, confidence: number) => { found[m] = { design: o.design, method, confidence }; free.delete(o.design); };
  if (target !== null && free.has(target)) take(root, free.get(target)!, 'source_id', 1);
  const open = () => models.flatMap((_, m) => found[m] || (m === root && target !== null) ? [] : [m]);
  const inside = () => [...free.values()].filter(o => o.outside !== 'found');
  /** Paare, bei denen der Schlüssel auf beiden Seiten nur einmal vorkommt */
  const unique = (candidates: OldModel[], oldKeys: (o: OldModel) => string[], newKeys: (m: number) => string[], pair: (m: number, o: OldModel) => void) => {
    const left = new Map<string, Set<OldModel>>(), right = new Map<string, Set<number>>();
    for (const o of candidates) for (const k of oldKeys(o)) if (k) (left.get(k) ?? left.set(k, new Set()).get(k)!).add(o);
    for (const m of open()) for (const k of newKeys(m)) if (k) (right.get(k) ?? right.set(k, new Set()).get(k)!).add(m);
    for (const [k, ms] of right) { const os = left.get(k), [m] = ms, [o] = os ?? []; if (ms.size === 1 && os?.size === 1 && !found[m!] && free.has(o!.design) && fits(m!, o!)) pair(m!, o!); }
  };

  // 1. Teilenummer: das eigene Feld aus Blender oder 3MF ist eindeutig gemeint, eine Nummer im Namen fast immer
  unique([...free.values()], o => o.numbers.map(fold), m => [fold(models[m]!.partNumber ?? '')], (m, o) => take(m, o, 'source_id', 1));
  unique([...free.values()], o => o.numbers.map(fold), m => numbersIn(models[m]!).map(fold), (m, o) => { const s = shapeOf(m); take(m, o, 'source_id', !o.shape || !s || sameShape(o.shape, s) || alike(o.shape, s) ? .95 : .7); });

  // 2. Name und Form
  for (const outside of [false, true]) {
    const names = groupBy([...free.values()].filter(o => (o.outside === 'found') === outside && (o.shape || !outside)), o => fold(o.name));
    for (const [name, ms] of groupBy(open().filter(m => shapeOf(m)), m => fold(models[m]!.name))) {
      const os = (names.get(name) ?? []).filter(o => o.shape);
      for (const m of ms) {
        const same = os.filter(o => free.has(o.design) && fits(m, o) && sameShape(o.shape, shapeOf(m)));
        if (!same.length) continue;
        const twins = ms.filter(x => sameShape(shapeOf(x), shapeOf(m))), number = models[m]!.number, byNumber = same.filter(o => o.source && o.source === number);
        if (same.length === 1 && twins.length === 1) take(m, same[0]!, 'name_and_part', outside ? .95 : 1);
        else if (byNumber.length === 1 && twins.filter(x => models[x]!.number === number).length === 1) take(m, byNumber[0]!, 'source_id', .97);
        else if (!outside) take(m, same[0]!, 'name_and_part', .6);
      }
    }
  }

  // 3. Nur der Name oder nur die Nummer der Datei, jeweils eindeutig. Passt die Form gar nicht dazu, ist es wohl ein anderes Teil.
  const judge = (m: number, o: OldModel, good: number) => { const s = shapeOf(m); return GENERIC.test(fold(models[m]!.name)) ? .6 : !o.shape || !s ? good : alike(o.shape, s) ? good : .7; };
  unique(inside(), o => [fold(o.name)], m => [fold(models[m]!.name)], (m, o) => take(m, o, 'name_and_part', judge(m, o, .95)));
  const telling = (number: string, name: string) => /[^\d]/.test(number) && fold(number) !== fold(name) ? [fold(number)] : [];
  unique(inside(), o => telling(o.source ?? '', o.name), m => telling(models[m]!.number, models[m]!.name), (m, o) => take(m, o, 'source_id', o.shape && sameShape(o.shape, shapeOf(m)) ? .95 : .7));

  // 4. Nur die Form: umbenannt oder zufällig gleich, das weiß nur ein Mensch
  for (const exact of [true, false]) for (const m of open()) {
    const s = shapeOf(m);
    if (!s) continue;
    const same = inside().filter(o => o.shape && fits(m, o) && sameShape(o.shape, s));
    if (same.length && (!exact || same.length === 1)) take(m, same[0]!, 'geometry', same.length === 1 ? .75 : .5);
  }

  // 5. Baugruppen mit neuem Namen erkennt man an ihrem Inhalt, von unten nach oben
  const depth = new Map<number, number>(), deep = (m: number): number => { const known = depth.get(m); if (known !== undefined) return known; depth.set(m, 0); const d = models[m]!.children.reduce((n, c) => Math.max(n, 1 + deep(c.model)), 0); depth.set(m, d); return d; };
  for (const m of open().filter(m => models[m]!.children.length).sort((a, b) => deep(a) - deep(b))) {
    const mine = models[m]!.children.map(c => found[c.model]?.design ?? -1);
    let best: OldModel | null = null, score = .5;
    for (const o of inside()) {
      if (o.kind !== 'assembly' || !o.positions.length) continue;
      const left = new Map<number, number>(); let shared = 0;
      for (const p of o.positions) left.set(p.design, (left.get(p.design) ?? 0) + 1);
      for (const d of mine) { const n = left.get(d) ?? 0; if (n) { shared++; left.set(d, n - 1); } }
      const s = shared / (mine.length + o.positions.length - shared);
      if (s >= score) { best = o; score = s; }
    }
    if (best) take(m, best, 'geometry', .7);
  }
  return found;
}

// ---------- Welcher Einbauort ist welcher? ----------
interface Free { index: number; child: RawChild; design: number | null }
export function match(models: RawModel[], shapes: (Shape | null)[], root: number, target: number | null, olds: OldModel[]): Match {
  const found = matchModels(models, shapes, root, target, olds), byDesign = new Map(olds.map(o => [o.design, o])), nameOf = (d: number) => byDesign.get(d)?.name ?? '';
  const positions: PositionMatch[][] = models.map(m => m.children.map(() => ({ uid: null, change: 'new', method: 'none', confidence: 1, reference: false }))), removed: Match['removed'] = [], added: { model: number; index: number }[] = [];

  models.forEach((model, m) => {
    const old = found[m] && byDesign.get(found[m].design!), left = new Set(old?.positions), open = new Set<Free>(model.children.map((child, index) => ({ index, child, design: found[child.model]?.design ?? null })));
    if (!left.size) { for (const n of open) added.push({ model: m, index: n.index }); return; }
    const take = (o: OldPosition, n: Free, method: Method, confidence: number) => {
      left.delete(o); open.delete(n);
      const swapped = o.design !== n.design, stays = samePlace(o.transform, n.child.transform);
      positions[m]![n.index] = { uid: o.uid, change: swapped ? 'replaced' : stays ? 'same' : 'moved', method, confidence, reference: o.reference, ...(swapped ? { previous: nameOf(o.design) } : o.name !== n.child.name && { previous: o.name }) };
    };
    const unplaced = (o: OldPosition) => { const d = byDesign.get(o.design); return samePlace(o.transform, IDENTITY) && !d?.shape && !d?.positions.length; };
    const sameId = (o: OldPosition, n: Free) => Boolean(o.source) && o.source === n.child.id;

    // Gleiche Lage: über ein Raster mit 1 mm Weite, damit auch zehntausend Schrauben schnell gehen
    const cell = (t: readonly number[], dx = 0, dy = 0, dz = 0) => `${Math.round(t[3]!) + dx},${Math.round(t[7]!) + dy},${Math.round(t[11]!) + dz}`;
    const grid = groupBy([...left].filter(o => !unplaced(o)), o => cell(o.transform));
    const at = (n: Free, wanted: (o: OldPosition) => boolean) => {
      const hits: OldPosition[] = [], t = n.child.transform;
      for (const dx of [0, -1, 1]) for (const dy of [0, -1, 1]) for (const dz of [0, -1, 1]) for (const o of grid.get(cell(t, dx, dy, dz)) ?? []) if (left.has(o) && wanted(o) && samePlace(o.transform, t)) hits.push(o);
      return hits;
    };
    let good = 0, bad = 0;
    for (const n of [...open]) {
      const hits = at(n, o => o.design === n.design);
      if (!hits.length) continue;
      // Liegen zwei gleiche Teile genau übereinander, entscheiden Kennung und Name
      const o = hits.find(h => sameId(h, n)) ?? hits.find(h => h.name === n.child.name) ?? hits[0]!;
      if (o.source && n.child.id) { if (sameId(o, n)) good++; else bad++; }
      take(o, n, sameId(o, n) ? 'source_id' : o.name === n.child.name ? 'name_and_part' : 'location', sameId(o, n) || o.name === n.child.name ? 1 : .97);
    }
    const proven = good >= 3 && good >= (good + bad) * .9, counter = (text: string) => /^\D*\d+$/.test(text);

    // Verschoben: gleiches Modell an anderer Stelle
    const oldNames = groupBy(old!.positions, o => fold(o.name)), newNames = groupBy(model.children, c => fold(c.name)), before = groupBy(old!.positions, o => o.design), after = groupBy(model.children, c => found[c.model]?.design ?? null);
    const only = (design: number) => before.get(design)?.length === 1 && after.get(design)?.length === 1;
    /** Eigener Name, nicht bloß Modellname mit Zähler */
    const speaks = (o: OldPosition) => oldNames.get(fold(o.name))?.length === 1 && newNames.get(fold(o.name))?.length === 1 && (only(o.design) || fold(o.name).replace(/[\s._:#(-]*\d+\)?$/, '') !== fold(nameOf(o.design)));
    const ids = new Map([...left].filter(o => o.source).map(o => [o.source!, o])), names = new Map([...left].map(o => [fold(o.name), o]));
    for (const n of [...open]) { const o = ids.get(n.child.id); if (o && left.has(o) && o.design === n.design && proven && (!counter(n.child.id) || only(o.design))) take(o, n, 'source_id', .95); }
    for (const n of [...open]) { const o = names.get(fold(n.child.name)); if (o && left.has(o) && o.design === n.design && speaks(o)) take(o, n, 'name_and_part', .94); }
    const byModel = groupBy([...open].filter(n => n.design !== null), n => n.design!);
    for (const [design, ns] of byModel) {
      const os = [...left].filter(o => o.design === design);
      if (!os.length) continue;
      // Von Hand angelegt und nie platziert: gleiche Teile sind austauschbar, solange die Anzahl reicht
      if (os.every(unplaced)) { ns.forEach((n, i) => { if (os[i]) take(os[i], n, 'name_and_part', ns.length >= os.length ? .92 : .7); }); continue; }
      if (os.length === 1 && ns.length === 1) { take(os[0]!, ns[0]!, 'name_and_part', only(design) ? .92 : .7); continue; }
      // Mehrere gleiche Teile sind gewandert: das nächstgelegene ist nur eine Vermutung
      for (const n of ns) { let best: OldPosition | null = null; for (const o of os) if (left.has(o) && (!best || distance(o.transform, n.child.transform) < distance(best.transform, n.child.transform))) best = o; if (best) take(best, n, 'location', .5); }
    }
    // Ausgetauscht: anderes Modell an derselben Stelle
    for (const n of [...open]) { const o = at(n, () => true)[0]; if (o) take(o, n, 'location', proven && sameId(o, n) && !counter(n.child.id) ? .92 : .7); }
    for (const n of open) added.push({ model: m, index: n.index });
    for (const o of left) removed.push({ parent: old!.design, position: o, dissolved: false });
  });

  const used = new Set(found.map(f => f?.design));
  for (const o of olds) if (!o.outside && !used.has(o.design)) for (const position of o.positions) removed.push({ parent: o.design, position, dissolved: true });

  // In eine andere Unterbaugruppe umgehängt: gleiches Modell, vorher und nachher genau einmal übrig
  if (removed.length && added.length) {
    const worldNew = places(root, m => models[m]!.children.map(c => [c.model, c.transform] as const)), worldOld = target === null ? new Map() : places(target, d => (byDesign.get(d)?.positions ?? []).map(p => [p.design, p.transform] as const)), designOf = (a: { model: number; index: number }) => found[models[a.model]!.children[a.index]!.model]?.design ?? null;
    const gone = groupBy(removed, r => r.position.design), fresh = groupBy(added.filter(a => designOf(a) !== null), a => designOf(a)!);
    for (const [design, as] of fresh) {
      const rs = gone.get(design) ?? [];
      for (const a of as) {
        const child = models[a.model]!.children[a.index]!, here = worldNew.get(a.model), place = here && compose(here, child.transform);
        const same = rs.filter(r => { const from = worldOld.get(r.parent); return removed.includes(r) && place && from && samePlace(compose(from, r.position.transform), place); }), r = same[0] ?? (rs.length === 1 && as.length === 1 ? rs[0] : undefined);
        if (!r || !removed.includes(r) || positions[a.model]!.some(p => p.uid === r.position.uid)) continue;
        removed.splice(removed.indexOf(r), 1);
        positions[a.model]![a.index] = { uid: r.position.uid, change: 'moved', method: same.length ? 'location' : 'name_and_part', confidence: same.length === 1 ? .93 : .7, reference: r.position.reference, ...(r.position.name !== child.name && { previous: r.position.name }) };
      }
    }
  }

  const result = models.map((model, m): ModelMatch => {
    const f = found[m];
    if (!f) return { design: null, method: 'none', confidence: 1, changed: true };
    const old = byDesign.get(f.design!)!, shape = model.shape >= 0 ? shapes[model.shape] ?? null : null;
    const changed = f.confidence < SURE || !sameShape(old.shape, shape) || (model.color ?? null) !== old.color || old.positions.length !== model.children.length || positions[m]!.some(p => p.change !== 'same' || p.previous !== undefined);
    return { ...f, changed };
  });
  // Wer ein unsicher erkanntes Modell enthält, braucht selbst einen neuen Stand: die Entscheidung kann den Einbauort noch ändern
  models.forEach((model, m) => { if (model.children.some(c => result[c.model]!.confidence < SURE)) result[m]!.changed = true; });
  return { models: result, positions, removed };
}

/** Lage jedes Modells im Ganzen, nur für Modelle, die genau einmal vorkommen */
function places(root: number, children: (id: number) => readonly (readonly [number, readonly number[]])[]): Map<number, readonly number[]> {
  const count = new Map<number, number>(), place = new Map<number, readonly number[]>([[root, IDENTITY]]);
  const walk = (id: number, at: readonly number[], path: number[]) => {
    for (const [child, t] of children(id)) { if (path.includes(child)) continue; const n = (count.get(child) ?? 0) + 1; count.set(child, n); if (n > 1) { place.delete(child); continue; } const below = compose(at, t); place.set(child, below); walk(child, below, [...path, child]); }
  };
  walk(root, IDENTITY, [root]);
  return place;
}
