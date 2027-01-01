// Excel-Dateien (.xlsx) lesen und schreiben: ein ZIP mit XML. Gelesen wird das erste sichtbare Blatt mit Inhalt, Formeln mit ihrem gespeicherten Ergebnis. Makros und Verweise nach außen fasst hier niemand an.
import { strFromU8, strToU8, unzipSync, Zip, ZipDeflate } from 'fflate';
import { breathe, isBlank, MAX_COLUMNS, MAX_ROWS, tooLarge, unreadable, type Cell, type OutTable, type TableFile } from './table.ts';

const MAX_XML = 400 * 1024 * 1024, MAX_TEXT = 32_767, DAY = 86_400_000;
const broken = () => unreadable('Diese Excel-Datei lässt sich nicht lesen. Ist sie vielleicht mit einem Kennwort geschützt? Sonst bitte in Excel neu als .xlsx oder CSV speichern.', 'This Excel file cannot be read. Is it password protected? Otherwise please save it again as .xlsx or CSV.');

const unescapeXml = (s: string) => !s.includes('&') ? s : s.replace(/&(lt|gt|quot|apos|amp|#x?[0-9a-f]+);/gi, (_, e: string) => e[0] === '#' ? String.fromCodePoint(Math.min(0x10ffff, /x/i.test(e[1]!) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)) || 0xfffd) : ({ lt: '<', gt: '>', quot: '"', apos: '\'', amp: '&' } as Record<string, string>)[e.toLowerCase()]!);
/** Excel schreibt Steuerzeichen als _x000D_ */
const readText = (s: string) => { const plain = unescapeXml(s); return plain.includes('_x') ? plain.replace(/_x([0-9a-f]{4})_/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))) : plain; };
const attribute = (tag: string, name: string): string | undefined => { const m = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag); return m ? unescapeXml(m[1] ?? m[2] ?? '') : undefined; };
/** Text aus <t>, ohne Lautschrift in <rPh> */
const texts = (xml: string) => { let out = ''; for (const m of xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '').matchAll(/<t\b[^>]*?(?:\/>|>([^<]*)<\/t>)/g)) out += m[1] ?? ''; return readText(out); };
const columnOf = (ref: string) => { let n = 0; for (let i = 0; i < ref.length; i++) { const c = ref.charCodeAt(i); if (c < 65 || c > 90) break; n = n * 26 + c - 64; } return n - 1; };

/** Ist das ein Zahlenformat für Tage? Reine Uhrzeiten zählen nicht. */
function isDayFormat(id: number, code: string | undefined): boolean {
  if (code === undefined) return (id >= 14 && id <= 17) || id === 22 || (id >= 27 && id <= 36) || (id >= 50 && id <= 58);
  const plain = code.split(';')[0]!.replace(/"[^"]*"|\\.|\[[^\]]*\]|_.|\*./g, '');
  return /[dy]/i.test(plain) || (/m/i.test(plain) && !/[hs0#?]/i.test(plain));
}

export function readXlsx(bytes: Uint8Array): TableFile {
  let size = 0, files: Record<string, Uint8Array>;
  try { files = unzipSync(bytes, { filter: f => { if (!/\.(xml|rels)$/i.test(f.name) || !/^\/?(xl\/(workbook|sharedStrings|styles|worksheets\/|_rels\/)|_rels\/)/i.test(f.name)) return false; size += f.originalSize; if (size > MAX_XML) throw tooLarge(); return true; } }); }
  catch (error) { if (error instanceof Error && error.name === 'ProblemError') throw error; throw broken(); }
  const byName = new Map(Object.entries(files).map(([k, v]) => [k.replace(/^\//, '').toLowerCase(), v]));
  // Manche Programme schreiben jedes Element mit Vorsilbe, etwa <x:row>
  const xmlOf = (path: string): string => { const data = byName.get(path.toLowerCase()); if (!data) return ''; const xml = strFromU8(data); return /^(?:<\?[^>]*>\s*)?<\w+:/.test(xml.slice(0, 400).replace(/^\ufeff/, '')) ? xml.replace(/<(\/?)[a-z]\w*:(?=[a-zA-Z])/g, '<$1') : xml; };
  const book = xmlOf('xl/workbook.xml');
  if (!book) throw broken();
  const targets = new Map([...xmlOf('xl/_rels/workbook.xml.rels').matchAll(/<Relationship\b([^>]*)>/g)].map(m => [attribute(m[1]!, 'Id') ?? '', attribute(m[1]!, 'Target') ?? '']));
  const shift = /<workbookPr\b[^>]*date1904\s*=\s*["'](1|true)["']/.test(book) ? 1462 : 0;

  const strings: string[] = [];
  for (const m of xmlOf('xl/sharedStrings.xml').matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) strings.push(texts(m[1] ?? ''));
  const styles = xmlOf('xl/styles.xml'), codes = new Map([...styles.matchAll(/<numFmt\b([^>]*)>/g)].map(m => [Number(attribute(m[1]!, 'numFmtId')), attribute(m[1]!, 'formatCode') ?? '']));
  const isDay = [...(/<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? '').matchAll(/<xf\b([^>]*)>/g)].map(m => { const id = Number(attribute(m[1]!, 'numFmtId') ?? 0); return isDayFormat(id, codes.get(id)); });

  const day = (serial: number): Cell => {
    const whole = Math.floor(serial + shift);
    if (whole < 1 || whole > 2_958_465) return serial;
    // Excel kennt den 29. Februar 1900, den es nie gab
    return { day: new Date(Date.UTC(1899, 11, whole < 60 ? 31 : 30) + whole * DAY).toISOString().slice(0, 10) };
  };
  const cell = (tag: string, body: string): Cell => {
    const type = attribute(tag, 't') ?? 'n';
    if (type === 'inlineStr') return texts(body) || null;
    const raw = /<v\b[^>]*>([^<]*)<\/v>/.exec(body)?.[1];
    if (raw === undefined) return /<f\b/.test(body) ? { error: '=…' } : null;
    if (type === 's') return strings[Number(raw)] || null;
    if (type === 'str') return readText(raw) || null;
    if (type === 'b') return raw === '1' || raw === 'true';
    if (type === 'e') return { error: readText(raw) };
    if (type === 'd') return /^\d{4}-\d\d-\d\d/.test(raw) ? { day: raw.slice(0, 10) } : readText(raw);
    const n = Number(Number(raw).toPrecision(15));   // 0,1 + 0,2 zeigt Excel als 0,3, in der Datei stehen mehr Stellen
    return !Number.isFinite(n) ? readText(raw) : isDay[Number(attribute(tag, 's') ?? 0)] ? day(n) : n;
  };
  const read = (path: string): Cell[][] => {
    const rows: Cell[][] = [];
    let next = 0;
    for (const r of xmlOf(path).matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const at = Number(attribute(r[1]!, 'r') ?? next + 1) - 1, row: Cell[] = [];
      next = at + 1;
      for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const ref = attribute(c[1]!, 'r'), col = ref ? columnOf(ref) : row.length, value = c[2] ? cell(c[1]!, c[2]) : null;
        if (value === null || col < 0) { if (!ref) row.push(null); continue; }
        if (col >= MAX_COLUMNS) { if (!isBlank(value)) throw tooLarge(); continue; }
        while (row.length < col) row.push(null);
        row[col] = value;
      }
      if (!row.some(c => !isBlank(c))) continue;   // nur formatierte, leere Zeilen reichen oft bis ans Ende des Blatts
      if (at > MAX_ROWS) throw tooLarge();
      while (rows.length < at) rows.push([]);
      rows[at] = row;
    }
    return rows;
  };
  const sheets = [...book.matchAll(/<sheet\b([^>]*)>/g)].map(m => { const target = targets.get(attribute(m[1]!, 'id') ?? '') ?? ''; return { name: attribute(m[1]!, 'name') ?? '', hidden: /^(hidden|veryHidden)$/.test(attribute(m[1]!, 'state') ?? ''), path: target.startsWith('/') ? target.slice(1) : `xl/${target}` }; }).filter(s => !s.hidden && byName.has(s.path.toLowerCase()));
  for (const [i, s] of sheets.entries()) { const rows = read(s.path); if (rows.length) return { rows, comma: true, otherSheets: sheets.slice(i + 1).filter(o => /<v\b|<is\b/.test(xmlOf(o.path))).map(o => o.name) }; }
  if (!sheets.length) throw broken();
  return { rows: [], comma: true, otherSheets: [] };
}

const escapeXml = (s: string) => s.replace(/_(?=x[0-9a-f]{4}_)/gi, '_x005F_').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!).replace(/[\u0000-\u0008\u000b-\u001f\ufffe\uffff]/g, c => `_x${c.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0')}_`);
const letters = (n: number): string => n < 26 ? String.fromCharCode(65 + n) : letters(Math.floor(n / 26) - 1) + letters(n % 26);
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"', REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', PACK = 'http://schemas.openxmlformats.org/package/2006';
/** Länger passt ein Text nicht in eine Zelle von Excel */
export const fitText = (text: string) => text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) : text;
const serialOf = (day: string) => { const n = Math.round((Date.parse(`${day}T00:00:00Z`) - Date.UTC(1899, 11, 30)) / DAY); return n >= 61 ? n : null; };

export async function writeXlsx(table: OutTable): Promise<Uint8Array> {
  const chunks: Uint8Array[] = [];
  let failed: Error | null = null;
  const zip = new Zip((error, data) => { if (error) failed = error; else chunks.push(data); });
  const file = (name: string) => { const f = new ZipDeflate(name, { level: 4 }); f.mtime = new Date(Date.UTC(2026, 0, 1)); zip.add(f); return f; }, whole = (name: string, xml: string) => file(name).push(strToU8(HEAD + xml), true);
  const sheetName = escapeXml(table.title.replace(/[\\/?*[\]:]/g, ' ').replace(/^'+|'+$/g, '').slice(0, 31).trim() || 'Tabelle'), last = letters(Math.max(0, table.columns.length - 1));
  whole('[Content_Types].xml', `<Types xmlns="${PACK}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
  whole('_rels/.rels', `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
  whole('xl/workbook.xml', `<workbook ${MAIN} xmlns:r="${REL}"><sheets><sheet name="${sheetName}" sheetId="1" r:id="rId1"/></sheets></workbook>`);
  whole('xl/_rels/workbook.xml.rels', `<Relationships xmlns="${PACK}/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/></Relationships>`);
  // Formate: 0 = ohne, 1 = Kopfzeile, 2 = Datum in der Schreibweise des Rechners, 3 = Text, damit Excel aus „8.8“ beim Bearbeiten kein Datum macht
  whole('xl/styles.xml', `<styleSheet ${MAIN}><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE8EDF3"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="14" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs></styleSheet>`);

  const names = table.columns.map((_, i) => letters(i)), text = (ref: string, value: string, style: number) => `<c r="${ref}" s="${style}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(fitText(value))}</t></is></c>`;
  const cellXml = (cell: Cell, ref: string): string => {
    if (cell === null || cell === '') return '';
    if (typeof cell === 'number') return Number.isFinite(cell) ? `<c r="${ref}"><v>${cell}</v></c>` : '';
    if (typeof cell === 'boolean') return `<c r="${ref}" t="b"><v>${cell ? 1 : 0}</v></c>`;
    if (typeof cell === 'string') return text(ref, cell, 3);
    if ('error' in cell) return text(ref, cell.error, 3);
    const serial = serialOf(cell.day);
    return serial === null ? text(ref, cell.day, 3) : `<c r="${ref}" s="2"><v>${serial}</v></c>`;
  };
  const sheet = file('xl/worksheets/sheet1.xml');
  sheet.push(strToU8(`${HEAD}<worksheet ${MAIN}><sheetPr><outlinePr summaryBelow="0"/></sheetPr><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"${table.levels ? ` outlineLevelRow="${Math.min(7, table.levels.reduce((m, l) => Math.max(m, l - 1), 0))}"` : ''}/><cols>${table.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Math.max(8, Math.min(60, c.width ?? c.title.length + 3))}" customWidth="1"/>`).join('')}</cols><sheetData><row r="1">${table.columns.map((c, i) => text(`${names[i]}1`, c.title, 1)).join('')}</row>`));
  for (let i = 0; i < table.rows.length; i += 1000) {
    sheet.push(strToU8(table.rows.slice(i, i + 1000).map((cells, k) => { const r = i + k + 2, level = Math.min(7, (table.levels?.[i + k] ?? 1) - 1); return `<row r="${r}"${level > 0 ? ` outlineLevel="${level}"` : ''}>${cells.map((c, n) => cellXml(c, `${names[n]}${r}`)).join('')}</row>`; }).join('')));
    await breathe();
  }
  sheet.push(strToU8(`</sheetData><autoFilter ref="A1:${last}${table.rows.length + 1}"/></worksheet>`), true);
  zip.end();
  if (failed) throw failed;
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.byteLength, 0));
  chunks.reduce((at, c) => { out.set(c, at); return at + c.byteLength; }, 0);
  return out;
}
