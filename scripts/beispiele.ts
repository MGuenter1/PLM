// Schreibt packages/contracts/src/examples.ts neu: ein Durchgang durch alle Routen am erfundenen Getriebe SG-200, mit echten Anfragen und Antworten.
// Nötig nach einer Änderung am Vertrag: npm run beispiele
import { writeFileSync } from 'node:fs';
import { routes, type Input, type Output, type RouteName } from '@plm/contracts';
import { designJobs, ProblemError, toProblem } from '@plm/core';
import { fakeConverter, model } from '@plm/testdata/fake-converter';
import { buildTemplates, startSystem, until } from '@plm/testdata/testing';

const place = (x: number) => [1, 0, 0, x, 0, 1, 0, 0, 0, 0, 1, 0];
const converter = fakeConverter(new Map([['halter.step', () => ({ sizes: [8], models: [model('Halter', -1, [[1, 'Lasche:1', place(0)], [1, 'Lasche:2', place(9)]]), model('Lasche', 0)] })]]));
await buildTemplates();
const s = await startSystem({ jobs: designJobs(converter) }), { part, revision, user } = s, alex = user['dev:alle'], area = { getriebe: 1, normteile: 2 };
for (const a of await s.db.query<{ id: number; key: string }>('select id, key from area')) if (a.key in area) area[a.key as keyof typeof area] = a.id;

type Saved = { params?: object; query?: object; body?: unknown; response: unknown; shortened?: true };
const saved: Partial<Record<RouteName, Saved>> = {}, errors: Record<string, unknown> = {};
const call = async <N extends RouteName>(name: N, input: Omit<Input<N>, 'body'> & { body?: Input<N>['body'] }, userId = alex): Promise<Output<N>> => await s.app.callRaw(name, { body: {}, ...input as object }, { userId }) as Output<N>;

/** Spaltenweise Antworten verweisen mit Stellen aufeinander und bleiben deshalb ganz */
const WHOLE = new Set<RouteName>(['ebomTree', 'scene', 'partsMatch', 'partsValues']);
function shorten(value: unknown, note: () => void, key = ''): unknown {
  if (Array.isArray(value)) { const most = key === 'revisions' ? Infinity : value.every(v => typeof v !== 'object') ? 12 : 2; if (value.length > most) note(); return value.slice(0, most).map(v => shorten(v, note)); }
  if (typeof value !== 'object' || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v, note, k)]));
}
/** Ruft auf und hält Anfrage und Antwort als Beispiel fest */
async function show<N extends RouteName>(name: N, input: Omit<Input<N>, 'body'> & { body?: Input<N>['body'] }): Promise<Output<N>> {
  const sent = structuredClone(input) as Record<string, unknown>, out = await call(name, input), r = routes[name];
  let cut = false as boolean;
  const short = (v: unknown) => WHOLE.has(name) ? v : shorten(v, () => { cut = true; });
  const pick = (schema: { properties?: object }) => { const keys = Object.keys(schema.properties ?? {}).filter(k => sent[k] !== undefined); return keys.length ? Object.fromEntries(keys.map(k => [k, sent[k]])) : undefined; };
  const params = pick(r.params), query = pick(r.query), response = short(out);
  saved[name] = { ...(params && { params }), ...(query && { query }), ...(sent.body !== undefined && { body: name === 'draftPut' ? short(sent.body) : sent.body }), response, ...(cut && { shortened: true as const }) };
  return out;
}
async function fail<N extends RouteName>(as: string, name: N, input: Omit<Input<N>, 'body'> & { body?: unknown }, userId = alex) {
  try { await call(name, input as never, userId); } catch (e) { errors[as] = shorten(toProblem(e, crypto.randomUUID()), () => {}); return; }
  throw new Error(`${name} sollte mit ${as} scheitern`);
}
async function upload(name: string, text: string, asExample = false): Promise<number> {
  const bytes = new TextEncoder().encode(text), begin = { body: { name, size: bytes.byteLength } }, started = await (asExample ? show : call)('uploadStart', begin);
  if (!('received' in started)) throw new Error('Diese Datei gibt es schon');
  await s.app.writeChunk(started.id, 0, bytes, { userId: alex });
  return (await (asExample ? show : call)('uploadFinish', { upload: started.id })).id;
}
const finished = async (id: number) => { await until(async () => { const { state } = await call('jobGet', { id }); if (state === 'failed') throw new Error(`Auftrag ${id} ist gescheitert`); return state === 'done'; }); return id; };
const wave = revision['100400B']!, shaft = revision['100300C']!, gearbox = revision['100100B']!, wheel = part['100411']!, wheelB = revision['100411B']!, wheelC = revision['100411C']!;

// ---------- Lesen ----------
await show('configGet', {}); await show('people', {});
await show('partGet', { id: wheel, rule: 'latest' }); await show('partHistory', { id: wheel, limit: 2 }); await show('revisionCompare', { id: wheelB, other: wheelC });
const filters = [{ key: '$class', op: 'in' as const, values: ['zahnrad'] }, { key: 'zaehnezahl', op: 'range' as const, min: 50 }];
const hits = await show('partsQuery', { body: { filters, sort: [{ key: '$number', dir: 'asc' }], columns: ['werkstoff', 'masse', 'zaehnezahl'], facets: ['werkstoff'], offset: 0, limit: 50 } }), ids = hits.rows.map(r => r.revisionId);
await show('partsRows', { body: { revisionIds: ids.slice(0, 1), columns: ['werkstoff', 'masse'] } }); await show('partsMatch', { body: { filters } }); await show('partsValues', { body: { revisionIds: [...ids, gearbox], key: 'masse' } }); await show('suggest', { q: 'zahnrad', limit: 5 });
await show('ebomLines', { id: wave, rule: 'latest' }); await show('ebomTree', { id: shaft, rule: 'latest', depth: 1 }); await show('ebomTotals', { id: wave }); await show('whereUsed', { id: wheel, all: true });
await show('bomCompare', { body: { left: { kind: 'ebom', revisionId: revision['100400A']!, rule: 'as_released' }, right: { kind: 'ebom', revisionId: wave, rule: 'latest' }, multiLevel: true } });
await show('alignmentGet', { id: wave }); await show('alignmentTree', { id: gearbox });
await show('duplicates', { body: { classKey: 'lager', name: 'Rillenkugellager 6306', attrs: { innendurchmesser: 30, aussendurchmesser: 72 }, limit: 5 } });
await show('namePreview', { body: { classKey: 'zylinderschraube', attrs: { norm: 'iso_4762', gewinde: 'm8', laenge: 35, festigkeitsklasse: '8_8' } } });
await show('designList', { text: 'zahnrad', kind: 'part', limit: 10 });
const wheelModel = (await call('partGet', { id: wheel })).revision.designs[0]!;
await show('designGet', { id: wheelModel.designId });
const scene = await show('scene', { id: wheelModel.designRevisionId }); await show('features', { id: scene.shapes[0]!.geometryId });
await show('changeGet', { id: 1 }); await show('changeImpact', { id: 1 });

// ---------- Bauteil anlegen und pflegen ----------
const made = await show('partCreate', { body: { classKey: 'zahnrad', areaId: area.getriebe, attrs: { werkstoff: '16mncr5', zaehnezahl: 32, modul: 2.25, breite: 24, verzahnungsqualitaet: 'din_7' } } }), gear = made.part.id;
let now = await show('revisionPatch', { id: made.revision.id, body: { version: made.revision.version, set: { masse: 0.62, waermebehandlung: 'einsatzgehaertet', haerte: { min: 58, max: 62 }, haertetiefe: 0.6, bemerkung: null } } });
await fail('conflict', 'revisionPatch', { id: made.revision.id, body: { version: made.revision.version, set: { masse: 0.6 } } });
await fail('validation', 'revisionPatch', { id: made.revision.id, body: { version: now.revision.version, set: { zaehnezahl: 'viele' } } });
await fail('not_found', 'partGet', { id: 999999 }); await fail('forbidden', 'partPatch', { id: gear, body: { version: 1, usage: 'blocked' } }, user['dev:leser']);
errors.unauthenticated = toProblem(new ProblemError('unauthenticated'), crypto.randomUUID()); errors.too_many = toProblem(new ProblemError('too_many'), crypto.randomUUID());
await show('partPatch', { id: gear, body: { version: now.part.version, set: { bestellnummer: 'ZR-3225', lieferzeit: 20 }, usage: 'active' } });
const drawing = await upload('zahnrad-z32.pdf', '%PDF-1.7 Beispiel', true), withDrawing = await show('attachmentAdd', { id: now.revision.id, body: { fileId: drawing, kind: 'drawing', title: 'Fertigungszeichnung' } });
await show('attachmentRemove', { id: now.revision.id, attachment: withDrawing.attachments[0]!.id });
now = await call('partGet', { id: gear }); await show('revisionTransition', { id: now.revision.id, body: { version: now.revision.version, to: 'in_review', comment: 'Maße geprüft' } });
await show('revisionCreate', { id: part['100310']!, body: { fromRevisionId: revision['100310B']!, reason: 'Nut für Sicherungsring ergänzt' } });
const bulk = await show('bulkPreview', { body: { selection: { revisionIds: [wheelC, revision['100410B']!] }, set: { toleranz: (await call('configGet', {})).lists.find(l => l.key === 'toleranz')!.items[0]!.key }, onReleased: 'skip' } });
const bulkDone = await show('bulkExecute', { body: { token: bulk.token } }); await show('bulkUndo', { body: { token: bulkDone.undoToken! } });
await show('partReplace', { id: part['100416']!, body: { withPartId: part['100413']!, dryRun: true } });
const twin = await call('partCreate', { body: { classKey: 'normteil', areaId: area.normteile, name: 'Ringschraube M10', attrs: { norm: 'din_580' }, duplicateNote: 'Aus einer alten Liste übernommen' } });
const before = await call('ebomLines', { id: wave }), used = await call('ebomEdit', { id: wave, body: { version: before.version, ops: [{ op: 'add', partId: twin.part.id, quantity: 1 }] } });
await show('partMerge', { id: twin.part.id, body: { intoPartId: part['100217']!, dryRun: true } });
await call('ebomEdit', { id: wave, body: { version: used.version, ops: used.undo } }); await show('partDelete', { id: twin.part.id });

// ---------- Stückliste und Abgleich ----------
const sheet = await call('ebomLines', { id: wave }), screw = sheet.lines[0]!;
const edited = await show('ebomEdit', { id: wave, body: { version: sheet.version, ops: [{ op: 'add', partId: part['100602']!, quantity: 0.01, unit: 'l' }, { op: 'update', lineUid: screw.lineUid, findNo: 15 }] } });
await show('ebomEditMany', { body: { edits: [{ revisionId: wave, version: edited.version, ops: edited.undo }] } });
const open = await call('alignmentGet', { id: shaft }), row = open.rows.find(r => r.deviation === 'quantity')!;
await show('alignmentException', { id: shaft, body: { version: open.version, rowId: row.rowId, reason: 'Zwei Schrauben liefert der Kunde bei' } });
const again = await call('alignmentGet', { id: wave }), other = again.rows.find(r => r.deviation === 'only_design')!;
await show('alignmentApply', { id: wave, body: { version: again.version, rowIds: [other.rowId], dryRun: true } });
await show('alignmentTreeApply', { id: gearbox, body: { items: [{ revisionId: wave, version: again.version, rowIds: [other.rowId] }], dryRun: true } });
await fail('checks_failed', 'baselineCreate', { body: { name: 'Prototyp 2', rootRevisionId: gearbox, rule: 'latest' } });
await show('baselineCreate', { body: { name: 'Auslieferung 1', rootRevisionId: revision['100100A']!, rule: 'as_released', note: 'Stand für den ersten Kunden' } }); await show('baselineList', { id: part['100100']! });

// ---------- 3D ----------
const bracket = await show('designCreate', { body: { name: 'Motorkonsole', kind: 'assembly', areaId: area.getriebe } });
await show('designEdit', { id: bracket.latestRevisionId, body: { version: bracket.revisions[0]!.version, ops: [{ op: 'add', designId: wheelModel.designId, name: 'Zahnrad:1', transform: place(25) }] } });
const fresh = await call('designGet', { id: bracket.id }); await show('designParts', { id: bracket.id, body: { version: fresh.version, parts: [{ partId: part['100110']!, role: 'primary' }] } });
await show('designReserve', { id: bracket.id, body: { reserve: true } });
const job = await show('importStart', { body: { fileId: await upload('halter.step', 'ISO-10303-21;'), areaId: area.getriebe, unit: 'mm', createParts: 'propose' } }); await finished(job.id);
const report = await show('importReport', { id: job.id }); await show('importConfirm', { id: job.id, body: { decisions: report.rows.slice(0, 1).map(r => ({ rowId: r.rowId, decision: 'ignore' as const })) } });

// ---------- Änderungen und Mitteilungen ----------
const change = await show('changeCreate', { body: { title: 'Ritzelwelle mit Sicherungsring', description: 'Der Ring hält das Lager auch bei Stößen.', areaId: area.getriebe, dueOn: '2027-03-15', addParts: [{ partId: part['100310']!, action: 'revise' }] } });
const patched = await show('changePatch', { id: change.id, body: { version: change.version, title: 'Ritzelwelle mit Sicherungsring DIN 471', dueOn: '2027-03-31' } });
await show('changeList', { open: true, limit: 2 });
await show('changeTransition', { id: change.id, body: { version: patched.version, to: 'cancelled', comment: 'Geht in Ä-0001 auf' } });
const word = await show('commentCreate', { id: wheel, body: { body: 'Reicht die Breite für 200 Nm?', revisionId: wheelC } }); await show('commentList', { id: wheel });
await show('subscribe', { id: wheel, body: { on: true } });
await call('commentCreate', { id: wheel, body: { body: 'Ja, mit 30 mm ist Reserve da.', parentId: word.id } }, user['dev:konstruktion']);
await show('commentResolve', { id: word.id });
const notes = await show('notificationList', { limit: 2 }); await show('notificationRead', { body: { upTo: notes[0]?.id ?? 1 } }); await show('workList', {});

// ---------- Tabellen und eigene Ansichten ----------
const table = await upload('bauteile.csv', 'Nummer;Benennung;Bestellnummer\r\n100217;Ringschraube DIN 580 M10;RS-10-A\r\n;Ringschraube DIN 580 M12;RS-12\r\n'), body = { fileId: table, target: 'parts' as const, areaId: area.normteile, classKey: 'normteil', mapping: { Nummer: '$number', Benennung: '$name', Bestellnummer: 'bestellnummer' } };
await show('tableImport', { body: { ...body, dryRun: true } });
const output = await show('exportStart', { body: { kind: 'ebom', format: 'xlsx', revisionId: gearbox, rule: 'latest', multiLevel: true, columns: ['werkstoff', 'masse'] } }); await finished(output.id); await show('jobGet', { id: output.id });
const view = await show('viewSave', { body: { name: 'Zahnräder', target: 'parts', definition: { filters, columns: ['werkstoff', 'masse'] }, shared: 'private' } }); await show('viewList', { target: 'parts' }); await show('viewDelete', { id: view.id });
await show('mePatch', { body: { locale: 'de' } });

// ---------- Verwaltung ----------
await show('configReleases', {});
const draft = await show('draftGet', {}), snapshot = { ...draft.snapshot, attributes: draft.snapshot.attributes.map(a => a.key === 'werkstoff' ? { ...a, help: { de: 'Kurzname nach Norm', en: 'Short name by standard' } } : a) };
const put = await show('draftPut', { body: { version: draft.version, snapshot } }); await show('draftCheck', {}); await show('draftPublish', { body: { version: put.version, note: 'Hilfe zum Werkstoff ergänzt' } });
await show('configRestore', { id: (await call('configReleases', {})).find(r => r.state === 'published')!.id }); await show('draftDiscard', {});
const hook = await show('webhookSave', { body: { url: 'https://erp.example.com/plm', events: ['revision.state', 'ebom.changed'], active: true } }); await show('webhookTest', { id: hook.webhook.id }); await show('webhookList', {}); await show('webhookDelete', { id: hook.webhook.id });
const person = await show('userCreate', { body: { displayName: 'Lou Beispiel', email: 'lou@example.com', roles: [{ roleKey: 'designer', areaId: area.getriebe }] } });
await show('userSave', { id: person.id, body: { active: true, roles: [{ roleKey: 'reader', areaId: null }] } }); await show('userInvite', { id: person.id }); await show('userList', {});
await show('roleSave', { key: 'einkauf', body: { key: 'einkauf', label: { de: 'Einkauf', en: 'Purchasing' }, permissions: ['read', 'comment'] } });
await show('areaSave', { body: { key: 'motoren', name: { de: 'Motoren', en: 'Motors' }, restricted: false, active: true } });
const token = await show('tokenCreate', { body: { name: 'ERP-Abgleich', userId: user['dev:stueckliste'], expiresAt: '2099-12-31T00:00:00.000Z' } }); await show('tokenList', {}); await show('tokenRevoke', { id: token.token.id });
await show('auditList', { limit: 2, objectType: 'revision' }); await show('auditCheck', {}); await show('systemStatus', {});
// Welche Aufrufe dort stehen, hängt vom Tempo dieses Laufs ab
(saved.systemStatus!.response as Output<'systemStatus'>).calls = [{ route: 'partGet', count: 4, errors: 0, p95Ms: 12 }, { route: 'partsQuery', count: 1, errors: 0, p95Ms: 12 }];
await s.stop();

const missing = (Object.keys(routes) as RouteName[]).filter(name => !saved[name]);
if (missing.length) throw new Error(`Ohne Beispiel: ${missing.join(', ')}`);

// Was bei jedem Lauf anders wäre oder wie ein Geheimnis aussieht, bekommt einen festen Wert
const started = Date.now() - 3_600_000, uids = new Map<string, string>(), SECRETS: Record<string, string> = { secret: 'hier-steht-das-geheimnis', token: 'hier-steht-der-token', undoToken: 'hier-steht-der-token', seal: '0'.repeat(64) };
const FIXED: Record<string, unknown> = { tookMs: 1.2, p95Ms: 12, seconds: 1, memoryBytes: 180_000_000, usedBytes: 52_000_000, freeBytes: 80_000_000_000 };
const steady = (value: unknown, key = ''): unknown => {
  if (Array.isArray(value)) return value.map(v => steady(v));
  if (typeof value === 'object' && value !== null) return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, steady(v, k)]));
  if (typeof value === 'number') return FIXED[key] ?? value;
  if (typeof value !== 'string') return value;
  if (SECRETS[key]) return SECRETS[key];
  if (/^\d{4}-\d\d-\d\dT/.test(value)) return Math.abs(Date.parse(value) - started) < 7_200_000 ? '2027-01-04T09:30:00.000Z' : Date.parse(value) > started && !value.startsWith('2099') ? '2027-01-05T09:30:00.000Z' : value;
  return value.replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\b/g, id => uids.get(id) ?? uids.set(id, `00000000-0000-4000-8000-${String(uids.size + 1).padStart(12, '0')}`).get(id)!);
};
const list = (all: object) => Object.entries(all).map(([name, e]) => `  ${name}: ${JSON.stringify(steady(e))},`).join('\n');
const ordered = Object.fromEntries((Object.keys(routes) as RouteName[]).map(name => [name, saved[name]]));
writeFileSync(new URL('../packages/contracts/src/examples.ts', import.meta.url), `// Erzeugt mit \`npm run beispiele\`, nie von Hand ändern. Echte Anfragen und Antworten am erfundenen Getriebe SG-200.
import type { Problem, RouteName } from './index.ts';

/** \`shortened\`: lange Listen sind auf die ersten Einträge gekürzt */
export interface Example { params?: Record<string, unknown>; query?: Record<string, unknown>; body?: unknown; response: unknown; shortened?: true }
export const EXAMPLES: Record<RouteName, Example> = {
${list(ordered)}
};
export const ERRORS: Record<string, Problem> = {
${list(errors)}
};
`);
console.log(`${Object.keys(ordered).length} Routen, ${Object.keys(errors).length} Fehler`);
process.exit(0);
