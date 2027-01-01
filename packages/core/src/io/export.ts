// Ausgeben als Excel, CSV und PDF: Bauteillisten, Stücklisten ein- und mehrstufig, Vergleiche. Läuft als Auftrag, das Ergebnis ist eine Datei.
import type { AttributeDef, Attrs, CompareItem, ExportResult, Input, Output, PartRow, StartExport } from '@plm/contracts';
import { canSee } from '../access/actor.ts';
import { compareBoms } from '../bom/compare.ts';
import { readTotals } from '../bom/totals.ts';
import { lookup } from '../config/attributes.ts';
import type { Locale } from '../config/naming.ts';
import { addFile } from '../files/uploads.ts';
import { enqueue } from '../jobs/runner.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx, JobCtx } from '../runtime.ts';
import { AS_REQUIRED, headersOf, HIDDEN, loadNames, render } from './cells.ts';
import { areaLabel, classLabel, readable, systemTargets, USAGE } from './columns.ts';
import { writeCsv } from './csv.ts';
import { writePdf } from './pdf.ts';
import { MAX_ROWS, tooLarge, type Cell, type Column, type OutTable } from './table.ts';
import { writeXlsx } from './xlsx.ts';

const PDF_ROWS = 20_000;
const missing = (path: string) => new ProblemError('validation', { fields: [{ path, code: 'required', message: { de: 'Diese Angabe fehlt.', en: 'This value is missing.' } }] });
async function demandRevision(ctx: Ctx, id: number): Promise<{ number: string; code: string; name: string }> {
  const [row] = await ctx.db.query<{ number: string; code: string; name: string; area: number }>('select p.number, r.code, r.name, p.area_id as area from part_revision r join part p on p.id = r.part_id where r.id = $1', [id]);
  if (!row || !canSee(ctx.actor, row.area)) throw new ProblemError('not_found');
  return row;
}

export async function exportStart(ctx: Ctx, { body }: Input<'exportStart'>): Promise<Output<'exportStart'>> {
  if (body.kind === 'parts' && !body.query && !body.revisionIds) throw missing('query');
  if (body.kind === 'ebom') { if (body.revisionId === undefined) throw missing('revisionId'); await demandRevision(ctx, body.revisionId); }
  if (body.kind === 'compare' && !body.compare) throw missing('compare');
  const { defs } = lookup(ctx.config), unknown = body.columns?.find(k => !defs.has(k));
  if (unknown !== undefined) throw new ProblemError('validation', { fields: [{ path: 'columns', code: 'unknown', message: { de: `Das Attribut „${unknown}“ gibt es nicht.`, en: `The attribute “${unknown}” does not exist.` } }] });
  // Vor langen Aufträgen wie dem Aufbereiten von 3D-Dateien: darauf wartet jemand
  return enqueue(ctx.db, 'io.export', body, { createdBy: ctx.actor.id, priority: 10 });
}

/** `context` liefert Rechte und Einstellungen der Person, für die der Auftrag läuft */
export const exportJob = (context: (userId: number) => Omit<Ctx, 'requestId'>) => async (job: JobCtx, payload: unknown): Promise<ExportResult> => {
  const body = payload as StartExport;
  if (job.createdBy === null) throw new ProblemError('forbidden');
  const ctx: Ctx = { ...context(job.createdBy), db: job.db, files: job.files, requestId: crypto.randomUUID() };
  await job.progress(.05);
  const { table, name } = await buildTable(ctx, body);
  await job.progress(.5);
  const locale = ctx.config.me.locale, bytes = body.format === 'xlsx' ? await writeXlsx(table) : body.format === 'csv' ? await writeCsv(table, locale) : await writePdf(table, locale, ctx.now.toISOString().slice(0, 10));
  await job.progress(.9);
  const file = await addFile(ctx, `${name.replace(/[\\/:*?"<>|\p{Cc}\s]+/gu, '_')}.${body.format}`, await ctx.files.put(bytes), 'export');
  return { fileId: file.id, sha256: file.sha256, name: file.name, size: file.size, rows: table.rows.length };
};

export async function buildTable(ctx: Ctx, body: StartExport): Promise<{ table: OutTable; name: string }> {
  const out = body.kind === 'parts' ? await partsTable(ctx, body) : body.kind === 'ebom' ? body.totals ? await totalsTable(ctx, body) : await ebomTable(ctx, body) : await compareTable(ctx, body);
  if (out.table.rows.length >= MAX_ROWS) throw tooLarge();
  if (body.format === 'pdf' && out.table.rows.length > PDF_ROWS) throw new ProblemError('too_large', { text: { de: `Als PDF sind höchstens ${PDF_ROWS.toLocaleString('de')} Zeilen möglich. Bitte Excel oder CSV wählen.`, en: `A PDF can hold at most ${PDF_ROWS.toLocaleString('en')} rows. Please choose Excel or CSV.` } });
  return out;
}

const pick = (ctx: Ctx, keys: readonly string[]): AttributeDef[] => { const { defs } = lookup(ctx.config); return [...new Set(keys)].flatMap(k => { const d = defs.get(k); return d && readable(ctx, d) ? [d] : []; }); };
const heads = (kind: 'parts' | 'ebom', locale: Locale) => new Map(systemTargets(kind).map(t => [t.key, t.label[locale] ?? t.label.de]));
const ends = (d: AttributeDef) => d.dataType === 'number' || d.dataType === 'integer' || d.dataType === 'computed';
const attributeColumns = (defs: readonly AttributeDef[], titles: readonly string[]): Column[] => defs.map((d, i) => ({ title: titles[i]!, ...(ends(d) && { end: true }) }));
const stateLabel = (ctx: Ctx, key: string, locale: Locale) => { const l = ctx.config.states.find(s => s.key === key)?.label; return l ? l[locale] ?? l.de : key; };
const WORDS = { de: { state: 'Status', parts: 'Bauteile', ebom: 'Stückliste', totals: 'Gesamtbedarf', mass: 'Masse gesamt [kg]', estimated: 'geschätzt', sum: 'Masse gesamt', noMass: 'Teile ohne Masse', rule: 'Ansicht', compare: 'Vergleich' }, en: { state: 'Status', parts: 'Parts', ebom: 'Parts list', totals: 'Total quantities', mass: 'Total mass [kg]', estimated: 'estimated', sum: 'Total mass', noMass: 'parts without mass', rule: 'View', compare: 'Comparison' } };
const FILE = { de: { parts: 'Bauteile', ebom: 'Stueckliste', totals: 'Gesamtbedarf', compare: 'Vergleich' }, en: { parts: 'Parts', ebom: 'Parts_list', totals: 'Total_quantities', compare: 'Comparison' } };
function ruleText(rule: string, locale: Locale): string {
  const [kind, value] = rule.split(':') as [string, string | undefined];
  return ({ de: { latest: 'neueste Revisionen', released: 'freigegebene Revisionen', as_released: 'wie freigegeben', date: `gültig am ${value?.split('-').reverse().join('.')}`, baseline: `Baseline ${value}` }, en: { latest: 'latest revisions', released: 'released revisions', as_released: 'as released', date: `valid on ${value}`, baseline: `baseline ${value}` } } as const)[locale][kind as 'latest'] ?? rule;
}

async function partsTable(ctx: Ctx, body: StartExport): Promise<{ table: OutTable; name: string }> {
  const { config, parts, actor } = ctx, locale = config.me.locale, defs = pick(ctx, body.columns ?? []), keys = defs.map(d => d.key), day = ctx.now.toISOString().slice(0, 10);
  if (body.query) await parts.prepare([...body.query.filters, ...body.query.sort].map(x => x.key).concat(keys)); else await parts.prepare(keys);
  let rows: PartRow[];
  if (body.revisionIds) rows = parts.rows(body.revisionIds, keys, actor).filter(r => !r.hidden);
  else { const { query } = body; if (query!.within) await ctx.structure.prepare(query!.within.rule); rows = parts.query({ ...query!, columns: keys, facets: [], offset: 0, limit: MAX_ROWS }, actor).rows; }
  const head = heads('parts', locale), base: Column[] = [head.get('$number')!, head.get('$revision')!, WORDS[locale].state, head.get('$name')!, head.get('$class')!, head.get('$area')!, head.get('$usage')!, head.get('$unit')!].map(title => ({ title })), names = await loadNames(ctx, defs, rows.map(r => r.attrs));
  const units = new Map((await ctx.db.query<{ id: number; unit: string }>('select id, base_unit as unit from part where id = any($1::bigint[])', [rows.map(r => r.id)])).map(r => [r.id, r.unit]));
  const columns = [...base, ...attributeColumns(defs, headersOf(defs, locale, base.map(c => c.title)))];
  return { name: `${FILE[locale].parts}_${day}`, table: { title: WORDS[locale].parts, columns, rows: rows.map(r => [r.number, r.revision, stateLabel(ctx, r.state, locale), r.name, classLabel(config, r.classKey, locale), areaLabel(config, r.areaId, locale), USAGE[r.usage][locale], units.get(r.id) ?? '', ...defs.map(d => render(config, d, r.attrs[d.key], locale, names))]) } };
}

interface LineData { id: number; attrs: Attrs; required: boolean }
async function ebomTable(ctx: Ctx, body: StartExport): Promise<{ table: OutTable; name: string }> {
  const { config, actor, db } = ctx, locale = config.me.locale, rule = body.rule ?? 'latest', root = await demandRevision(ctx, body.revisionId!), multi = body.multiLevel ?? false;
  await ctx.structure.prepare(rule);
  const tree = ctx.structure.explode(body.revisionId!, rule, actor, multi ? undefined : 1), { nodes: N, parts: P } = tree;
  if (tree.truncated && multi || N.part.length > MAX_ROWS) throw tooLarge();
  const ids = [...new Set(N.lineId.filter(Boolean))], lines = new Map<number, LineData>(), subs = new Map<number, string[]>(), hidden = new Set(P.hidden);
  for (let i = 0; i < ids.length; i += 20_000) {
    const part = ids.slice(i, i + 20_000);
    for (const l of await db.query<LineData>('select id, attrs, as_required as required from ebom_line where id = any($1::bigint[])', [part])) lines.set(l.id, l);
    for (const r of await db.query<{ line: number; number: string; area: number }>('select s.line_id as line, p.number, p.area_id as area from ebom_substitute s join part p on p.id = s.part_id where s.line_id = any($1::bigint[]) order by s.line_id, s.rank, s.part_id', [part])) subs.set(r.line, [...subs.get(r.line) ?? [], canSee(actor, r.area) ? r.number : HIDDEN[locale]]);
  }
  const used = new Set([...lines.values()].flatMap(l => Object.keys(l.attrs)));
  // Zum Ausfüllen in Excel stehen auch leere Angaben da, auf Papier nur, was etwas enthält
  const own = config.attributes.filter(a => a.state === 'active' && a.scope.includes('ebom_line') && readable(ctx, a) && (body.format !== 'pdf' || used.has(a.key))), extra = pick(ctx, body.columns ?? []).filter(d => d.scope.includes('part') || d.scope.includes('revision'));
  await ctx.parts.prepare(extra.map(d => d.key));
  const values = new Map(extra.length ? ctx.parts.rows([...new Set(P.revisionId)], extra.map(d => d.key), actor).map(r => [r.revisionId, r.attrs]) : []), names = await loadNames(ctx, [...own, ...extra], [...[...lines.values()].map(l => l.attrs), ...values.values()]);
  const head = heads('ebom', locale), h = (key: string, more: Partial<Column> = {}): Column => ({ title: head.get(key)!, ...more }), part = heads('parts', locale);
  const fixed: Column[] = [...(multi ? [h('$level', { end: true })] : []), h('$findNo', { end: true }), h('$number'), { title: part.get('$revision')! }, { title: WORDS[locale].state }, { title: part.get('$name')! }, h('$quantity', { end: true }), h('$unit'), h('$substitutes')];
  const lineHeads = headersOf(own, locale, fixed.map(c => c.title)), columns = [...fixed, ...attributeColumns(own, lineHeads), ...attributeColumns(extra, headersOf(extra, locale, [...fixed.map(c => c.title), ...own.map(a => a.label[locale] ?? a.label.de)]))];
  const depth: number[] = [], rows: Cell[][] = [], levels: number[] = [];
  for (const i of N.part.keys()) {
    depth[i] = N.parent[i]! < 0 ? 1 : depth[N.parent[i]!]! + 1;
    const p = N.part[i]!, line = lines.get(N.lineId[i]!), secret = hidden.has(p);
    levels.push(depth[i]!);
    rows.push([...(multi ? [depth[i]!] : []), N.findNo[i]!, secret ? HIDDEN[locale] : P.number[p]!, P.revision[p]!, secret ? null : stateLabel(ctx, P.state[p]!, locale), P.name[p]!, line?.required ? AS_REQUIRED[locale] : N.quantity[i]!, N.unit[i]!, subs.get(N.lineId[i]!)?.join('; ') ?? null,
      ...own.map(d => secret ? null : render(config, d, line?.attrs[d.key], locale, names)), ...extra.map(d => secret ? null : render(config, d, values.get(P.revisionId[p]!)?.[d.key], locale, names))]);
  }
  return { name: `${FILE[locale].ebom}_${root.number}_${root.code}`, table: { title: `${WORDS[locale].ebom} ${root.number} ${root.code}`, note: `${root.name}. ${WORDS[locale].rule}: ${ruleText(rule, locale)}`, columns, rows, ...(multi && { levels }) } };
}

/** Angaben aus dem Startkatalog, die der Einkauf zum Bestellen braucht. Fehlt eine in der Konfiguration, fehlt ihre Spalte. */
const PURCHASE = ['norm', 'beschaffung', 'lieferant', 'bestellnummer', 'lieferzeit'];
/** Gesamtbedarf: jedes Teil einmal, Mengen über alle Ebenen summiert */
async function totalsTable(ctx: Ctx, body: StartExport): Promise<{ table: OutTable; name: string }> {
  const { config, actor } = ctx, locale = config.me.locale, rule = body.rule ?? 'latest', root = await demandRevision(ctx, body.revisionId!), words = WORDS[locale], part = heads('parts', locale);
  await ctx.structure.prepare(rule);
  const [{ id }] = await ctx.db.query<{ id: number }>('select part_id as id from part_revision where id = $1', [body.revisionId]) as [{ id: number }];
  const defs = pick(ctx, body.columns ?? PURCHASE).filter(d => d.state === 'active' && (d.scope.includes('part') || d.scope.includes('revision'))), keys = defs.map(d => d.key);
  await ctx.parts.prepare([...keys, 'masse', 'masse_berechnet', 'dichte']);
  const { rows, massKg, massEstimated, massMissing } = await readTotals(ctx, body.revisionId!, id, rule), values = new Map(ctx.parts.rows(rows.map(r => r.part.revisionId), keys, actor).map(r => [r.revisionId, r.attrs])), names = await loadNames(ctx, defs, [...values.values()]);
  const fixed: Column[] = [{ title: part.get('$number')! }, { title: part.get('$revision')! }, { title: words.state }, { title: part.get('$name')! }, { title: part.get('$class')! }, { title: heads('ebom', locale).get('$quantity')!, end: true }, { title: part.get('$unit')! }, { title: words.mass, end: true }], number = (v: number) => v.toLocaleString(locale, { maximumFractionDigits: 3 });
  const mass = massKg === null ? '' : ` ${words.sum}: ${number(massKg)} kg${massEstimated || massMissing ? ` (${words.estimated})` : ''}${massMissing ? `, ${massMissing} ${words.noMass}` : ''}.`;
  return { name: `${FILE[locale].totals}_${root.number}_${root.code}`, table: {
    title: `${words.totals} ${root.number} ${root.code}`, note: `${root.name}. ${words.rule}: ${ruleText(rule, locale)}.${mass}`, columns: [...fixed, ...attributeColumns(defs, headersOf(defs, locale, fixed.map(c => c.title)))],
    rows: rows.map(({ part: p, quantity, unit, asRequired, mass: kg }) => p.hidden ? [HIDDEN[locale], null, null, null, null, quantity, unit, kg ?? null, ...defs.map(() => null)]
      : [p.number, p.revision, stateLabel(ctx, p.state, locale), p.name, classLabel(config, p.classKey, locale), asRequired && !quantity ? AS_REQUIRED[locale] : quantity, unit, kg ?? null, ...defs.map(d => render(config, d, values.get(p.revisionId)?.[d.key], locale, names))]),
  } };
}

const CHANGE = { added: { de: 'Neu', en: 'Added' }, removed: { de: 'Entfallen', en: 'Removed' }, changed: { de: 'Geändert', en: 'Changed' }, moved: { de: 'Verschoben', en: 'Moved' }, same: { de: 'Gleich', en: 'Same' } } as const;
const FIELDS: Record<string, { de: string; en: string }> = { part: { de: 'Bauteil', en: 'Part' }, revision: { de: 'Revision', en: 'Revision' }, quantity: { de: 'Menge', en: 'Quantity' }, unit: { de: 'Einheit', en: 'Unit' }, findNo: { de: 'Position', en: 'Item' }, substitutes: { de: 'Alternativteile', en: 'Substitutes' }, placement: { de: 'Lage', en: 'Placement' } };
async function compareTable(ctx: Ctx, body: StartExport): Promise<{ table: OutTable; name: string }> {
  const { config } = ctx, locale = config.me.locale, { left, right } = body.compare!, { defs } = lookup(config);
  for (const side of [left, right]) await ctx.structure.prepare(side.rule);
  const { rows } = await compareBoms(ctx, { left, right, multiLevel: body.multiLevel ?? false });
  const label = async (side: typeof left) => { if (side.kind === 'ebom') { const r = await demandRevision(ctx, side.revisionId); return `${r.number} ${r.code}`; } const [m] = await ctx.db.query<{ number: string; code: string; n: number }>('select d.number, r.code, r.iteration as n from design_revision r join design d on d.id = r.design_id where r.id = $1', [side.revisionId]); return m ? `${m.number} ${m.code}.${m.n}` : ''; };
  const [a, b] = [await label(left), await label(right)], t = locale === 'de' ? { change: 'Änderung', in: 'In Baugruppe', fields: 'Unterschied in', findNo: 'Pos.', number: 'Nummer', name: 'Benennung', quantity: 'Menge', unit: 'Einheit' } : { change: 'Change', in: 'In assembly', fields: 'Differs in', findNo: 'Item', number: 'Number', name: 'Name', quantity: 'Quantity', unit: 'Unit' };
  const side = (i: CompareItem | undefined): Cell[] => !i ? [null, null, null, null, null, null] : [i.findNo ?? null, i.part?.hidden ? HIDDEN[locale] : i.part?.number ?? null, i.part?.revision ?? null, i.name, i.asRequired ? AS_REQUIRED[locale] : i.quantity, i.unit];
  const heading = (of: string): Column[] => [{ title: `${t.findNo} (${of})`, end: true }, { title: `${t.number} (${of})` }, { title: `Rev. (${of})` }, { title: `${t.name} (${of})` }, { title: `${t.quantity} (${of})`, end: true }, { title: `${t.unit} (${of})` }];
  const parentOf = (i: CompareItem | undefined) => i ? i.inPart?.hidden ? HIDDEN[locale] : [i.inPart?.number, i.inName].filter(Boolean).join(' ') : '', field = (k: string) => { const d = defs.get(k); return d && !readable(ctx, d) ? null : (FIELDS[k] ?? d?.label)?.[locale] ?? d?.label.de ?? k; };
  const names = a === b ? [`${a} (1)`, `${b} (2)`] : [a, b];
  return { name: `${FILE[locale].compare}_${a}_${b}`, table: {
    title: `${WORDS[locale].compare} ${a} – ${b}`, note: `${a}: ${ruleText(left.rule, locale)}. ${b}: ${ruleText(right.rule, locale)}`, columns: [{ title: t.change }, { title: t.in }, ...heading(names[0]!), ...heading(names[1]!), { title: t.fields }],
    rows: rows.map(r => [CHANGE[r.change][locale], parentOf(r.left ?? r.right), ...side(r.left), ...side(r.right), r.fields.map(field).filter(Boolean).join(', ')]),
  } };
}
