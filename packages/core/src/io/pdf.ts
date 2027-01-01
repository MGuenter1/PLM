// PDF mit einer Tabelle, A4 quer, für Druck und Ablage. Nutzt die in jedem Leseprogramm eingebaute Schrift Helvetica: keine eigene Schriftdatei, dafür nur westeuropäische Zeichen.
import { zlibSync } from 'fflate';
import { cellText } from './csv.ts';
import { breathe, type OutTable } from './table.ts';

const W = 842, H = 595, EDGE = 34, TOP = 64, PAD = 3;
/** Breiten von Helvetica ab dem Leerzeichen, in Tausendstel der Schriftgröße */
const WIDTHS = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const EXTRA: Record<string, number> = { '€': 128, '‚': 130, '„': 132, '…': 133, '†': 134, '‰': 137, 'Š': 138, 'Œ': 140, 'Ž': 142, '‘': 145, '’': 146, '“': 147, '”': 148, '•': 149, '–': 150, '—': 151, '™': 153, 'š': 154, 'œ': 156, 'ž': 158, 'Ÿ': 159 };
const SPELLED: Record<string, string> = { '≤': '<=', '≥': '>=', '−': '-', '→': '->', '⌀': 'Ø', '≈': '~', '≠': '!=', '\u202f': ' ', '\u2009': ' ', '\u2011': '-', '\t': ' ' };
/** Zeichen, die Helvetica nicht kennt, werden umschrieben oder zu „?“ */
export const toWinAnsi = (text: string): number[] => [...[...text].map(c => SPELLED[c] ?? c).join('')].map(c => { const n = c.codePointAt(0)!; return EXTRA[c] ?? ((n >= 32 && n < 127) || (n >= 160 && n < 256) ? n : [...c.normalize('NFD')][0]!.codePointAt(0)! < 127 && n >= 32 ? c.normalize('NFD').codePointAt(0)! : 63); });
const widthOf = (code: number) => code < 127 ? WIDTHS[code - 32]! : code >= 192 && code < 256 && code !== 215 && code !== 247 ? (code === 198 ? 1000 : code === 230 ? 889 : code === 223 ? 611 : code < 224 ? 722 : 556) : code === 151 || code === 133 || code === 153 || code === 137 ? 1000 : 556;
const measure = (codes: readonly number[], size: number) => codes.reduce((n, c) => n + widthOf(c), 0) * size / 1000;
const literal = (codes: readonly number[]) => `(${codes.map(c => c === 40 || c === 41 || c === 92 ? `\\${String.fromCharCode(c)}` : c < 127 ? String.fromCharCode(c) : `\\${c.toString(8)}`).join('')})`;

/** Bricht an Leerzeichen um, ein zu langes Wort mitten darin. Nichts wird abgeschnitten. */
function wrap(text: string, width: number, size: number): number[][] {
  const lines: number[][] = [];
  for (const part of text.split(/\r\n|\r|\n/)) {
    let line: number[] = [];
    for (const word of part.split(' ').map(toWinAnsi)) {
      const next = line.length ? [...line, 32, ...word] : word;
      if (measure(next, size) <= width) { line = next; continue; }
      if (line.length) lines.push(line);
      line = [];
      for (const c of word) { if (line.length && measure([...line, c], size) > width) { lines.push(line); line = []; } line.push(c); }
    }
    lines.push(line);
  }
  return lines;
}

export async function writePdf(table: OutTable, locale: 'de' | 'en', today: string): Promise<Uint8Array> {
  const { columns, rows } = table, room = W - 2 * EDGE, sample = rows.slice(0, 400);
  // Jede Spalte so breit wie ihr Inhalt, sehr lange Texte brechen um. Passt das nicht, wird die Schrift kleiner, dann werden die breiten Spalten schmaler.
  let size = 8.5, widths: number[] = [];
  for (;; size -= .5) {
    widths = columns.map((c, i) => 2 * PAD + Math.min(190, Math.max(measure(toWinAnsi(c.title), size) * 1.06, ...sample.map(r => Math.max(...cellText(r[i] ?? null, locale).split('\n').map(t => measure(toWinAnsi(t), size)))))) + 1);
    if (widths.reduce((a, b) => a + b, 0) <= room || size <= 6) break;
  }
  const total = widths.reduce((a, b) => a + b, 0);
  if (total > room) {
    const small = room / columns.length, fixed = widths.filter(w => w <= small).reduce((a, b) => a + b, 0), wide = total - fixed;
    widths = widths.map(w => w <= small ? w : w * (room - fixed) / wide);
  } else { const widest = widths.indexOf(Math.max(...widths)); if (widest >= 0) widths[widest]! += Math.min(room - total, 120); }
  const leading = size * 1.28, at = widths.reduce<number[]>((xs, w) => [...xs, xs.at(-1)! + w], [EDGE]), f = (n: number) => n.toFixed(2).replace(/\.?0+$/, '');

  const pages: string[][] = [];
  let page: string[] = [], y = 0;
  const row = (texts: string[], head: boolean): void => {
    const cells = texts.map((t, i) => wrap(t, widths[i]! - 2 * PAD, head ? size * 1.04 : size));
    // Eine Zelle, die höher ist als die Seite, läuft auf der nächsten weiter
    for (let from = 0, more = true; more;) {
      let fit = Math.floor((y - EDGE - 2 * PAD) / leading);
      const need = Math.max(1, ...cells.map(c => c.length - from));
      if (!head && (fit < 1 || (need > fit && need * leading < H - TOP - EDGE - 60))) { open(); fit = Math.floor((y - EDGE - 2 * PAD) / leading); }
      const lines = Math.min(need, Math.max(1, fit)), height = lines * leading + 2 * PAD;
      if (head) page.push(`.91 .93 .95 rg ${EDGE} ${f(y - height)} ${f(at.at(-1)! - EDGE)} ${f(height)} re f 0 g`);
      cells.forEach((c, i) => c.slice(from, from + lines).forEach((codes, n) => { if (codes.length) { const x = columns[i]!.end ? at[i + 1]! - PAD - measure(codes, size) : at[i]! + PAD; page.push(`BT /${head ? 'B' : 'F'} ${f(size)} Tf ${f(x)} ${f(y - PAD - size * .95 - n * leading)} Td ${literal(codes)} Tj ET`); } }));
      y -= height;
      page.push(`.8 G .4 w ${EDGE} ${f(y)} m ${f(at.at(-1)!)} ${f(y)} l S`);
      from += lines; more = from < Math.max(1, ...cells.map(c => c.length));
    }
  };
  const open = () => { page = []; pages.push(page); y = H - TOP; row(columns.map(c => c.title), true); };
  open();
  for (const [i, r] of rows.entries()) { row(columns.map((_, n) => cellText(r[n] ?? null, locale)), false); if (i % 500 === 499) await breathe(); }

  const parts: Uint8Array[] = [], offsets: number[] = [], encode = (s: string) => Uint8Array.from(s, c => c.charCodeAt(0));
  let length = 0;
  const put = (data: Uint8Array) => { parts.push(data); length += data.byteLength; }, object = (n: number, body: string, stream?: Uint8Array) => { offsets[n] = length; put(encode(`${n} 0 obj\n${body}\n`)); if (stream) { put(encode('stream\n')); put(stream); put(encode('\nendstream\n')); } put(encode('endobj\n')); };
  put(encode('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n'));
  const utf16 = (s: string) => `<FEFF${[...Array(s.length).keys()].map(i => s.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`, kids = pages.map((_, i) => 6 + i * 2), date = cellText({ day: today }, locale);
  object(1, `<< /Type /Catalog /Pages 2 0 R /Lang (${locale}) /ViewerPreferences << /DisplayDocTitle true >> >>`);
  object(2, `<< /Type /Pages /Kids [${kids.map(k => `${k} 0 R`).join(' ')}] /Count ${pages.length} >>`);
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  object(5, `<< /Title ${utf16(table.title)} /Producer (PLM) >>`);
  for (const [i, content] of pages.entries()) {
    const number = toWinAnsi(locale === 'de' ? `Seite ${i + 1} von ${pages.length}` : `Page ${i + 1} of ${pages.length}`), title = wrap(table.title, room - 150, 13)[0]!, note = wrap(table.note ?? '', room - 150, 8.5)[0]!;
    const frame = [`BT /B 13 Tf ${EDGE} ${H - 40} Td ${literal(title)} Tj ET`, ...(note.length ? [`BT /F 8.5 Tf ${EDGE} ${H - 54} Td ${literal(note)} Tj ET`] : []), `BT /F 8.5 Tf ${f(W - EDGE - measure(toWinAnsi(date), 8.5))} ${H - 40} Td ${literal(toWinAnsi(date))} Tj ET`, `BT /F 8.5 Tf ${f(W - EDGE - measure(number, 8.5))} ${H - 54} Td ${literal(number)} Tj ET`];
    object(kids[i]!, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F 3 0 R /B 4 0 R >> >> /Contents ${kids[i]! + 1} 0 R >>`);
    const stream = zlibSync(encode([...frame, ...content].join('\n')));
    object(kids[i]! + 1, `<< /Length ${stream.byteLength} /Filter /FlateDecode >>`, stream);
  }
  const start = length, count = offsets.length;
  put(encode(`xref\n0 ${count}\n0000000000 65535 f \n${offsets.slice(1).map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${start}\n%%EOF\n`));
  const out = new Uint8Array(length);
  parts.reduce((n, p) => { out.set(p, n); return n + p.byteLength; }, 0);
  return out;
}
