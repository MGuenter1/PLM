/** Liest die eigene CSV-Ausgabe und schreibt sie so, wie Excel Kopiertes erwartet: Spalten mit Tabulator, Besonderes in Anführungszeichen */
export function forClipboard(csv: string, separator: string): string {
  const text = csv.replace(/^\uFEFF/, ''), out: string[] = [];
  const put = (cell: string) => /[\t\r\n"]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell;
  let cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!;
    if (quoted) { if (c !== '"') cell += c; else if (text[i + 1] === '"') { cell += c; i++; } else quoted = false; }
    else if (c === '"') quoted = true;
    else if (c === separator) { out.push(put(cell), '\t'); cell = ''; }
    else if (c === '\n') { out.push(put(cell), '\n'); cell = ''; }
    else if (c !== '\r') cell += c;
  }
  if (cell) out.push(put(cell));
  return out.join('').replace(/\n$/, '');
}
