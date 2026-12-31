import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Attrs } from '@plm/contracts';
import { createApp, missingFor, validateAttrs, type App } from '@plm/core';
import type { DbHandle } from '@plm/db';
import { openTemplate } from '@plm/db/testing';
import { generateParts, type Generated } from '@plm/testdata/generator';
import { memoryFiles, memoryUploads } from '@plm/testdata/testing';

let db: DbHandle, app: App, out: Generated;
const PARTS = 1000;
beforeAll(async () => { db = await openTemplate('demo'); out = await generateParts(db, { parts: PARTS, batch: 300 }); app = await createApp({ db, files: memoryFiles(), uploads: memoryUploads(), parallelJobs: 0 }); });
afterAll(async () => { await app?.stop(); await db?.close(); });

describe('Datengenerator', () => {
  it('erzeugt die verlangte Zahl Teile mit Revisionen und Stücklisten', async () => {
    const [n] = await db.query<Record<string, number>>('select (select count(*) from part where number::int >= 200000) as parts, (select count(*) from part_revision r join part p on p.id = r.part_id where p.number::int >= 200000) as revisions, (select count(distinct class_key) from part) as classes');
    expect(n).toMatchObject({ parts: PARTS, revisions: out.revisions });
    expect(n!.classes).toBeGreaterThan(14);
    expect(out.lines).toBeGreaterThan(PARTS * 3);
  });
  it('hält sich an die Konfiguration: gültige Werte, nichts Fehlendes in freigegebenen Revisionen', async () => {
    const { config } = app.context(1), rows = await db.query<{ number: string; cls: string; part: Attrs; attrs: Attrs; state: string }>("select p.number, p.class_key as cls, p.attrs as part, r.attrs, r.state from part_revision r join part p on p.id = r.part_id where p.number::int >= 200000");
    let open = 0;
    for (const r of rows) {
      const attrs = { ...r.part, ...r.attrs }, wrong = [...validateAttrs(config, r.cls, r.part, 'in_work', { scope: 'part', context: attrs }), ...validateAttrs(config, r.cls, r.attrs, 'in_work', { scope: 'revision', context: attrs })];
      expect(wrong, r.number).toEqual([]);
      const missing = missingFor(config, { classKey: r.cls, attrs }, 'released');
      if (r.state === 'in_work') open += missing.length; else expect(missing, r.number).toEqual([]);
    }
    expect(open).toBeGreaterThan(5);
  });
  it('friert nur Revisionen ein, die vor der Baugruppe freigegeben wurden, und bildet keinen Kreis', async () => {
    expect(await db.query("select l.id from ebom_line l join part_revision r on r.id = l.revision_id left join part_revision c on c.id = l.child_revision_id where r.state in ('released', 'superseded') and (c.id is null or c.released_at is null or c.released_at > r.released_at or c.part_id <> l.child_part_id)")).toEqual([]);
    const { structure } = app.context(1);
    for (const top of out.tops) expect(structure.contains(top, top) && structure.parents(top, false).length).toBe(0);
    const [top] = await db.query<{ latest: number }>('select latest_revision_id as latest from part where id = $1', [out.tops[0]]);
    const tree = await app.call('ebomTree', { id: top!.latest, body: {} }, { userId: 1 });
    expect(tree.truncated).toBe(false);
    expect(tree.nodes.part.length).toBeGreaterThan(300);
  });
  it('liefert mit denselben Angaben wieder denselben Bestand', async () => {
    const other = await openTemplate('demo');
    await generateParts(other, { parts: 200 });
    const sample = (h: DbHandle) => h.query("select p.number, r.name, r.attrs from part p join part_revision r on r.id = p.latest_revision_id where p.number = '200199'");
    const again = await openTemplate('demo');
    await generateParts(again, { parts: 200 });
    expect(await sample(again)).toEqual(await sample(other));
    await other.close(); await again.close();
  });
});
