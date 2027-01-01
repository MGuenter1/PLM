// Positionen ordnen und aus Excel lesen: reine Rechnung, damit sie sich ohne Oberfläche prüfen lässt
import type { EbomOp } from '@plm/contracts';
import { readNumber } from '@plm/ui/number';

export interface Spot { uid: string; findNo: number }
/** Schritte, mit denen eine Position an Stelle `to` (gezählt ohne sie selbst) kommt. Passt eine Nummer dazwischen, bleiben alle anderen, wie sie sind. */
export function reorder(lines: readonly Spot[], uid: string, to: number): EbomOp[] {
  const rest = [...lines].sort((a, b) => a.findNo - b.findNo).filter(l => l.uid !== uid), at = Math.max(0, Math.min(rest.length, to)), before = rest[at - 1]?.findNo ?? 0, after = rest[at]?.findNo, own = lines.find(l => l.uid === uid)?.findNo;
  if (own !== undefined && own > before && (after === undefined || own < after)) return [];
  const free = after === undefined ? Math.floor(before / 10) * 10 + 10 : after - before > 1 ? tidy(before, after) : 0;
  if (free) return [{ op: 'update', lineUid: uid, findNo: free }];
  // Kein Platz: ab hier rücken alle auf, aber nur so weit wie nötig
  const ops: EbomOp[] = [{ op: 'update', lineUid: uid, findNo: before + 1 }];
  for (let last = before + 1, i = at; i < rest.length && rest[i]!.findNo <= last; i++) { last++; ops.push({ op: 'update', lineUid: rest[i]!.uid, findNo: last }); }
  return ops;
}
/** Möglichst runde Nummer zwischen zwei anderen */
function tidy(a: number, b: number): number { for (const step of [10, 5]) { const n = Math.ceil((a + 1) / step) * step; if (n < b) return n; } return Math.floor((a + b) / 2); }

export interface Pasted { row: number; number: string; quantity: number | null; asRequired: boolean; unit?: string; findNo?: number; /** Menge oder Position ließ sich nicht lesen */ bad?: 'quantity' | 'findNo' }
const HEADS: Record<'number' | 'quantity' | 'unit' | 'findNo', RegExp> = { number: /^(teile?-?\s?nummer|teile?-?\s?nr\.?|nummer|nr\.?|artikel(nummer|-?nr\.?)?|sach-?nummer|material(nummer)?|part( ?(no\.?|number))?|number|item code)$/i, quantity: /^(menge|anzahl|stk\.?|stück(zahl)?|qty\.?|quantity|count)$/i, unit: /^(einheit|me|mengeneinheit|unit|uom)$/i, findNo: /^(pos\.?|position(snummer|snr\.?)?|item( ?no\.?)?|find ?no\.?|line)$/i };
const AS_NEEDED = /^(n\.?\s?b\.?|nach bedarf|as required|a\/r)$/i;
/**
 * Liest kopierte Zeilen. Mit Überschriften in beliebiger Reihenfolge, ohne Überschriften gilt: Nummer, Menge, Einheit, oder mit drei und mehr Spalten, die mit einer kleinen Zahl beginnen, Position, Nummer, Menge, Einheit.
 */
export function readPasted(text: string): Pasted[] {
  const lines = text.replace(/\r\n?/g, '\n').split('\n'), sign = text.includes('\t') ? '\t' : ';', cells = lines.map(l => l.split(sign).map(c => c.trim().replace(/^"(.*)"$/, '$1').replaceAll('""', '"')));
  const first = cells.findIndex(c => c.some(Boolean));
  if (first < 0) return [];
  const kind = (c: string) => (Object.keys(HEADS) as (keyof typeof HEADS)[]).find(k => HEADS[k].test(c)), heads = cells[first]!.map(kind), named = heads.includes('number');
  // Vorn eine Positionsnummer: überall kurz und kleiner werdend unmöglich
  const body = cells.slice(first).filter(c => c.some(Boolean)), leads = !named && body.every(c => c.length >= 3 && /^\d{1,4}$/.test(c[0]!)) && body.every((c, i) => !i || Number(c[0]) > Number(body[i - 1]![0]));
  const at = (k: keyof typeof HEADS) => named ? heads.indexOf(k) : (leads ? ['findNo', 'number', 'quantity', 'unit'] : ['number', 'quantity', 'unit']).indexOf(k);
  return cells.flatMap((c, i): Pasted[] => {
    if (i < first || (named && i === first) || !c.some(Boolean)) return [];
    const q = c[at('quantity')] ?? '', f = c[at('findNo')] ?? '', unit = c[at('unit')], asRequired = AS_NEEDED.test(q), quantity = asRequired ? null : q === '' ? 1 : readNumber(q) ?? undefined, findNo = f === '' ? undefined : Number(f);
    return [{ row: i + 1, number: c[at('number')] ?? '', quantity: quantity ?? null, asRequired, ...(unit && { unit }), ...(findNo !== undefined && Number.isInteger(findNo) && findNo > 0 && { findNo }), ...(quantity === undefined || (quantity !== null && quantity <= 0) ? { bad: 'quantity' as const } : findNo !== undefined && !(Number.isInteger(findNo) && findNo > 0) ? { bad: 'findNo' as const } : {}) }];
  });
}
