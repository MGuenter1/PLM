// Misst Abgleich, Vergleich und Mengenübersicht an einem künstlichen Produkt: rund 10.000 Positionen der EBOM gegen 45.000 Einbauorte, 3 % davon weichen ab.
// Aufruf gegen PostgreSQL: PLM_TEST_PG=postgres://… node scripts/measure-bom.ts [Durchläufe]
import { buildTemplates, startSystem } from '@plm/testdata/testing';
import { workbench, type LineSpec, type PlaceSpec } from '@plm/testdata/workbench';

const runs = Number(process.argv[2] ?? 60), ASSEMBLIES = 540, PARTS = 10_500, MOST = 8;
let seed = 7;
const random = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, upTo = (n: number) => Math.floor(random() * n);

await buildTemplates();
const s = await startSystem({ parallelJobs: 0, checkOutput: false }), userId = s.user['dev:stueckliste'];
/** Eine Baugruppe mit `count` verschiedenen Teilen. Jede 33. Position weicht ab: andere Menge, anderes Teil oder sie fehlt. */
const fill = (count: number): { places: PlaceSpec[]; lines: LineSpec[] } => {
  const places: PlaceSpec[] = [], lines: LineSpec[] = [], used = new Set<number>();
  while (used.size < count) used.add(upTo(PARTS));
  for (const nr of used) {
    const part = `t${nr}`, quantity = 1 + upTo(MOST), paths = Array.from({ length: quantity }, (_, i) => `${part}#${i + 1}`), odd = random() < .03 ? upTo(3) : -1;
    for (let i = 0; i < quantity; i++) places.push(part);
    if (odd !== 2) lines.push({ part: odd === 1 ? `t${(nr + 1) % PARTS}` : part, quantity: odd === 0 ? quantity + 1 : quantity, paths, origin: 'design' });
  }
  return { places, lines };
};
const size = { places: 0, lines: 0 }, count = ({ places, lines }: { places: PlaceSpec[]; lines: LineSpec[] }) => { size.places += places.length; size.lines += lines.length; return { places, lines }; };
const b = await workbench(s.db, w => {
  for (let i = 0; i < PARTS; i++) w.part(`t${i}`);
  // Drei Ebenen: Produkt, 20 Hauptgruppen, 520 Untergruppen
  const groups = Array.from({ length: 20 }, () => count(fill(12)));
  for (let i = 0; i < ASSEMBLIES - 20; i++) { w.assembly(`u${i}`, count(fill(18.5))); const g = groups[i % 20]!; g.places.push(`u${i}`); g.lines.push({ part: `u${i}`, paths: [`u${i}#1`], origin: 'design' }); }
  groups.forEach((g, i) => w.assembly(`h${i}`, g));
  w.assembly('produkt', { places: groups.map((_, i) => `h${i}`), lines: groups.map((_, i) => ({ part: `h${i}`, paths: [`h${i}#1`], origin: 'design' })) });
  size.places += ASSEMBLIES; size.lines += ASSEMBLIES;
  w.assembly('flach', fill(10_000));
}, 'M');
await s.db.query('analyze');
await s.app.context(userId).parts.rebuild(); await s.app.context(userId).structure.rebuild();
const [version] = await s.db.query<{ v: string }>('select version() as v');
console.log(version!.v.split(' on ')[0], '·', size.lines, 'Positionen,', size.places, 'Einbauorte');

async function measure(name: string, run: () => Promise<string>): Promise<void> {
  let info = await run();   // aufwärmen
  const times: number[] = [];
  for (let i = 0; i < runs; i++) { const t = performance.now(); info = await run(); times.push(performance.now() - t); }
  times.sort((x, y) => x - y);
  const at = (q: number) => times[Math.min(times.length - 1, Math.ceil(times.length * q) - 1)]!.toFixed(0);
  console.log(`${name}: Median ${at(.5)} ms, p95 ${at(.95)} ms, größter ${at(1)} ms · ${info}`);
}
await measure('Ganzes Produkt', async () => { const a = await s.app.call('alignmentTree', { id: b.revision['produkt']!, body: {} }, { userId }); return `${a.assemblies} Baugruppen, ${a.counts['open']} Abweichungen`; });
await measure('Eine flache Baugruppe', async () => { const a = await s.app.call('alignmentGet', { id: b.revision['flach']!, body: {} }, { userId }); return `${a.rows.length} Zeilen, ${a.rows.reduce((n, r) => n + r.designCount, 0)} Orte, ${a.counts['open']} Abweichungen`; });
const root = b.revision['produkt']!, side = (kind: 'ebom' | 'design', revisionId: number) => ({ kind, revisionId, rule: 'latest' });
await measure('Vergleich Design gegen EBOM, mehrstufig', async () => { const c = await s.app.call('bomCompare', { body: { left: side('design', b.model['produkt']!), right: side('ebom', root), multiLevel: true } }, { userId }); return `${c.rows.length} Unterschiede, ${c.same} gleich`; });
await measure('Vergleich EBOM gegen EBOM, mehrstufig', async () => { const c = await s.app.call('bomCompare', { body: { left: side('ebom', root), right: { ...side('ebom', root), rule: 'released' }, multiLevel: true } }, { userId }); return `${c.rows.length} Unterschiede, ${c.same} gleich`; });
await measure('Mengenübersicht mit Masse', async () => { const t = await s.app.call('ebomTotals', { id: root, body: {} }, { userId }); return `${t.rows.length} Teile, ${t.massMissing} ohne Masse`; });
await measure('Verwendung bis zum Produkt', async () => { const w = await s.app.call('whereUsed', { id: b.part['t1']!, all: true, body: {} }, { userId }); return `${w.total} Baugruppen`; });
await s.stop();
