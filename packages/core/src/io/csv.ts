// CSV lesen und schreiben. Deutsch wie Excel es erwartet: Semikolon, Dezimalkomma, TT.MM.JJJJ. Englisch: Komma, Dezimalpunkt, JJJJ-MM-TT.
import { breathe, MAX_COLUMNS, MAX_ROWS, tooLarge, type Cell, type OutTable, type TableFile } from './table.ts';

/** Beginnt ein Text so, hielte Excel ihn für eine Formel. Ein Hochkomma davor verhindert das, beim Einlesen fällt es wieder weg. */
const FORMULA = /^'*[=+\-@\t\r]/, GUARDED = /^'+[=+\-@\t\r]/;

function decode(bytes: Uint8Array): string {
  const [a, b, c] = bytes;
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  const plain = a === 0xef && b === 0xbb && c === 0xbf ? bytes.subarray(3) : bytes;
  // Ältere Excel-Fassungen schreiben Umlaute in der Windows-Kodierung. Als UTF-8 gelesen wäre das ungültig, daran erkennt man es sicher.
  try { return new TextDecoder('utf-8', { fatal: true }).decode(plain); } catch { return new TextDecoder('windows-1252').decode(plain); }
}

function parse(text: string, delimiter: string, maxRows: number): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], at = 0;
  const n = text.length, end = () => { rows.push(row); row = []; };
  while (at < n) {
    let value = '';
    if (text[at] === '"') {
      for (at++; at < n;) { const q = text.indexOf('"', at); if (q < 0) { value += text.slice(at); at = n; break; } value += text.slice(at, q); at = q + 1; if (text[at] !== '"') break; value += '"'; at++; }
    }
    const from = at;
    while (at < n && text[at] !== delimiter && text[at] !== '\n' && text[at] !== '\r') at++;
    row.push(value + text.slice(from, at));
    if (at >= n) { end(); break; }
    if (text[at] === delimiter) { at++; if (at >= n) { row.push(''); end(); } if (row.length > MAX_COLUMNS * 4) throw tooLarge(); continue; }
    at += text[at] === '\r' && text[at + 1] === '\n' ? 2 : 1;
    end();
    if (rows.length >= maxRows) break;
  }
  return rows;
}

/** Das Trennzeichen, das die ersten Zeilen am gleichmäßigsten teilt */
function guess(text: string): string {
  let best = ';', score = 0;
  for (const d of [';', '\t', ',', '|']) {
    const widths = parse(text.slice(0, 200_000), d, 20).filter(r => r.some(c => c.trim())).map(r => r.length), first = widths[0] ?? 1;
    const value = Math.min(first, 50) * widths.filter(w => w === first).length / (widths.length || 1);
    if (first > 1 && value > score) { best = d; score = value; }
  }
  return best;
}

export function readCsv(bytes: Uint8Array): TableFile {
  let text = decode(bytes), delimiter: string | undefined;
  const said = /^sep=(.)\r?\n/i.exec(text);
  if (said) { delimiter = said[1]!; text = text.slice(said[0].length); }
  delimiter ??= guess(text);
  const rows = parse(text, delimiter, MAX_ROWS + 30);
  if (rows.length > MAX_ROWS + 1) throw tooLarge();
  // Mit der Zeile „sep=“ zählt Excel eine Zeile mehr nicht mit, sie verschwindet beim Öffnen
  return { rows: rows.map(r => r.slice(0, MAX_COLUMNS).map((c): Cell => c === '' ? null : GUARDED.test(c) ? c.slice(1) : c)), comma: delimiter !== ',', otherSheets: [] };
}

const numbers = { de: new Intl.NumberFormat('de', { maximumFractionDigits: 12, useGrouping: false }), en: new Intl.NumberFormat('en', { maximumFractionDigits: 12, useGrouping: false }) };
/** Zelle als Text, so wie sie in der CSV-Datei und im PDF steht */
export function cellText(cell: Cell, locale: 'de' | 'en'): string {
  if (cell === null) return '';
  if (typeof cell === 'number') return numbers[locale].format(cell);
  if (typeof cell === 'boolean') return locale === 'de' ? cell ? 'Ja' : 'Nein' : cell ? 'Yes' : 'No';
  if (typeof cell === 'object') return 'error' in cell ? cell.error : locale === 'de' ? cell.day.split('-').reverse().join('.') : cell.day;
  return cell;
}

export async function writeCsv(table: OutTable, locale: 'de' | 'en'): Promise<Uint8Array> {
  const d = locale === 'de' ? ';' : ',', parts: string[] = [];
  const field = (cell: Cell) => { const text = cellText(cell, locale), safe = typeof cell === 'string' && FORMULA.test(text) ? `'${text}` : text; return /["\r\n;,\t]/.test(safe) || safe !== safe.trim() ? `"${safe.replaceAll('"', '""')}"` : safe; };
  parts.push(`\ufeff${table.columns.map(c => field(c.title)).join(d)}\r\n`);
  for (let i = 0; i < table.rows.length; i += 2000) { parts.push(table.rows.slice(i, i + 2000).map(r => `${r.map(field).join(d)}\r\n`).join('')); await breathe(); }
  return new TextEncoder().encode(parts.join(''));
}
