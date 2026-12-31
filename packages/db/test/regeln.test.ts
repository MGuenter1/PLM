import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DbHandle } from '@plm/db';
import { openTemplate } from '@plm/db/testing';

// 34 Regeln, die die Datenbank selbst durchsetzt. Jede Zeile in regeln.sql ist eine Regel.
describe('Regeln in der Datenbank', () => {
  let db: DbHandle, rows: string[] = [];
  beforeAll(async () => {
    db = await openTemplate('schema');
    rows = (await db.exec(readFileSync(new URL('./regeln.sql', import.meta.url), 'utf8'))).map(row => String(Object.values(row)[0]));
  });
  afterAll(() => db?.close());

  it('prüft alle 34 Regeln', () => expect(rows).toHaveLength(34));
  it('hält jede Regel ein', () => expect(rows.filter(row => !row.startsWith('OK'))).toEqual([]));
});
