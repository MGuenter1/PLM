// 3D-Dateien einlesen: Auftrag, Vorschlag mit Bericht und Bestätigung.
//
// Der Auftrag legt neue Modellstände als Vorschlag an (`pending`). Sie sind nur über den Bericht zu sehen, jeder Einbauort zeigt darin fest auf den Stand, den der Vorschlag meint.
// Erst das Bestätigen macht sie zum neuesten Stand, löst die festen Verweise und verknüpft die Bauteile. Gelöscht wird dabei nichts, auch der vorige Stand bleibt.
import type { ImportReport, ImportRow, Input, Job, Label, PartRow } from '@plm/contracts';
import type { Static } from '@sinclair/typebox';
import { canSee, demand, loadAccess } from '../access/actor.ts';
import { goalOf, missingFor } from '../config/attributes.ts';
import { guessClass } from '../config/naming.ts';
import { isStandard, standardPatterns } from './standard.ts';
import { readFile, readVisibleFile } from '../files/uploads.ts';
import { enqueue, readJob } from '../jobs/runner.ts';
import { revisionCode } from '../numbers.ts';
import { createParts, type NewPart } from '../parts/create.ts';
import { ProblemError, type Field } from '../problem.ts';
import { recordAll } from '../record.ts';
import type { Actor, Ctx, Db, JobHandler } from '../runtime.ts';
import type { Converted, Converter } from './converted.ts';
import { combine, type Member } from './combine.ts';
import { checkReserved, insertPositions, linkParts } from './edit.ts';
import { match, numbersIn, sameShape, SURE, type Method } from './match.ts';
import { designNumbersFor } from './number.ts';
import { designHead } from './read.ts';
import { askThumbnails } from './thumbnail.ts';
import { readTree, type TreeModel } from './tree.ts';

export const IMPORT_JOB = 'design.import';
const FORMATS = new Set(['step', 'iges', 'glb', 'gltf', 'stl', '3mf']);
type Decision = ImportRow['decision'];
type Payload = Input<'importStart'>['body'];
interface StoredRow {
  rowId: string; about: 'model' | 'position' | 'removed'; kind: 'part' | 'assembly'; path: string[]; name: string; count: number; change: ImportRow['change']; previous?: string; positionUid?: string; method: Method; confidence: number; uncertain: boolean;
  designId: number; /** Stand, den der Vorschlag meint */ revisionId: number; /** neuer Stand oder unveränderter alter */ pending: boolean; isNew: boolean; partId: number | null; candidates: number[]; decision: Decision; note?: Label;
  /** nur bei Einbauorten: Stand der Baugruppe */ parentRevisionId?: number;
  number?: string;
  /** aus welchen Modellen der Datei diese Zeile zusammengefasst ist, mit ihren Einbauorten */ members?: { name: string; uids: string[] }[];
}
/** Steht in `design_revision.import_report` des obersten Modellstands */
interface Stored {
  job: number; state: ImportReport['state']; fileName: string; fileId: number; areaId: number; kept: number; added: number; removed: number; uncertain: number; hasStructure: boolean; notes: Label[]; rows: StoredRow[];
  /** Worauf der Vorschlag aufbaut. Ändert es jemand, gilt er nicht mehr. */
  base: { design: number; revision: number; version: number; /** Name aus der neuen Datei */ name?: string; kind: 'part' | 'assembly'; next: number }[];
}
const text = (de: string, en: string) => ({ text: { de, en } });
const wrong = (path: string, de: string, en: string) => new ProblemError('validation', { fields: [{ path, code: 'invalid', message: { de, en } }] });

// ---------- Start ----------
export async function startImport(ctx: Ctx, { body }: Input<'importStart'>): Promise<Static<typeof Job>> {
  const { db, actor } = ctx, file = await readVisibleFile(ctx, body.fileId).catch(() => { throw wrong('fileId', 'Diese Datei gibt es nicht.', 'This file does not exist.'); });
  demand(actor, 'design.edit', body.areaId);
  if (!FORMATS.has(file.format)) throw wrong('fileId', `„${file.name}“ ist keine 3D-Datei. Möglich sind STEP, IGES, GLB, glTF, STL und 3MF.`, `“${file.name}” is not a 3D file. Supported formats are STEP, IGES, GLB, glTF, STL and 3MF.`);
  if (body.targetDesignId !== undefined) {
    const d = await designHead(ctx, body.targetDesignId);
    demand(actor, 'design.edit', d.areaId);
    await checkReserved(ctx, d);
    await checkReview(db, [d.id]);
  }
  return enqueue(db, IMPORT_JOB, body, { createdBy: actor.id, priority: 10 });
}
async function checkReview(db: Db, designs: number[]): Promise<void> {
  const [hit] = await db.query<{ number: string }>("select d.number from design d join design_revision l on l.id = d.latest_revision_id where d.id = any($1::bigint[]) and l.state = 'in_review' order by d.number limit 1", [designs]);
  if (hit) throw new ProblemError('locked', text(`${hit.number} ist gerade in Prüfung. Bitte erst die Prüfung abschließen oder zurückziehen.`, `${hit.number} is in review. Please finish or withdraw the review first.`));
}

// ---------- Auftrag ----------
export const importJob = (converter: Pick<Converter, 'convert'>): JobHandler => async (job, payload) => {
  const input = payload as Payload, { db } = job, file = await readFile(db, input.fileId), actor = (await loadAccess(db)).actor(job.createdBy!).actor;
  let shown = '', at = 0;
  const converted = await converter.convert(file, {
    ...(input.unit && { unit: input.unit }),
    known: async hashes => new Set((await db.query<{ hash: string }>("select shape_hash as hash from geometry where shape_hash = any($1::text[]) and lods <> '[]'::jsonb", [hashes])).map(r => r.hash)),
    async save(bytes, media) { const blob = await job.files.put(bytes); await db.query('insert into blob (sha256, size, media_type) values ($1, $2, $3) on conflict do nothing', [blob.sha256, blob.size, media]); return blob.sha256; },
    async progress(share, step) { const now = Date.now(); if (step === shown && now - at < 400) return; shown = step; at = now; await job.progress(share * .9, step); },
  });
  await job.progress(.92, 'match');
  return db.tx(tx => propose({ db: tx, actor, job: job.jobId, input, file, converted }));
};

/** Speichert neue Formen und liefert zu jeder die Nummer */
async function saveShapes(db: Db, shapes: Converted['shapes']): Promise<(number | null)[]> {
  const rows = shapes.flatMap(s => s?.ready ? [{ hash: s.hash, lods: s.ready.lods, thumbnail: s.ready.thumbnail, features: s.ready.features, bbox: s.bbox, centroid: s.centroid, volume: s.volume, area: s.area, exact: s.exact }] : []), list = (key: string) => `array(select v::float8 from jsonb_array_elements_text(w.${key}) with ordinality t(v, n) order by n)`;
  for (let i = 0; i < rows.length; i += 500) await db.query(
    `insert into geometry (shape_hash, lods, thumbnail_sha256, bbox, volume, area, centroid, exact, features) select w.hash, w.lods, w.thumbnail, ${list('bbox')}, w.volume, w.area, ${list('centroid')}, w.exact, nullif(w.features, 'null'::jsonb)
     from jsonb_to_recordset($1::jsonb) as w(hash text, lods jsonb, thumbnail text, bbox jsonb, volume float8, area float8, centroid jsonb, exact boolean, features jsonb) on conflict (shape_hash) do nothing`, [JSON.stringify(rows.slice(i, i + 500))]);
  const ids = new Map((await db.query<{ id: number; hash: string }>('select id, shape_hash as hash from geometry where shape_hash = any($1::text[])', [shapes.flatMap(s => s?.hash ?? [])])).map(r => [r.hash, r.id]));
  return shapes.map(s => s ? ids.get(s.hash)! : null);
}

/** Räumt nicht bestätigte Vorschläge weg. Der Bericht des obersten Stands bleibt stehen, damit man sieht, dass er ersetzt wurde. */
export async function dropProposals(db: Db, where: { target: number } | { job: number } | { before: string }): Promise<number> {
  const [condition, value] = 'target' in where ? ['dr.design_id = $1', where.target] : 'job' in where ? ["dr.import_report->>'job' = $1::text", String(where.job)] : ['dr.created_at < $1::timestamptz', where.before];
  const tops = await db.query<{ id: number; job: string }>(`select dr.id, dr.import_report->>'job' as job from design_revision dr where dr.pending and dr.import_report is not null and dr.import_report->>'state' = 'proposed' and ${condition} for update`, [value]);
  if (!tops.length) return 0;
  const all = (await db.query<{ id: number }>(`select id from design_revision where pending and iteration = any($1::int[])`, [tops.map(t => -Number(t.job))])).map(r => r.id), keep = tops.map(t => t.id);
  await db.query('delete from design_position where parent_revision_id = any($1::bigint[])', [all]);
  const gone = await db.query<{ design: number }>('delete from design_revision where id = any($1::bigint[]) and id <> all($2::bigint[]) returning design_id as design', [all, keep]);
  await db.query("update design_revision set import_report = jsonb_set(import_report, '{state}', '\"replaced\"') where id = any($1::bigint[])", [keep]);
  await db.query('delete from design d where d.id = any($1::bigint[]) and d.latest_revision_id is null and not exists (select 1 from design_revision r where r.design_id = d.id)', [gone.map(g => g.design)]);
  return tops.length;
}

interface Proposal { db: Db; actor: Actor; job: number; input: Payload; file: { id: number; name: string }; converted: Converted }
async function propose({ db, actor, job, input, file, converted }: Proposal): Promise<{ designId: number; designRevisionId: number }> {
  const { shapes } = converted, target = input.targetDesignId ?? null;
  await dropProposals(db, { job });
  if (target !== null) await dropProposals(db, { target });
  const tree = target === null ? new Map<number, TreeModel>() : await readTree(db, [target]), top = target === null ? null : tree.get(target);
  if (target !== null && !top) throw new ProblemError('not_found');
  // Gleiche Formen mit gleichem Namen werden ein Modell. Was in der bisherigen Baugruppe schon einzeln steht, bleibt einzeln.
  const { models, root, members } = combine(converted, [...tree.values()].map(o => o.name)), needed = new Set(models.map(m => m.shape)), geometry = await saveShapes(db, shapes.map((s, i) => needed.has(i) ? s : null));
  if (top) {
    const assembly = models[root]!.children.length > 0;
    if (top.kind === 'part' && assembly && top.shape) throw new ProblemError('validation', text(`„${file.name}“ enthält eine Baugruppe, ${top.number} ist aber ein Einzelteil.`, `“${file.name}” contains an assembly, but ${top.number} is a single part.`));
    if (top.kind === 'assembly' && !assembly && top.positions.length) throw new ProblemError('validation', text(`„${file.name}“ enthält nur ein einzelnes Teil, ${top.number} ist aber eine Baugruppe.`, `“${file.name}” contains only a single part, but ${top.number} is an assembly.`));
  }

  // Was gibt es anderswo schon? Gleiche Form mit gleichem Namen, etwa eine Schraube aus einer anderen Baugruppe, oder eine bekannte Teilenummer
  const areas = actor.visibleAreas === 'all' ? null : [...actor.visibleAreas], tokens = models.map(m => [...m.partNumber ? [m.partNumber.trim()] : [], ...numbersIn(m)]);
  const parts = await db.query<{ id: number; number: string; design: number | null }>(
    `select p.id, p.number, (select pd.design_id from part_design pd where pd.part_id = p.id and pd.role = 'primary') as design from part p where p.number = any($1::text[]) and p.merged_into is null and ($2::bigint[] is null or p.area_id = any($2))`, [[...new Set(tokens.flat())], areas]);
  const partByNumber = new Map(parts.map(p => [p.number, p]));
  const twins = await db.query<{ id: number }>(
    `select d.id from geometry g join design_revision dr on dr.geometry_id = g.id join design d on d.latest_revision_id = dr.id where g.shape_hash = any($1::text[]) and lower(d.name) = any($2::text[]) and d.kind = 'part' and not dr.pending and ($3::bigint[] is null or d.area_id = any($3))`,
    [shapes.flatMap(s => s?.hash ?? []), [...new Set(models.map(m => m.name.toLowerCase()))], areas]);
  const found = new Set([...parts.flatMap(p => p.design ?? []), ...twins.map(t => t.id)].filter(id => !tree.has(id)));
  const olds = new Map(tree);
  for (const [id, o] of await readTree(db, [...found], new Set(tree.keys()))) olds.set(id, { ...o, outside: found.has(id) ? 'found' : 'near' });

  const seen = (d: number) => { const o = olds.get(d); return !o || canSee(actor, o.areaId) && (o.partArea === null || canSee(actor, o.partArea)); };
  const result = match(models, shapes, root, target, [...olds.values()]);
  if (target === null && result.models[root]!.design !== null) {
    // Ohne Ziel ist die Datei selbst immer etwas Neues, auch wenn es sie schon gibt
    const o = olds.get(result.models[root]!.design!)!;
    result.models[root] = { design: null, method: 'none', confidence: 1, changed: true };
    result.positions[root]!.forEach((p, i) => { result.positions[root]![i] = { uid: null, change: 'new', method: 'none', confidence: 1, reference: p.reference }; });
    if (seen(o.design)) converted.notes.push({ de: `Dieses Modell gibt es schon als ${o.number} ${o.name}. Soll die Datei dessen neuer Stand werden, bitte dort eine neue 3D-Datei einlesen.`, en: `This model already exists as ${o.number} ${o.name}. If the file is its new version, please import it there.` });
    result.removed = [];
  }
  result.models[root]!.changed = true;

  // Neue Modelle bekommen erst beim Bestätigen ihre Nummer, sonst entstehen Lücken durch verworfene Vorschläge
  const areaId = top?.areaId ?? input.areaId, kindOf = (m: number) => models[m]!.children.length ? 'assembly' as const : 'part' as const, fresh = models.flatMap((m, i) => result.models[i]!.design === null ? [{ i, number: `~${job}.${i}`, name: m.name, kind: kindOf(i) }] : []);
  const made = new Map((await db.query<{ id: number; number: string }>('insert into design (number, name, kind, area_id, created_by) select w.number, w.name, w.kind, $2, $3 from jsonb_to_recordset($1::jsonb) as w(number text, name text, kind text) returning id, number', [JSON.stringify(fresh), areaId, actor.id])).map(r => [Number(r.number.split('.')[1]), r.id]));
  const design = result.models.map((r, i) => r.design ?? made.get(i)!);
  const changed = models.flatMap((m, i) => {
    if (!result.models[i]!.changed) return [];
    // Praktisch dieselbe Form behält ihre Nummer, dann bleiben auch Messungen und Bilder dieselben
    const old = olds.get(design[i]!), shape = m.shape >= 0 ? shapes[m.shape] ?? null : null, keeps = old?.shape && shape && sameShape(old.shape, shape);
    return [{ design: design[i], geometry: keeps ? old.geometryId : shape && geometry[m.shape], attrs: { ...(m.color && { color: m.color }), ...(m.number && { number: m.number }), ...(m.partNumber && { partNumber: m.partNumber }) } }];
  });
  const states = new Map((await db.query<{ id: number; design: number }>(
    `insert into design_revision (design_id, code, iteration, state, file_id, geometry_id, attrs, pending, created_by) select w.design, 'A', $2, 'in_work', $3, w.geometry, w.attrs, true, $4 from jsonb_to_recordset($1::jsonb) as w(design bigint, geometry bigint, attrs jsonb) returning id, design_id as design`,
    [JSON.stringify(changed), -job, file.id, actor.id])).map(r => [r.design, r.id]));
  const state = design.map(d => states.get(d) ?? olds.get(d)!.revision);
  const uids = result.positions.map(list => list.map(p => p.uid ?? crypto.randomUUID()));
  await insertPositions(db, models.flatMap((m, i) => result.models[i]!.changed ? m.children.map((c, n) => ({ parent: state[i]!, uid: uids[i]![n]!, source: c.id || null, name: c.name, design: design[c.model]!, fixed: state[c.model]!, transform: c.transform, reference: result.positions[i]![n]!.reference, sort: n })) : []));

  // ---------- Bericht ----------
  const paths = new Map<number, string[]>([[root, []]]), count = models.map(() => 0), moved = new Set<number>();
  for (const queue = [root]; queue.length;) { const m = queue.shift()!; for (const c of models[m]!.children) { if (!paths.has(c.model)) { paths.set(c.model, [...paths.get(m)!, models[m]!.name]); queue.push(c.model); } } }
  models.forEach((m, i) => m.children.forEach((c, n) => { count[c.model]!++; if (result.positions[i]![n]!.change === 'moved') moved.add(c.model); }));
  count[root] = 1;
  // Was nur als Referenz verbaut ist, etwa die Einbauumgebung, braucht keine Bauteile
  const real = new Set([root]);
  for (const queue = [root]; queue.length;) { const m = queue.shift()!; models[m]!.children.forEach((c, n) => { if (!real.has(c.model) && !result.positions[m]![n]!.reference) { real.add(c.model); queue.push(c.model); } }); }
  // Bauteile mit derselben Form oder demselben Namen als Vorschlag, auch wenn der vorhandene Name weitergeht („… M5×16 – 8.8“). Von selbst verknüpft wird nur der genaue Name.
  const lone = models.flatMap((m, i) => (olds.get(design[i]!)?.partId ?? null) === null ? [{ i, name: m.name.toLowerCase(), geometry: m.shape >= 0 ? geometry[m.shape] : null }] : []), candidates = new Map<number, number[]>(), named = new Map<number, number>();
  for (const c of await db.query<{ i: number; part: number; free: boolean; named: boolean }>(
    `with w as (select * from jsonb_to_recordset($1::jsonb) as w(i int, name text, geometry bigint))
     select w.i, p.id as part, false as free, false as named from w join design_revision dr on dr.geometry_id = w.geometry join design d on d.latest_revision_id = dr.id join part_design pd on pd.design_id = d.id join part p on p.id = pd.part_id where p.merged_into is null and ($2::bigint[] is null or p.area_id = any($2))
     union select w.i, p.id, not exists (select 1 from part_design x where x.part_id = p.id and x.role = 'primary'), true from w join part_revision r on lower(r.name) = w.name join part p on p.latest_revision_id = r.id where p.merged_into is null and ($2::bigint[] is null or p.area_id = any($2))
     union select w.i, p.id, false, false from w join part_revision r on name_key(r.name) ~>=~ name_key(w.name) and name_key(r.name) ~<~ (name_key(w.name) || U&'\\FFFF') and substr(name_key(r.name), length(name_key(w.name)) + 1, 1) !~ '[0-9a-z]' join part p on p.latest_revision_id = r.id where length(name_key(w.name)) >= 6 and p.merged_into is null and ($2::bigint[] is null or p.area_id = any($2)) order by 1, 4, 2`, [JSON.stringify(lone), areas])) {
    const list = candidates.get(c.i) ?? candidates.set(c.i, []).get(c.i)!;
    if (!list.includes(c.part) && list.length < 5) list.push(c.part);
    if (c.named && c.free) named.set(c.i, named.has(c.i) ? -1 : c.part);
  }
  // Normteile heißen in jedem CAD anders: „DIN 912 - M8 x 35“ ist die vorhandene „Zylinderschraube ISO 4762 M8×35 – 8.8“
  for (const name of [...new Set(lone.filter(l => models[l.i]!.children.length === 0 && !candidates.has(l.i) && isStandard(l.name)).map(l => l.name))].slice(0, 200)) {
    const patterns = standardPatterns(name), hits = await db.query<{ id: number }>(`select p.id from part p join part_revision r on r.id = p.latest_revision_id where p.merged_into is null and ($1::bigint[] is null or p.area_id = any($1)) and ${patterns.map((_, n) => `r.name ~* $${n + 2}`).join(' and ')} order by (p.usage_state = 'blocked'), p.id limit 5`, [areas, ...patterns]);
    for (const l of lone) if (l.name === name && hits.length) candidates.set(l.i, hits.map(h => h.id));
  }
  const taken = new Set([...olds.values()].flatMap(o => o.partId ?? [])), rows: StoredRow[] = [];
  const link = (i: number): number | null => {
    const byNumber = tokens[i]!.map(t => partByNumber.get(t)).find(p => p && !taken.has(p.id))?.id ?? null, part = byNumber ?? ((named.get(i) ?? -1) > 0 ? named.get(i)! : null);
    if (part === null || taken.has(part)) return null;
    taken.add(part);
    return part;
  };
  for (const [i] of paths) {
    const m = models[i]!, r = result.models[i]!, old = r.design === null ? undefined : olds.get(r.design), uncertain = r.confidence < SURE, isNew = !old, part = old ? old.partId : link(i), extra = candidates.get(i) ?? [], visible = !old || seen(old.design);
    const note: Label | undefined = old && r.changed && old.state === 'released' ? { de: 'Der bisherige Stand ist freigegeben und bleibt unverändert. Der neue gehört zur nächsten Revision.', en: 'The current version is released and stays unchanged. The new one belongs to the next revision.' }
      : old?.outside && visible ? { de: `Gibt es schon als ${old.number}, wird hier mitverwendet.`, en: `Already exists as ${old.number} and is reused here.` } : undefined;
    rows.push({
      rowId: `m${i}`, about: 'model', kind: kindOf(i), path: paths.get(i)!, name: m.name, count: count[i]!, change: isNew ? 'new' : old.outside && !r.changed ? 'new' : r.changed && !(i !== root && !contentChanged(i)) ? 'changed' : moved.has(i) ? 'moved' : 'same', ...(old && visible && old.name !== m.name && { previous: old.name }),
      method: r.method, confidence: r.confidence, uncertain, designId: design[i]!, revisionId: state[i]!, pending: r.changed, isNew, partId: part, candidates: part !== null ? [...new Set([part, ...extra])] : extra, ...(m.number && { number: m.number }), ...(visible && note && { note }), ...(isNew && members.has(i) && { members: membersOf(members.get(i)!) }),
      decision: uncertain ? 'open' : part !== null ? 'link' : isNew && real.has(i) && input.createParts === 'propose' ? 'create' : 'ignore',
    });
  }
  function membersOf(list: Member[]): StoredRow['members'] { return list.map(m => ({ name: m.name, uids: m.places.map(p => uids[p.model]![p.child]!) })); }
  /** Ist am Modell selbst etwas anders oder braucht es nur wegen einer Rückfrage einen neuen Stand? */
  function contentChanged(i: number): boolean { return result.models[i]!.confidence < SURE || result.positions[i]!.some(p => p.change !== 'same' || p.previous !== undefined) || olds.get(design[i]!)!.positions.length !== models[i]!.children.length || !models[i]!.children.length; }
  let kept = 0, added = 0, uncertain = 0;
  for (const [i] of paths) models[i]!.children.forEach((c, n) => {
    const p = result.positions[i]![n]!;
    if (p.uid === null) { added++; return; }
    kept++;
    if (p.confidence >= SURE) return;
    uncertain++;
    rows.push({ rowId: `p${state[i]}.${uids[i]![n]}`, about: 'position', kind: kindOf(c.model), path: [...paths.get(i)!, models[i]!.name], name: c.name, count: 1, change: p.change === 'new' ? 'new' : p.change, ...(p.previous !== undefined && { previous: p.previous }), positionUid: uids[i]![n]!, method: p.method, confidence: p.confidence, uncertain: true, designId: design[c.model]!, revisionId: state[c.model]!, pending: false, isNew: false, partId: olds.get(design[c.model]!)?.partId ?? null, candidates: [], decision: 'open', parentRevisionId: state[i]! });
  });
  for (const { parent, position: p, dissolved } of result.removed) {
    const old = olds.get(p.design), from = olds.get(parent)!;
    if (!dissolved && old) rows.push({ rowId: `r${from.revision}.${p.uid}`, about: 'removed', kind: old.kind, path: [seen(parent) ? from.name : ''], name: seen(p.design) ? p.name : '', count: 1, change: 'removed', positionUid: p.uid, method: 'none', confidence: 1, uncertain: false, designId: p.design, revisionId: old.revision, pending: false, isNew: false, partId: old.partId, candidates: [], decision: 'ignore' });
  }
  const joined = rows.filter(r => r.members);
  if (joined.length) {
    const list = (more: string) => joined.slice(0, 5).map(r => `${r.count} × ${r.name}`).join(', ') + (joined.length > 5 ? more : '');
    converted.notes.push({ de: `Gleiche Formen sind zu je einem Bauteil zusammengefasst: ${list(' und weitere')}.`, en: `Identical shapes are combined into one part each: ${list(' and more')}.` });
  }
  const report: Stored = {
    job, state: 'proposed', fileName: file.name, fileId: file.id, areaId, kept, added, removed: result.removed.length, uncertain, hasStructure: converted.hasStructure, notes: converted.notes, rows,
    base: models.flatMap((m, i) => { const o = result.models[i]!.design === null ? undefined : olds.get(result.models[i]!.design!); return o && result.models[i]!.changed ? [{ design: o.design, revision: o.revision, version: o.version, kind: kindOf(i), next: state[i]!, ...(o.fromFile && o.name !== m.name && { name: m.name }) }] : []; }),
  };
  await db.query('update design_revision set import_report = $2::jsonb where id = $1', [state[root], JSON.stringify(report)]);
  return { designId: design[root]!, designRevisionId: state[root]! };
}

// ---------- Bericht ----------
interface Found { id: number; design: number; report: Stored }
async function findReport(ctx: Ctx, id: number, lock = false): Promise<Found> {
  const hit = await readJob(ctx.db, id);
  if (!hit || hit.job.kind !== IMPORT_JOB || (hit.createdBy !== ctx.actor.id && !ctx.actor.can('design.edit'))) throw new ProblemError('not_found');
  if (hit.job.state === 'failed') throw new ProblemError('conflict', { text: hit.job.error ?? { de: 'Der Import ist fehlgeschlagen.', en: 'The import has failed.' } });
  if (hit.job.state !== 'done') throw new ProblemError('conflict', text('Die Datei wird noch aufbereitet.', 'The file is still being processed.'));
  const { designRevisionId } = hit.job.result as { designRevisionId: number }, [row] = await ctx.db.query<{ design: number; report: Stored }>(`select design_id as design, import_report as report from design_revision where id = $1 ${lock ? 'for update' : ''}`, [designRevisionId]);
  if (!row?.report || !canSee(ctx.actor, row.report.areaId)) throw new ProblemError('not_found');
  return { id: designRevisionId, ...row };
}
/** Bauteile für den Bericht. Aus der Datenbank, denn beim Bestätigen sind neue Teile noch in keinem Index. */
async function partRows({ db, actor, config }: Ctx, ids: number[]): Promise<Map<number, PartRow>> {
  if (!ids.length) return new Map();
  const rows = await db.query<Omit<PartRow, 'thumbnail' | 'missing'> & { thumbnail: string | null }>(
    `select p.id, p.number, r.id as "revisionId", r.code as revision, r.state, r.name, p.class_key as "classKey", p.area_id as "areaId", p.usage_state as usage, r.updated_at as "updatedAt", p.attrs || r.attrs as attrs,
       (select min(coalesce(dr.thumbnail_sha256, g.thumbnail_sha256)) from revision_design rd join design_revision dr on dr.id = rd.design_revision_id left join geometry g on g.id = dr.geometry_id where rd.revision_id = r.id) as thumbnail
     from part p join part_revision r on r.id = p.latest_revision_id where p.id = any($1::bigint[])`, [ids]);
  return new Map(rows.filter(r => canSee(actor, r.areaId)).map(({ thumbnail, attrs, ...r }) => { const goal = goalOf(r.state); return [r.id, { ...r, missing: goal ? missingFor(config, { classKey: r.classKey, attrs }, goal).length : 0, attrs: {}, ...(thumbnail && { thumbnail }) }]; }));
}
async function present(ctx: Ctx, { id, design, report }: Found): Promise<ImportReport> {
  const parts = await partRows(ctx, [...new Set(report.rows.flatMap(r => [...r.partId !== null ? [r.partId] : [], ...r.candidates]))]);
  const pictures = new Map((await ctx.db.query<{ id: number; sha: string }>('select dr.id, coalesce(dr.thumbnail_sha256, g.thumbnail_sha256) as sha from design_revision dr left join geometry g on g.id = dr.geometry_id where dr.id = any($1::bigint[]) and coalesce(dr.thumbnail_sha256, g.thumbnail_sha256) is not null', [[...new Set(report.rows.map(r => r.revisionId))]])).map(r => [r.id, r.sha]));
  const rows = report.rows.map(({ about: _, revisionId, pending: _p, isNew: _n, partId, candidates, parentRevisionId: _r, number: _s, members, ...r }): ImportRow => ({ ...r, ...(members && { members: members.map(m => m.name) }), ...(pictures.has(revisionId) && { thumbnail: pictures.get(revisionId)! }), ...(partId !== null && parts.has(partId) && { part: parts.get(partId)! }), candidates: candidates.flatMap(c => parts.get(c) ?? []) }));
  const { state, fileName, kept, added, removed, uncertain, hasStructure, notes } = report;
  return { designId: design, designRevisionId: id, state, fileName, kept, added, removed, uncertain, hasStructure, notes, rows };
}
export const readReport = async (ctx: Ctx, { id }: { id: number }): Promise<ImportReport> => present(ctx, await findReport(ctx, id));

// ---------- Bestätigung ----------
/** Nimmt eine Zusammenfassung zurück: jedes Modell der Datei bekommt einen eigenen Stand mit derselben Form. Das erste behält den vorhandenen. */
async function splitRow({ db, actor }: Ctx, report: Stored, row: StoredRow, decision: Decision): Promise<void> {
  const [first, ...others] = row.members!, parents = report.rows.filter(r => r.about === 'model' && r.kind === 'assembly' && r.pending).map(r => r.revisionId), extra: StoredRow[] = [];
  const designs = await db.query<{ id: number; number: string }>('insert into design (number, name, kind, area_id, created_by) select w.number, w.name, $2, $3, $4 from jsonb_to_recordset($1::jsonb) as w(number text, name text) returning id, number', [JSON.stringify(others.map((m, n) => ({ number: `~${report.job}.${row.rowId}.${n}`, name: m.name }))), row.kind, report.areaId, actor.id]);
  const made = new Map(designs.map(d => [Number(d.number.split('.').at(-1)), d.id])), json = JSON.stringify(others.map((m, n) => ({ design: made.get(n), uids: m.uids })));
  const states = new Map((await db.query<{ id: number; design: number }>(
    `insert into design_revision (design_id, code, iteration, state, file_id, geometry_id, attrs, pending, created_by) select w.design, r.code, r.iteration, r.state, r.file_id, r.geometry_id, r.attrs, true, r.created_by from design_revision r, jsonb_to_recordset($1::jsonb) as w(design bigint) where r.id = $2 returning id, design_id as design`, [json, row.revisionId])).map(r => [r.design, r.id]));
  await db.query(
    `update design_position p set child_design_id = w.design, child_revision_id = r.id from jsonb_to_recordset($1::jsonb) as w(design bigint, uids jsonb) join design_revision r on r.design_id = w.design
     where p.parent_revision_id = any($2::bigint[]) and p.child_design_id = $3 and w.uids ? p.position_uid::text`, [json, parents, row.designId]);
  await db.query('update design set name = $2 where id = $1', [row.designId, first!.name]);
  others.forEach((m, n) => { const design = made.get(n)!, { members: _, ...rest } = row; extra.push({ ...rest, rowId: `${row.rowId}.${n + 1}`, name: m.name, count: m.uids.length, designId: design, revisionId: states.get(design)!, partId: null, candidates: [], decision }); });
  Object.assign(row, { name: first!.name, count: first!.uids.length, partId: null, candidates: [], decision });
  delete row.members;
  report.rows.splice(report.rows.indexOf(row) + 1, 0, ...extra);
}
export async function confirmImport(ctx: Ctx, { id, body }: Input<'importConfirm'>): Promise<ImportReport> {
  const { db, actor, requestId, config } = ctx, top = await findReport(ctx, id, true), { report } = top, json = (v: unknown) => JSON.stringify(v);
  demand(actor, 'design.edit', report.areaId);
  if (report.state === 'confirmed') throw new ProblemError('conflict', text('Dieser Import ist schon bestätigt.', 'This import has already been confirmed.'));
  if (report.state === 'replaced') throw new ProblemError('conflict', text('Inzwischen wurde eine neuere Datei eingelesen. Bitte deren Bericht bestätigen.', 'A newer file has been imported in the meantime. Please confirm that report.'));

  // Hat inzwischen jemand an einem der Modelle gearbeitet, passt der Vorschlag nicht mehr
  const designs = await db.query<{ id: number; number: string; area: number; latest: number; reservedBy: number | null; version: number; state: string; code: string }>(
    'select d.id, d.number, d.area_id as area, l.id as latest, d.reserved_by as "reservedBy", l.version, l.state, l.code from design d join design_revision l on l.id = d.latest_revision_id where d.id = any($1::bigint[]) order by d.id for update of d', [report.base.map(b => b.design)]);
  const now = new Map(designs.map(d => [d.id, d]));
  for (const b of report.base) {
    const d = now.get(b.design);
    if (!d || d.latest !== b.revision || d.version !== b.version) throw new ProblemError('conflict', text(`${d?.number ?? 'Ein Modell'} wurde seit dem Einlesen geändert. Bitte die Datei noch einmal einlesen.`, `${d?.number ?? 'A model'} has been changed since the import. Please import the file again.`));
    demand(actor, 'design.edit', d.area);
    await checkReserved(ctx, d);
  }
  await checkReview(db, report.base.map(b => b.design));

  // ----- Entscheidungen prüfen -----
  const given = new Map(body.decisions.map((d, n) => [d.rowId, { ...d, n }])), known = new Set(report.rows.map(r => r.rowId)), errors: Field[] = [];
  const fail = (path: string, code: string, de: string, en: string) => { errors.push({ path, code, message: { de, en } }); };
  for (const row of [...report.rows]) {
    const d = given.get(row.rowId);
    if (!d?.split) continue;
    if (!row.members) fail(`decisions.${d.n}.split`, 'invalid', `„${row.name}“ ist nicht neu zusammengefasst und lässt sich hier nicht trennen.`, `“${row.name}” has not been newly combined and cannot be split here.`);
    else if (d.decision === 'link' || d.create) fail(`decisions.${d.n}.split`, 'invalid', `Getrennte Modelle bekommen je ein eigenes Bauteil. „${row.name}“ lässt sich deshalb nicht zugleich zuordnen.`, `Split models each get their own part, so “${row.name}” cannot be assigned at the same time.`);
    else await splitRow(ctx, report, row, d.decision);
  }
  body.decisions.forEach((d, n) => { if (!known.has(d.rowId)) fail(`decisions.${n}.rowId`, 'not_found', 'Diese Zeile gibt es nicht.', 'This row does not exist.'); });
  const open = report.rows.filter(r => r.decision === 'open' && !given.has(r.rowId));
  if (open.length) fail('decisions', 'required', `Bei ${open.length === 1 ? 'einer unsicheren Zeile' : `${open.length} unsicheren Zeilen`} fehlt noch die Entscheidung.`, `${open.length === 1 ? 'One uncertain row still needs' : `${open.length} uncertain rows still need`} a decision.`);
  const apart = new Set<StoredRow>(), create: { row: StoredRow; input: Partial<NewPart>; at: number | null }[] = [], links = new Map<StoredRow, number>(), reference: StoredRow[] = [], used = new Map<number, StoredRow>();
  for (const row of report.rows) {
    const d = given.get(row.rowId), decision = d?.decision ?? row.decision, path = d ? `decisions.${d.n}` : 'decisions';
    if (d?.same === false) { if (row.uncertain) apart.add(row); else fail(`${path}.same`, 'invalid', 'Dieser Treffer ist eindeutig und lässt sich nicht trennen.', 'This match is certain and cannot be separated.'); }
    if (row.about !== 'model') { row.decision = decision; continue; }
    const own = apart.has(row) || row.isNew ? null : row.partId;   // Bauteil, das schon am Modell hängt
    if (decision === 'create') { if (own !== null) fail(`${path}.decision`, 'invalid', `„${row.name}“ hat schon ein Bauteil.`, `“${row.name}” already has a part.`); else create.push({ row, input: d?.create ?? {}, at: d?.create ? d.n : null }); }
    else if (decision === 'link') {
      const part = d?.partId ?? (apart.has(row) ? null : row.partId);
      // Bei einem Modell ohne Bauteil heißt „verknüpfen“ nur: der Treffer stimmt
      if (part === null) { if (row.isNew || apart.has(row)) fail(`${path}.partId`, 'required', `Bitte ein Bauteil für „${row.name}“ auswählen.`, `Please select a part for “${row.name}”.`); }
      else {
        const other = used.get(part);
        if (other) fail(`${path}.partId`, 'invalid', `Dasselbe Bauteil ist auch „${other.name}“ zugeordnet.`, `The same part is also assigned to “${other.name}”.`);
        used.set(part, row);
        if (part !== own) links.set(row, part);
      }
    } else if (decision === 'reference') reference.push(row);
    row.decision = decision;
  }
  if (errors.length) throw new ProblemError('validation', { fields: errors.slice(0, 200) });

  // ----- Getrennte Treffer: neues Modell oder neuer Einbauort -----
  for (const row of apart) if (row.about === 'position') { await db.query('update design_position set position_uid = gen_random_uuid() where parent_revision_id = $1 and position_uid = $2::uuid', [row.parentRevisionId, row.positionUid]); report.kept--; report.added++; report.removed++; }
  let nr = 0;
  for (const row of apart) if (row.about === 'model') {
    const [d] = await db.query<{ id: number }>('insert into design (number, name, kind, area_id, created_by) values ($1, $2, $3, $4, $5) returning id', [`~${report.job}.x${nr++}`, row.name, row.kind, report.areaId, actor.id]);
    await db.query('update design_revision set design_id = $2 where id = $1', [row.revisionId, d!.id]);
    const places = await db.query('update design_position p set child_design_id = $2, position_uid = gen_random_uuid() from design_revision r where r.id = p.parent_revision_id and r.pending and p.child_revision_id = $1 returning 1 as ok', [row.revisionId, d!.id]);
    await db.query('update design_position set position_uid = gen_random_uuid() where parent_revision_id = $1', [row.revisionId]);
    report.base = report.base.filter(b => b.design !== row.designId);
    report.kept -= places.length; report.added += places.length; report.removed += places.length;
    Object.assign(row, { designId: d!.id, isNew: true, partId: null });
  }
  const states = report.rows.filter(r => r.about === 'model' && r.pending), ids = states.map(r => r.revisionId);
  if (reference.length) await db.query("update design_position p set is_reference = true from design_revision r where r.id = p.parent_revision_id and r.state = 'in_work' and p.parent_revision_id = any($1::bigint[]) and p.child_design_id = any($2::bigint[])", [report.rows.filter(r => r.about === 'model' && r.kind === 'assembly').map(r => r.revisionId), reference.map(r => r.designId)]);

  // ----- Stand festlegen: gleiche Revision, solange sie in Arbeit ist, sonst die nächste -----
  const next = await db.query<{ design: number; code: string; iteration: number; locked: boolean; seq: number; scheme: string | null; codes: number }>(
    `select l.design_id as design, l.code, is_locked(l.state) as locked, (select max(x.iteration) from design_revision x where x.design_id = l.design_id and x.code = l.code and not x.pending) as iteration, coalesce(r.seq, 0) as seq, p.class_key as scheme, (select count(distinct x.code)::int from design_revision x where x.design_id = l.design_id and not x.pending) as codes
     from design d join design_revision l on l.id = d.latest_revision_id left join lateral (select part_id from part_design where design_id = d.id and role = 'primary' order by part_id limit 1) pd on true left join part p on p.id = pd.part_id left join part_revision r on r.id = p.latest_revision_id where d.id = any($1::bigint[])`, [report.base.map(b => b.design)]);
  const target = new Map(next.map(n => {
    const scheme = config.classes.find(c => c.key === n.scheme)?.revisionScheme, alphabet = config.revisionSchemes.find(s => s.key === scheme)?.alphabet ?? 'ABCDEFGHJKLMNPRTUVWY';
    return [n.design, n.locked ? { code: revisionCode(alphabet, (n.seq || n.codes) + 1), iteration: 1 } : { code: n.code, iteration: n.iteration + 1 }];
  }));
  const settled = states.map(r => ({ id: r.revisionId, design: r.designId, ...(target.get(r.designId) ?? { code: 'A', iteration: 1 }) }));
  await db.query('update design_revision r set pending = false, code = w.code, iteration = w.iteration from jsonb_to_recordset($1::jsonb) as w(id bigint, code text, iteration int) where r.id = w.id', [json(settled)]);
  await db.query('update design_position set child_revision_id = null where parent_revision_id = any($1::bigint[]) and child_revision_id is not null', [ids]);
  await db.query('update design d set latest_revision_id = w.id, version = version + 1 from jsonb_to_recordset($1::jsonb) as w(id bigint, design bigint) where d.id = w.design', [json(settled)]);
  await db.query('update design d set name = coalesce(w.name, d.name), kind = w.kind from jsonb_to_recordset($1::jsonb) as w(design bigint, name text, kind text) where d.id = w.design', [json(report.base)]);

  // ----- Bauteile -----
  const plan = create.map(({ row, input, at }) => ({ row, at, input: { classKey: guessClass(config, row.name, row.kind) ?? '', areaId: report.areaId, name: row.name, attrs: {}, ...(at === null && { duplicateNote: `Aus „${report.fileName}“ eingelesen` }), ...input, designRevisionId: row.revisionId } satisfies NewPart }));
  const make = async (list: typeof plan, pathOf: (path: string) => string) => {
    if (!list.length) return;
    const made = await createParts(ctx, list.map(p => p.input)).catch((error: unknown) => {
      throw error instanceof ProblemError && error.fields ? new ProblemError(error.code, { text: error.text, ...(error.current !== undefined && { current: error.current }), fields: error.fields.map(f => ({ ...f, path: pathOf(f.path) })) }) : error;
    });
    list.forEach(({ row }, i) => { row.partId = made[i]!.partId; });
  };
  const proposed = plan.filter(p => p.at === null);
  await make(proposed, path => { const [, i, rest] = /^(?:(\d+)\.)?(.*)$/.exec(path)!; return `rows.${proposed[Number(i ?? 0)]!.row.rowId}.${rest}`; });
  // Wer selbst Angaben macht, bekommt auch die Rückfrage bei ähnlichen Teilen
  for (const p of plan) if (p.at !== null) await make([p], path => `decisions.${p.at}.create.${path}`);
  if (links.size) {
    const list = [...links].map(([row, partId]) => ({ design: row.designId, state: row.revisionId, parts: [{ partId, role: 'primary' as const }] }));
    await linkParts(ctx, list.filter((_, i) => [...links.keys()][i]!.isNew));
    await linkParts(ctx, list.filter((_, i) => ![...links.keys()][i]!.isNew), true);
    for (const [row, partId] of links) row.partId = partId;
  }
  // Bauteile, deren Revision in Arbeit ist, zeigen ab jetzt auf den neuen Stand
  const onward = json(settled.filter(s => target.has(s.design)));
  await db.query("delete from revision_design rd using jsonb_to_recordset($1::jsonb) as w(id bigint, design bigint), design_revision dr, part_revision r where dr.design_id = w.design and dr.id <> w.id and rd.design_revision_id = dr.id and r.id = rd.revision_id and r.state = 'in_work'", [onward]);
  await db.query("insert into revision_design (revision_id, design_revision_id) select r.id, w.id from jsonb_to_recordset($1::jsonb) as w(id bigint, design bigint) join part_design pd on pd.design_id = w.design join part p on p.id = pd.part_id join part_revision r on r.id = p.latest_revision_id where r.state = 'in_work' on conflict do nothing", [onward]);

  // ----- Nummern: mit Bauteil heißt das Modell wie das Teil -----
  const numberless = report.rows.filter(r => r.about === 'model' && r.isNew), partNumber = new Map((await db.query<{ id: number; number: string }>('select id, number from part where id = any($1::bigint[])', [numberless.flatMap(r => r.partId ?? [])])).map(p => [p.id, p.number]));
  const numbers = await designNumbersFor(db, numberless.map(r => r.partId === null ? null : partNumber.get(r.partId) ?? null), ctx.now);
  await db.query('update design d set number = w.number from jsonb_to_recordset($1::jsonb) as w(id bigint, number text) where d.id = w.id', [json(numberless.map((r, i) => ({ id: r.designId, number: numbers[i] })))]);

  const partOf = new Map((await db.query<{ design: number; part: number }>("select design_id as design, min(part_id) as part from part_design where design_id = any($1::bigint[]) and role = 'primary' group by 1", [settled.map(s => s.design)])).map(r => [r.design, r.part])), before = new Map(report.base.map(b => [b.design, b.revision]));
  await recordAll(db, settled.map(s => ({ actorId: actor.id, requestId, objectType: 'design_revision', objectId: s.id, ...(partOf.has(s.design) && { partId: partOf.get(s.design)! }), action: 'imported', ...(before.has(s.design) && { before: { from: before.get(s.design) } }), after: { designId: s.design, code: s.code, iteration: s.iteration, file: report.fileName } })));
  const assemblies = states.filter(r => r.kind === 'assembly').map(r => r.revisionId);
  if (assemblies.length) await askThumbnails(db, assemblies, actor.id);
  report.state = 'confirmed';
  await db.query('update design_revision set import_report = $2::jsonb where id = $1', [top.id, json(report)]);
  return present(ctx, { id: top.id, design: settled.find(s => s.id === top.id)!.design, report });
}
