// Nummern für 3D-Modelle ohne Bauteil. Mit Bauteil heißt das Modell wie das Teil, mit M- davor.
import type { Db } from '../runtime.ts';

/** Vergibt fortlaufende Nummern aus dem Schema `design`. Die Zeile bleibt bis zum Ende der Transaktion gesperrt, so ist jede Nummer nur einmal vergeben. */
export async function nextDesignNumbers(db: Db, count: number): Promise<string[]> {
  const out: string[] = [];
  while (out.length < count) {
    const want = count - out.length, [row] = await db.query<{ pattern: string; first: number }>("update number_scheme set next_value = next_value + $1 where key = 'design' returning pattern, next_value - $1 as first", [want]);
    const made = Array.from({ length: want }, (_, i) => (row?.pattern ?? 'M-{seq:6}').replace(/\{seq(?::(\d+))?\}/, (_m, width: string | undefined) => String((row?.first ?? 1) + i).padStart(Number(width ?? 0), '0')));
    // Eine Nummer kann schon belegt sein, weil ein Modell nach seinem Bauteil heißt
    const taken = new Set((await db.query<{ number: string }>('select number from design where number = any($1::text[])', [made])).map(r => r.number));
    out.push(...made.filter(n => !taken.has(n)));
  }
  return out;
}
/** Nummern nach den Bauteilen, wo sie noch frei sind, sonst aus dem Schema */
export async function designNumbersFor(db: Db, partNumbers: (string | null)[]): Promise<string[]> {
  const wish = partNumbers.map(n => n === null ? null : `M-${n}`), taken = new Set((await db.query<{ number: string }>('select number from design where number = any($1::text[])', [wish.filter(n => n !== null)])).map(r => r.number));
  const own = wish.map(n => { if (n === null || taken.has(n)) return null; taken.add(n); return n; }), rest = await nextDesignNumbers(db, own.filter(n => n === null).length);
  return own.map(n => n ?? rest.shift()!);
}
