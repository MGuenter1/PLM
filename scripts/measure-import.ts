// Misst das Ausgeben und Einlesen vieler Bauteile und einer großen Stückliste.
// Aufruf gegen PostgreSQL: PLM_TEST_PG=postgres://… node scripts/measure-import.ts [Zeilen]
import type { ExportResult, Input, RouteName, StartExport } from '@plm/contracts';
import { buildTemplates, startSystem, until } from '@plm/testdata/testing';

const rows = Number(process.argv[2] ?? 20_000), PARENTS = 40;
await buildTemplates();
const s = await startSystem({ checkOutput: false }), userId = s.user['dev:alle'];
const call = <N extends RouteName>(name: N, input: Input<N>) => s.app.call(name, input, { userId });
const timed = async <T>(what: string, run: () => Promise<T>): Promise<T> => { const t = performance.now(), out = await run(); console.log(`${what.padEnd(58)} ${((performance.now() - t) / 1000).toFixed(2)} s`); return out; };
async function upload(name: string, text: string): Promise<number> {
  const bytes = new TextEncoder().encode(text), start = await call('uploadStart', { body: { name, size: bytes.byteLength } });
  if ('sha256' in start) return start.id;
  for (let nr = 0; nr * start.chunkSize < bytes.byteLength; nr++) await s.app.writeChunk(start.id, nr, bytes.slice(nr * start.chunkSize, (nr + 1) * start.chunkSize), { userId });
  return (await call('uploadFinish', { upload: start.id, body: {} })).id;
}
async function run(what: string, fileId: number, body: Omit<Input<'tableImport'>['body'], 'fileId' | 'dryRun'>) {
  const check = await timed(`${what}: Prüflauf`, () => call('tableImport', { body: { ...body, fileId, dryRun: true } }));
  if (check.errors.length) console.log(check.errors.slice(0, 3));
  const done = await timed(`${what}: einlesen`, () => call('tableImport', { body: { ...body, fileId, dryRun: false, token: check.token } }));
  console.log(`  neu ${done.created}, geändert ${done.updated}, unverändert ${done.unchanged}, fehlerhaft ${done.failed}`);
}
const exported = async (body: StartExport) => { const { id } = await call('exportStart', { body }); await until(async () => (await call('jobGet', { id, body: {} })).state !== 'running' && (await call('jobGet', { id, body: {} })).state !== 'waiting', 120_000); return (await call('jobGet', { id, body: {} })).result as ExportResult; };

const head = 'Nummer;Benennung;Klasse;Bereich;Werkstoff;Länge [mm];Durchmesser [mm];Masse [kg]', line = (i: number, plus: number) => `IMP-${i};Bolzen Größe ${i};Drehteil;Getriebe;C45;${String(10 + i % 300 + plus).replace('.', ',')};${8 + i % 40};${(.1 + i % 97 / 100).toFixed(2).replace('.', ',')}`;
const list = (plus: number) => `${head}\n${Array.from({ length: rows }, (_, i) => line(i, plus)).join('\n')}\n`;
await run(`${rows} neue Bauteile aus CSV`, await upload('neu.csv', list(0)), { target: 'parts' });
await run(`${rows} Bauteile ändern`, await upload('aenderung.csv', list(.5)), { target: 'parts' });
const query = { text: 'Bolzen Größe', filters: [], sort: [{ key: '$number', dir: 'asc' as const }], columns: [], facets: [], offset: 0, limit: 0 }, columns = ['werkstoff', 'laenge', 'durchmesser', 'masse'];
const file = await timed(`${rows} Bauteile als Excel ausgeben`, () => exported({ kind: 'parts', format: 'xlsx', query, columns }));
console.log(`  ${file.rows} Zeilen, ${(file.size / 1e6).toFixed(1)} MB`);
await run('dieselbe Excel-Datei wieder einlesen', file.fileId, { target: 'parts' });

await run('Baugruppen anlegen', await upload('bg.csv', `Nummer;Benennung;Klasse;Bereich\nTOP;Produkt;Baugruppe;Getriebe\n${Array.from({ length: PARENTS }, (_, i) => `BG-${i};Gruppe ${i};Baugruppe;Getriebe`).join('\n')}\n`), { target: 'parts' });
const each = Math.floor((rows - PARENTS) / PARENTS), [top] = await s.db.query<{ id: number }>("select latest_revision_id as id from part where number = 'TOP'");
const ebom = `Ebene;Pos.;Nummer;Menge\n${Array.from({ length: PARENTS }, (_, g) => [`1;${g * 10 + 10};BG-${g};1`, ...Array.from({ length: each }, (_, i) => `2;${i * 10 + 10};IMP-${g * each + i};${1 + i % 8}`)].join('\n')).join('\n')}\n`;
await run(`Stückliste mit ${(each + 1) * PARENTS} Zeilen in zwei Ebenen`, await upload('ebom.csv', ebom), { target: 'ebom', revisionId: top!.id });
const tree = await timed('dieselbe Stückliste als Excel ausgeben', () => exported({ kind: 'ebom', format: 'xlsx', revisionId: top!.id, multiLevel: true }));
await run('und wieder einlesen', tree.fileId, { target: 'ebom', revisionId: top!.id });
if (s.errors.length) console.log(s.errors);
await s.stop();
