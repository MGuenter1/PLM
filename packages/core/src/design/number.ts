// Nummern für 3D-Modelle: mit Bauteil heißt das Modell wie das Teil, mit M- davor. Sonst zählt der Nummernkreis `design`.
import { nextNumbers } from '../numbers.ts';
import type { Db } from '../runtime.ts';

export async function designNumbersFor(db: Db, partNumbers: (string | null)[], now: Date): Promise<string[]> {
  const wish = partNumbers.map(n => n === null ? null : `M-${n}`), taken = new Set((await db.query<{ number: string }>('select number from design where number = any($1::text[])', [wish.filter(n => n !== null)])).map(r => r.number));
  const own = wish.map(n => { if (n === null || taken.has(n)) return null; taken.add(n); return n; }), open = own.filter(n => n === null).length, rest = open ? await nextNumbers(db, 'design', open, now) : [];
  return own.map(n => n ?? rest.shift()!);
}
