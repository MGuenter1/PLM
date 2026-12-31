// Nummernkreise und Revisionskennungen. Lücken nach einem Abbruch sind erlaubt, doppelte Nummern nie.
import { ProblemError, type Text } from './problem.ts';
import type { Db } from './runtime.ts';

const FIELD = /\{([^{}]*)\}/g, SEQ = /^seq(?::([1-9]|1[0-2]))?$/;

/** Prüft ein Muster wie `{seq:6}`, `M-{seq:6}` oder `{yyyy}-{seq:4}`. Ergebnis: Meldung oder null. */
export function checkPattern(pattern: string): Text | null {
  const fields = [...pattern.matchAll(FIELD)].map(m => m[1]!), rest = pattern.replace(FIELD, '');
  if (/[{}]/.test(rest)) return { de: 'Im Muster fehlt eine geschweifte Klammer.', en: 'The pattern is missing a curly bracket.' };
  if (/\s|\p{Cc}/u.test(rest)) return { de: 'Das Muster darf keine Leerzeichen enthalten.', en: 'The pattern must not contain spaces.' };
  const unknown = fields.find(f => !SEQ.test(f) && f !== 'yyyy' && f !== 'yy');
  if (unknown !== undefined) return { de: `„{${unknown}}“ gibt es nicht. Möglich sind {seq:6}, {yyyy} und {yy}.`, en: `“{${unknown}}” is not known. Use {seq:6}, {yyyy} or {yy}.` };
  return fields.filter(f => SEQ.test(f)).length === 1 ? null : { de: 'Das Muster braucht genau eine laufende Nummer, zum Beispiel {seq:6}.', en: 'The pattern needs exactly one running number, for example {seq:6}.' };
}

export const formatNumber = (pattern: string, seq: number, now: Date): string => pattern.replace(FIELD, (all, field: string) => {
  const m = SEQ.exec(field);
  if (m) return String(seq).padStart(Number(m[1] ?? 1), '0');
  return field === 'yyyy' ? String(now.getUTCFullYear()) : field === 'yy' ? String(now.getUTCFullYear()).slice(-2) : all;
});

const TABLE: Record<string, 'design' | 'change_order'> = { design: 'design', change: 'change_order' };
/**
 * Vergibt fortlaufende Nummern aus einem Nummernkreis. Von Hand oder beim Einlesen vergebene Nummern werden übersprungen.
 * Die Zeile des Nummernkreises bleibt bis zum Ende der Transaktion gesperrt: erst kurz vor dem Anlegen aufrufen.
 */
export async function nextNumbers(db: Db, scheme: string, count: number, now: Date): Promise<string[]> {
  const out: string[] = [], table = TABLE[scheme] ?? 'part';
  for (let size = count, round = 0; out.length < count; round++, size = Math.min(10_000, Math.max(count - out.length, 2 ** round))) {
    const [row] = await db.query<{ first: number; pattern: string }>('update number_scheme set next_value = next_value + $2 where key = $1 returning next_value - $2::bigint as first, pattern', [scheme, size]);
    if (!row) throw new ProblemError('validation', { text: { de: `Der Nummernkreis „${scheme}“ fehlt. Die Administration kann ihn anlegen.`, en: `The number scheme “${scheme}” is missing. An administrator can create it.` } });
    const wanted = Array.from({ length: size }, (_, i) => formatNumber(row.pattern, row.first + i, now));
    const taken = new Set((await db.query<{ number: string }>(`select number from ${table} where number = any($1::text[])`, [wanted])).map(r => r.number));
    out.push(...wanted.filter(n => !taken.has(n)));
  }
  return out.slice(0, count);
}

/** Kennung der n-ten Revision, n ab 1. Buchstaben: A … Y, AA, AB …. Ein Alphabet, das mit 0 beginnt, zählt wie gewohnt 1, 2 … 9, 10. */
export function revisionCode(alphabet: string, n: number): string {
  const signs = [...alphabet], base = signs.length, zero = signs[0] === '0';
  if (base < 2) return String(n);
  let out = '';
  for (let rest = n; rest > 0; rest = Math.floor(rest / base)) { if (!zero) rest--; out = signs[rest % base] + out; }
  return out;
}
