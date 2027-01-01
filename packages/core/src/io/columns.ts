// Spalten einer Datei den Angaben im System zuordnen
import type { AttributeDef, Config, TableImport, TableImportReport } from '@plm/contracts';
import { lookup } from '../config/attributes.ts';
import { ProblemError, type Text } from '../problem.ts';
import type { Ctx } from '../runtime.ts';
import { headersOf, tidy } from './cells.ts';
import { cellText } from './csv.ts';
import { isBlank, unreadable, type Cell, type TableFile } from './table.ts';

export interface Target { key: string; label: Text; /** weitere Überschriften, die dasselbe meinen */ also?: string[]; def?: AttributeDef }
export interface Used { target: Target; at: number; header: string; /** Einheit aus der Überschrift, wenn sie von der des Attributs abweicht */ unit?: string }
export interface Sheet { /** Zeile der Überschriften in der Datei, ab 1 */ head: number; rows: { row: number; cells: Cell[] }[]; used: Map<string, Used>; columns: TableImportReport['columns']; comma: boolean }

const PART: Target[] = [
  { key: '$number', label: { de: 'Nummer', en: 'Number' }, also: ['Teilenummer', 'Teile-Nr.', 'Teilenr.', 'Bauteilnummer', 'Artikelnummer', 'Artikel-Nr.', 'Sachnummer', 'Materialnummer', 'Part number', 'Part no.', 'Item number'] },
  { key: '$revision', label: { de: 'Rev.', en: 'Rev.' }, also: ['Revision', 'Rev', 'Index', 'Änderungsindex'] },
  { key: '$name', label: { de: 'Benennung', en: 'Name' }, also: ['Bezeichnung', 'Name', 'Description', 'Artikelbezeichnung', 'Part name'] },
  { key: '$class', label: { de: 'Klasse', en: 'Class' }, also: ['Teileklasse', 'Teileart'] },
  { key: '$area', label: { de: 'Bereich', en: 'Area' } },
  { key: '$usage', label: { de: 'Verwendung', en: 'Usage' } },
  { key: '$unit', label: { de: 'Einheit', en: 'Unit' }, also: ['Grundeinheit', 'Basiseinheit', 'ME', 'Mengeneinheit', 'Base unit'] },
];
const LINE: Target[] = [
  { key: '$level', label: { de: 'Ebene', en: 'Level' }, also: ['Stufe'] },
  { key: '$findNo', label: { de: 'Pos.', en: 'Item' }, also: ['Position', 'Pos', 'Positionsnummer', 'Pos.-Nr.', 'Find no.', 'Find number', 'Item no.'] },
  PART[0]!,
  { key: '$quantity', label: { de: 'Menge', en: 'Quantity' }, also: ['Anzahl', 'Stückzahl', 'Qty', 'Qty.'] },
  { key: '$unit', label: { de: 'Einheit', en: 'Unit' }, also: ['ME', 'Mengeneinheit'] },
  { key: '$substitutes', label: { de: 'Alternativteile', en: 'Substitutes' }, also: ['Ersatzteile', 'Alternativen', 'Alternates'] },
];
export const systemTargets = (kind: TableImport['target']): Target[] => kind === 'parts' ? PART : LINE;
/** Steht in unseren Ausgaben zum Lesen daneben und gehört zum Bauteil. Ein Attribut gleichen Namens wird dafür nicht gehalten. */
const SHOWN = { parts: ['Status'], ebom: ['Rev.', 'Status', 'Benennung', 'Name'] };
/** Angaben, die ein Ziel sein können. Berechnete und solche aus anderen Systemen pflegt niemand über eine Datei, und wer ein Attribut nicht sieht, bekommt es auch hier nicht zu sehen. */
export const readable = (ctx: Pick<Ctx, 'actor'>, def: AttributeDef) => !def.readRoles?.length || def.readRoles.some(r => ctx.actor.roles.has(r));
export function targetsOf(ctx: Ctx, kind: TableImport['target']): Target[] {
  const level = kind === 'parts' ? ['part', 'revision'] : ['ebom_line'];
  return [...systemTargets(kind), ...ctx.config.attributes.filter(a => a.state === 'active' && a.origin === 'manual' && a.dataType !== 'computed' && a.scope.some(s => level.includes(s)) && readable(ctx, a)).map((def): Target => ({ key: def.key, label: def.label, def }))];
}

/** „Länge [cm]“ → Beschriftung und Einheit */
function unitOf(config: Config, header: string, def: AttributeDef | undefined): string | undefined {
  const found = /[[(]\s*([^\])]+?)\s*[\])]\s*$/.exec(header)?.[1] ?? /\bin\s+(\S+)\s*$/.exec(header)?.[1], unit = found && config.units.find(u => u.code === found || tidy(u.label.de) === tidy(found) || (u.label.en && tidy(u.label.en) === tidy(found)));
  if (!unit || !def?.unit || unit.code === def.unit) return undefined;
  return config.units.find(u => u.code === def.unit)?.dimension === unit.dimension ? unit.code : undefined;
}
const bare = (header: string) => tidy(header.replace(/[[(][^\])]*[\])]\s*$/, '').replace(/\s+in\s+\S+\s*$/, ''));

/** So heißen Angaben des Startkatalogs oft in gewachsenen Tabellen. Gilt nur, wenn kein Ziel selbst so heißt. */
const ALSO: Record<string, string[]> = { masse: ['Gewicht', 'Masse/Stück', 'Stückgewicht', 'Weight'], durchmesser: ['Ø', '⌀', 'Durchm.', 'Dm', 'Diameter'], laenge: ['L', 'Lg.', 'Länge L'], breite: ['B'], hoehe: ['H'], werkstoff: ['Material', 'Mat.', 'Werkst.'], lieferant: ['Hersteller', 'Supplier', 'Vendor'], bestellnummer: ['Bestell-Nr.', 'Best.-Nr.', 'Bestellnr.', 'Order no.'], sap_nummer: ['SAP-Nr.', 'SAP Nr.'] };

/** Überschrift → Ziel. Tragen zwei Attribute denselben Namen, zählt nur die Form mit Schlüssel. Nummer, Benennung und so weiter gehen Attributen gleichen Namens vor. */
function matcher(targets: readonly Target[], shown: readonly string[]): (header: string) => Target | undefined {
  const index = new Map<string, Target | null>();
  const add = (name: string, t: Target) => { const k = tidy(name), was = index.get(k); if (was === undefined) index.set(k, t); else if (was !== t && was?.def && t.def) index.set(k, null); };
  for (const name of shown) index.set(tidy(name), null);
  const system = targets.filter(t => !t.def), defs = targets.filter(t => t.def);
  for (const t of targets) add(t.key, t);
  for (const t of system) for (const name of [t.label.de, t.label.en!, ...t.also ?? []]) add(name, t);
  for (const locale of ['de', 'en'] as const) headersOf(defs.map(t => t.def!), locale, [...system.map(t => t.label[locale] ?? t.label.de), ...shown]).forEach((h, i) => { add(h, defs[i]!); });
  for (const t of defs) { add(t.label.de, t); if (t.label.en) add(t.label.en, t); }
  for (const t of defs) for (const name of ALSO[t.key] ?? []) if (!index.has(tidy(name))) index.set(tidy(name), t);
  return header => index.get(tidy(header)) ?? index.get(bare(header)) ?? undefined;
}

/** Findet die Zeile mit den Überschriften und ordnet zu. `mapping` geht vor, sonst gilt der Vorschlag. */
export function readSheet(ctx: Ctx, file: TableFile, targets: readonly Target[], { mapping, target: kind }: Pick<TableImport, 'mapping' | 'target'>): Sheet {
  const match = matcher(targets, SHOWN[kind]), width = file.rows.reduce((m, r) => Math.max(m, r.length), 0);
  let head = -1, best = -1;
  // Über der Tabelle stehen oft noch Titel und Datum: die Zeile mit den meisten bekannten Überschriften gewinnt
  for (const [i, r] of file.rows.slice(0, 20).entries()) {
    const filled = r.filter(c => !isBlank(c)), known = filled.filter(c => typeof c === 'string' && match(c)).length, mapped = mapping ? filled.filter(c => Object.hasOwn(mapping, cellText(c, 'de').trim())).length : 0, score = (known + mapped) * 1000 + (filled.length ? 1 : 0);
    if (score > best && filled.length) { best = score; head = i; }
  }
  if (head < 0) throw unreadable('Die Datei ist leer.', 'The file is empty.');
  const names = new Map<string, number>(), headers = Array.from({ length: width }, (_, i) => {
    const title = cellText(file.rows[head]![i] ?? null, 'de').replace(/\s+/g, ' ').trim() || (file.rows.some((r, n) => n > head && !isBlank(r[i])) ? `Spalte ${i + 1}` : ''), n = (names.get(title) ?? 0) + 1;
    names.set(title, n);
    return title && n > 1 ? `${title} (${n})` : title;
  });
  const used = new Map<string, Used>(), byKey = new Map(targets.map(t => [t.key, t])), columns: Sheet['columns'] = [], taken = new Set<string>();
  const rows = file.rows.slice(head + 1).map((cells, i) => ({ row: head + 2 + i, cells })).filter(r => r.cells.some(c => !isBlank(c)));
  for (const [at, header] of headers.entries()) {
    if (!header) continue;
    const guess = match(header), proposed = guess && !taken.has(guess.key) ? guess.key : undefined;
    if (proposed) taken.add(proposed);
    const wanted = mapping ? (Object.hasOwn(mapping, header) ? mapping[header]! : '') : proposed ?? '', target = wanted ? byKey.get(wanted) : undefined;
    if (wanted && !target) throw new ProblemError('validation', { fields: [{ path: `mapping.${header}`, code: 'unknown', message: { de: 'Diese Angabe gibt es hier nicht.', en: 'This value does not exist here.' } }] });
    if (target) {
      const other = used.get(target.key);
      if (other) throw new ProblemError('validation', { fields: [{ path: `mapping.${header}`, code: 'twice', message: { de: `„${target.label.de}“ ist schon der Spalte „${other.header}“ zugeordnet.`, en: `“${target.label.en ?? target.label.de}” is already assigned to column “${other.header}”.` } }] });
      const unit = unitOf(ctx.config, header, target.def);
      used.set(target.key, { target, at, header, ...(unit && { unit }) });
    }
    const samples: string[] = [];
    for (const r of rows) { if (samples.length >= 3) break; const s = cellText(r.cells[at] ?? null, ctx.config.me.locale).trim(); if (s && !samples.includes(s)) samples.push(s.slice(0, 80)); }
    columns.push({ header, ...(proposed && { proposed }), ...(target && { used: target.key }), samples });
  }
  return { head: head + 1, rows, used, columns, comma: file.comma };
}

export const classByText = (config: Config, text: string) => one(config.classes, c => [c.key, c.label.de, c.label.en], text, c => c.active && c.selectable);
export const areaByText = (ctx: Ctx, text: string) => one(ctx.config.areas.filter(a => ctx.actor.visibleAreas === 'all' || ctx.actor.visibleAreas.has(a.id)), a => [a.name.de, a.name.en], text, a => a.active);
export const unitByText = (config: Config, text: string) => config.units.find(u => u.code === text.trim()) ?? one(config.units, u => [u.code, u.label.de, u.label.en], text, () => true);
function one<T>(list: readonly T[], names: (t: T) => (string | undefined)[], text: string, usable: (t: T) => boolean): T | undefined {
  const wanted = tidy(text), hits = list.filter(t => names(t).some(n => n !== undefined && tidy(n) === wanted)), open = hits.filter(usable), pick = open.length ? open : hits;
  return pick.length === 1 ? pick[0] : undefined;
}
export const USAGE = { active: { de: 'Aktiv', en: 'Active' }, phase_out: { de: 'Läuft aus', en: 'Phasing out' }, blocked: { de: 'Gesperrt', en: 'Blocked' } } as const;
export type Usage = keyof typeof USAGE;
export const usageByText = (text: string): Usage | undefined => (Object.keys(USAGE) as Usage[]).find(k => [k, USAGE[k].de, USAGE[k].en].some(n => tidy(n) === tidy(text)));
export const classLabel = (config: Config, key: string, locale: 'de' | 'en') => { const l = lookup(config).classes.get(key)?.label; return l ? (locale === 'en' && l.en) || l.de : key; };
export const areaLabel = (config: Config, id: number, locale: 'de' | 'en') => { const l = config.areas.find(a => a.id === id)?.name; return l ? (locale === 'en' && l.en) || l.de : ''; };
