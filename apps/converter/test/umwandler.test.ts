import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { designJobs, formatOf } from '@plm/core';
import type { Converted } from '@plm/core/converted';
import { createConverter, findPython, type ConverterOptions } from '@plm/converter';
import { memoryFiles, startSystem, until, type TestSystem } from '@plm/testdata/testing';

const python = findPython(), folder = new URL('./dateien/', import.meta.url), assets = new URL('../../../packages/testdata/assets/', import.meta.url);
/** STEP und IGES brauchen Python mit OpenCASCADE. Der CI-Lauf „Umwandler“ setzt PLM_REQUIRE_OCC, dort darf es nicht fehlen. */
it.runIf(process.env.PLM_REQUIRE_OCC)('OpenCASCADE ist da', () => { expect(python).toBeDefined(); });
const exact = it.skipIf(!python);
interface Target { name: string; volumes: Record<string, number>; places: [string, number, number, number][] }
const targets = JSON.parse(readFileSync(new URL('soll.json', folder), 'utf8')) as Record<string, Target>;
const load = (name: string, from = folder) => new Uint8Array(readFileSync(new URL(name, from)));

async function convert(name: string, bytes: Uint8Array, options: Partial<ConverterOptions> = {}): Promise<Converted> {
  const files = options.files ?? memoryFiles(), f = await files.put(bytes);
  return createConverter({ files, python, ...options }).convert({ name, format: formatOf(name).format, ...f }, { known: async () => new Set(), save: async b => (await files.put(b)).sha256, progress: () => {} });
}
const message = async (run: Promise<unknown>) => { try { await run; } catch (e) { return (e as { text?: { de: string } }).text?.de ?? String(e); } throw new Error('Ein Fehler war erwartet'); };
/** Alle Einbauorte mit Name und Volumen */
const placed = (r: Converted) => r.models[r.root]!.children.map(c => { const m = r.models[c.model]!; return { name: m.name, place: c.name, volume: r.shapes[m.shape]!.volume!, at: [3, 7, 11].map(i => c.transform[i]!) }; });

describe('Formate: Anzahl, Namen und Volumen', () => {
  for (const [file, t] of Object.entries(targets)) {
    for (const format of ['step', 'glb', '3mf']) (format === 'step' ? exact : it)(`${file}.${format}`, async () => {
      const r = await convert(`${file}.${format}`, load(`${file}.${format}`)), list = placed(r);
      expect([r.models[r.root]!.name, r.hasStructure]).toEqual([t.name, true]);
      expect(list.map(p => p.name)).toEqual(t.places.map(p => p[0]));
      // Gleiche Teile stehen nur einmal als Modell da
      expect(r.models).toHaveLength(1 + Object.keys(t.volumes).length);
      list.forEach((p, i) => { const [name, ...at] = t.places[i]!; expect(Math.abs(p.volume / t.volumes[name]! - 1)).toBeLessThan(format === 'step' ? 1e-6 : .005); p.at.forEach((v, a) => expect(v).toBeCloseTo(at[a]!, 3)); });
      const ready = r.shapes.flatMap(s => s?.ready ?? []);
      expect(ready.every(s => s.lods.length === 3 && s.thumbnail && Boolean(s.features) === (format === 'step'))).toBe(true);
    });
    exact(`${file}.iges`, async () => {
      const list = placed(await convert(`${file}.iges`, load(`${file}.iges`))), counts = new Map<string, number>();
      // Namen gibt es nur, wenn sie in der Datei stehen
      expect(list.map(p => p.name)).toEqual(t.places.map(([n], i) => { counts.set(n, (counts.get(n) ?? 0) + 1); return file === 'halter' ? `Halter Körper ${i + 1}` : `${n} ${counts.get(n)}`; }));
      list.forEach((p, i) => expect(Math.abs(p.volume / t.volumes[t.places[i]![0]]! - 1)).toBeLessThan(1e-6));
    });
    it(`${file}.stl`, async () => {
      const r = await convert(`${file}.stl`, load(`${file}.stl`)), sum = t.places.reduce((n, [name]) => n + t.volumes[name]!, 0);
      expect([r.hasStructure, r.models.map(m => m.name)]).toEqual([false, [file]]);
      expect(Math.abs(r.shapes[0]!.volume! / sum - 1)).toBeLessThan(.005);
      expect(r.notes[0]!.de).toMatch(/Millimeter/);
    });
  }
  exact('Umlaute aus älteren Programmen, nach der Codepage von Windows geschrieben, bleiben lesbar', async () => {
    const old = new Uint8Array(Buffer.from(new TextDecoder().decode(load('halter.step')), 'latin1')), r = await convert('halter.step', old);
    expect(placed(r).map(p => p.name)).toEqual(targets['halter']!.places.map(p => p[0]));
  });
  it('Blender-Datei: eigenes Feld „part_number“ kommt als Teilenummer an', async () => {
    const r = await convert('zwischenwelle.glb', load('zwischenwelle-blender.glb', assets));
    expect(r.models.find(m => m.name.startsWith('Zahnrad'))!.partNumber).toBe('100411');
    expect(r.models[r.root]!.children).toHaveLength(16);
  });
});

describe('Abschottung und Fehler', () => {
  exact('kaputte, leere, halbe und zu große Dateien bekommen eine klare Meldung, danach geht es normal weiter', async () => {
    const step = load('halter.step');
    expect(await message(convert('a.step', step.slice(0, step.length / 2)))).toMatch(/nicht als STEP lesen/);
    expect(await message(convert('a.iges', new TextEncoder().encode('kein IGES')))).toMatch(/nicht als IGES lesen/);
    for (const name of ['a.glb', 'a.3mf']) expect(await message(convert(name, new TextEncoder().encode('glTFkaputt')))).toMatch(/beschädigt/);
    expect(await message(convert('a.stl', new Uint8Array()))).toBe('Die Datei ist leer.');
    expect(await message(convert('a.step', step, { maxBytes: 1000 }))).toMatch(/zu groß für die Umwandlung/);
    expect(await message(convert('a.step', step, { timeoutMs: 150 }))).toMatch(/gedauert und wurde beendet/);
    expect(await message(convert('a.step', step, { python: undefined }))).toMatch(/fehlt der Umwandler/);
    expect((await convert('a.step', step)).models).toHaveLength(3);
  });
  exact('der Prozess hat kein Netz und höchstens den erlaubten Speicher', () => {
    const code = `import socket\nfor f in (socket.AF_INET, socket.AF_INET6):\n  try: socket.socket(f); print('offen')\n  except OSError as e: print(e.errno)\nsocket.socketpair()\ntry: bytearray(600 << 20); print('offen')\nexcept MemoryError: print('voll')`;
    expect(spawnSync(python!, ['-I', new URL('../python/sandbox.py', import.meta.url).pathname, '10', '256', '10', python!, '-I', '-c', code], { encoding: 'utf8' }).stdout.trim().split('\n')).toEqual(['13', '13', 'voll']);
  });
});

describe('Vom Hochladen bis zur Design-BOM', () => {
  let s: TestSystem | undefined, files = memoryFiles();
  afterEach(async () => { await s?.stop(); s = undefined; });
  const open = async () => { files = memoryFiles(); return startSystem({ files, jobs: designJobs(createConverter({ files, python })) }); };
  const read = async (system: TestSystem, name: string, bytes: Uint8Array, targetDesignId?: number) => {
    const me = { userId: system.user['dev:konstruktion'] }, blob = await files.put(bytes), [area] = await system.db.query<{ id: number }>("select id from area where key = 'getriebe'");
    await system.db.query('insert into blob (sha256, size, media_type) values ($1, $2, $3) on conflict do nothing', [blob.sha256, blob.size, 'model/step']);
    const [file] = await system.db.query<{ id: number }>('insert into file (sha256, name, format, uploaded_by) values ($1, $2, $3, $4) returning id', [blob.sha256, name, formatOf(name).format, me.userId]);
    const job = await system.app.call('importStart', { body: { fileId: file!.id, areaId: area!.id, createParts: 'propose', ...(targetDesignId && { targetDesignId }) } }, me);
    await until(async () => ['done', 'failed'].includes((await system.app.call('jobGet', { id: job.id, body: {} }, me)).state), 30_000);
    return { report: await system.app.call('importReport', { id: job.id, body: {} }, me), confirm: () => system.app.call('importConfirm', { id: job.id, body: { decisions: [] } }, me) };
  };
  exact('das Getriebe SG-200 wird ohne Rückfrage vollständig wiedererkannt', async () => {
    s = await open();
    // Der Zusammenbau ist im Beispiel gerade in Prüfung
    await s.db.query("update design_revision set state = 'in_work' where state = 'in_review'"); await s.db.query("update part_revision set state = 'in_work' where state = 'in_review'");
    const [top] = await s.db.query<{ id: number }>("select id from design where number = 'M-100100'"), { report } = await read(s, 'sg200.step', load('sg200.step', assets), top!.id);
    expect(report).toMatchObject({ kept: 76, added: 0, removed: 0, uncertain: 0 });
    expect(report.rows.filter(r => r.change !== 'same' && r.path.length).map(r => r.name)).toEqual([]);
  });
  exact('eine STEP-Datei zweimal: beim zweiten Mal bleibt alles, was gleich ist', async () => {
    s = await open();
    const first = await (await read(s, 'rolle.step', load('rolle.step'))).confirm();
    expect(first.rows.map(r => [r.name, r.count])).toEqual([['Rolle', 1], ['Achse', 1], ['Rad', 1], ['Scheibe', 2]]);
    const { report } = await read(s, 'rolle.step', load('rolle.step'), first.designId);
    expect(report).toMatchObject({ kept: 4, added: 0, removed: 0, uncertain: 0 });
    expect(report.rows.slice(1).every(r => r.change === 'same')).toBe(true);
    await until(async () => Boolean((await s!.db.query('select 1 from design_revision where id = $1 and thumbnail_sha256 is not null', [first.designRevisionId])).length), 10_000);
  });
});
