// Liest die erste Tabelle einer Excel-Datei (.xlsx) im Browser, dazu CSV und eingefügten Text. Nur Werte, keine Formeln und Formate.
const MAX = 50_000_000;
export class SheetError extends Error {}

async function unzip(bytes: Uint8Array): Promise<(name: string) => Promise<string | undefined>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new SheetError('zip');
  const files = new Map<string, { at: number; size: number; full: number; packed: boolean }>();
  for (let i = 0, at = view.getUint32(end + 16, true), n = view.getUint16(end + 10, true); i < n && view.getUint32(at, true) === 0x02014b50; i++) {
    const name = view.getUint16(at + 28, true);
    files.set(new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + name)), { at: view.getUint32(at + 42, true), size: view.getUint32(at + 20, true), full: view.getUint32(at + 24, true), packed: view.getUint16(at + 10, true) !== 0 });
    at += 46 + name + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return async name => {
    const f = files.get(name);
    if (!f) return undefined;
    if (f.full > MAX) throw new SheetError('large');
    const start = f.at + 30 + view.getUint16(f.at + 26, true) + view.getUint16(f.at + 28, true), data = bytes.slice(start, start + f.size);
    if (!f.packed) return new TextDecoder().decode(data);
    // Die Größe im Verzeichnis kann gelogen sein, deshalb beim Auspacken mitzählen
    const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader(), decoder = new TextDecoder();
    let text = '', total = 0;
    for (;;) { const { done, value } = await reader.read(); if (done) return text + decoder.decode(); total += value.length; if (total > MAX) { void reader.cancel(); throw new SheetError('large'); } text += decoder.decode(value, { stream: true }); }
  };
}
const ENTITY: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const plain = (xml: string) => xml.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex?: string, dec?: string, name?: string) => hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITY[name!] ?? all);
/** Text einer Zelle. Ausspracheangaben (rPh) gehören nicht dazu. */
const textOf = (xml: string) => [...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?t>/g)].map(m => plain(m[1]!)).join('');
const columnOf = (ref: string) => [...ref.replace(/\d+$/, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

export async function readXlsx(bytes: Uint8Array): Promise<string[][]> {
  const read = await unzip(bytes), book = await read('xl/workbook.xml'), links = await read('xl/_rels/workbook.xml.rels');
  const id = /<(?:\w+:)?sheet\b[^>]*\br:id="([^"]+)"/.exec(book ?? '')?.[1], link = [...(links ?? '').matchAll(/<Relationship\b[^>]*>/g)].map(m => m[0]).find(r => r.includes(`Id="${id}"`)), target = /\bTarget="([^"]+)"/.exec(link ?? '')?.[1] ?? 'worksheets/sheet1.xml';
  const sheet = await read(target.startsWith('/') ? target.slice(1) : `xl/${target}`);
  if (sheet === undefined) throw new SheetError('sheet');
  const shared = [...(await read('xl/sharedStrings.xml') ?? '').matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map(m => textOf(m[1] ?? '')), rows: string[][] = [];
  for (const [, body = ''] of sheet.matchAll(/<(?:\w+:)?row\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    const row: string[] = [];
    for (const [, head = '', cell = ''] of body.matchAll(/<(?:\w+:)?c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?c>)/g)) {
      const ref = /\br="([A-Z]+\d+)"/.exec(head)?.[1], type = /\bt="(\w+)"/.exec(head)?.[1], value = /<(?:\w+:)?v(?:\s[^>]*)?>([\s\S]*?)<\/(?:\w+:)?v>/.exec(cell)?.[1] ?? '', at = ref ? columnOf(ref) : row.length;
      if (at > 200) continue;
      while (row.length < at) row.push('');
      row[at] = (type === 's' ? shared[Number(value)] ?? '' : type === 'inlineStr' ? textOf(cell) : type === 'b' ? value === '1' ? 'ja' : 'nein' : type === 'e' ? '' : plain(value)).trim();
    }
    rows.push(row);
  }
  return rows;
}
/** Text aus der Zwischenablage oder CSV. Anführungszeichen dürfen Trennzeichen und Zeilenumbrüche enthalten. */
export function readText(text: string): string[][] {
  const source = text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n'), first = source.split('\n', 1)[0]!, sign = first.includes('\t') ? '\t' : first.includes(';') ? ';' : source.includes('\t') ? '\t' : source.includes(';') ? ';' : /^[^"]*,|^"[^"]*",/.test(first) ? ',' : '\t', rows: string[][] = [[]];
  let cell = '', quoted = false;
  const done = () => { rows.at(-1)!.push(cell.trim()); cell = ''; };
  for (let i = 0; i < source.length; i++) {
    const c = source[i]!;
    if (quoted) { if (c !== '"') cell += c; else if (source[i + 1] === '"') { cell += '"'; i++; } else quoted = false; }
    else if (c === '"' && !cell.trim()) { quoted = true; cell = ''; } else if (c === sign) done(); else if (c === '\n') { done(); rows.push([]); } else cell += c;
  }
  done();
  return rows;
}
export async function readSheet(file: File): Promise<string[][]> {
  if (file.size > MAX) throw new SheetError('large');
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) return readXlsx(bytes);
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new SheetError('old');
  // CSV aus einem deutschen Excel ist oft kein UTF-8
  try { return readText(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { return readText(new TextDecoder('windows-1252').decode(bytes)); }
}
