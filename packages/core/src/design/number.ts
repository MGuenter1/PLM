// Nummern für 3D-Modelle: mit Bauteil heißt das Modell wie das Teil, mit M- davor. Sonst zählt der Nummernkreis `design`.
import { nextNumbers } from '../numbers.ts';
import type { Db } from '../runtime.ts';

export async function designNumbersFor(db: Db, partNumbers: (string | null)[], now: Date): Promise<string[]> {
  const taken = new Set<string>(), look = async (numbers: string[]) => { for (const r of await db.query<{ number: string }>('select number from design where number = any($1::text[])', [numbers])) taken.add(r.number); };
  const wish = partNumbers.map(n => n === null ? null : `M-${n}`);
  await look(wish.filter(n => n !== null));
  const own = wish.map(n => { if (n === null || taken.has(n)) return null; taken.add(n); return n; });
  // Beide Nummernkreise dürfen gleich aussehen: was schon ein Modell mit Bauteil heißt, überspringt der Zähler
  for (let open = own.flatMap((n, i) => n === null ? [i] : []); open.length; open = open.filter(i => own[i] === null)) {
    const next = await nextNumbers(db, 'design', open.length, now);
    await look(next);
    open.forEach((i, k) => { if (!taken.has(next[k]!)) { own[i] = next[k]!; taken.add(next[k]!); } });
  }
  return own.map(n => n!);
}
