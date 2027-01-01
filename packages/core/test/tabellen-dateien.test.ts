// Dateiformate ohne Datenbank: was geschrieben wird, kommt beim Lesen wieder heraus
import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { cellText, readCsv, writeCsv } from '../src/io/csv.ts';
import { toWinAnsi, writePdf } from '../src/io/pdf.ts';
import type { OutTable } from '../src/io/table.ts';
import { readXlsx, writeXlsx } from '../src/io/xlsx.ts';

const table: OutTable = {
  title: 'Prüfung', columns: [{ title: 'Nummer' }, { title: 'Benennung' }, { title: 'Länge [mm]', end: true }, { title: 'Gültig bis' }, { title: 'Ja' }],
  rows: [['000123', 'Größe „Öl“; Ø 5\nzweite Zeile', 1234.5, { day: '2027-03-01' }, 'Ja'], ['=1+1', '+49 7531', -0.125, { day: '1999-12-31' }, null], ["'schon", 'a"b', 1e-7, null, 'Nein'], [null, null, null, null, null], ['1E5', '1.3', 3, null, ' x ']],
};
const win1252 = (text: string) => new Uint8Array([...text].map(c => c === '€' ? 0x80 : c === '–' ? 0x96 : c.charCodeAt(0)));

describe('Excel', () => {
  it('bringt jede Zelle unverändert zurück, auch führende Nullen und Formelzeichen', async () => {
    const back = readXlsx(await writeXlsx(table));
    expect(back.rows[0]).toEqual(table.columns.map(c => c.title));
    expect(back.rows.slice(1).map(r => Array.from({ length: 5 }, (_, i) => r[i] ?? null))).toEqual(table.rows);
  });
  it('meldet kaputte und fremde Dateien verständlich', () => {
    for (const bytes of [new Uint8Array([1, 2, 3]), zipSync({ 'a.txt': strToU8('x') }), new Uint8Array()]) expect(() => readXlsx(bytes)).toThrow(/validation/);
  });
  it('entpackt keine Bombe', () => { expect(() => readXlsx(zipSync({ '[Content_Types].xml': strToU8('<Types/>'), 'xl/workbook.xml': strToU8('<workbook/>'), 'xl/worksheets/sheet1.xml': new Uint8Array(600 * 1024 * 1024) }, { level: 9 }))).toThrow(/too_large|validation/); }, 30_000);
});
describe('CSV', () => {
  it('schreibt deutsch mit Semikolon, Dezimalkomma und Tag.Monat.Jahr', async () => {
    const text = new TextDecoder().decode(await writeCsv(table, 'de'));
    expect(text).toContain('000123;"Größe „Öl“; Ø 5\nzweite Zeile";"1234,5";01.03.2027;Ja'); expect(text).toContain(`'=1+1;'+49 7531;"-0,125";31.12.1999;`);
  });
  it('schreibt englisch mit Komma und Punkt', async () => { expect(new TextDecoder().decode(await writeCsv(table, 'en'))).toContain(',1234.5,2027-03-01,Ja'); });
  it('liest die eigene Ausgabe wieder, der Schutz vor Formeln verschwindet dabei', async () => {
    for (const locale of ['de', 'en'] as const) { const back = readCsv(await writeCsv(table, locale)); expect(back.comma).toBe(locale === 'de'); expect(back.rows[2]!.slice(0, 2)).toEqual(['=1+1', '+49 7531']); expect(back.rows[1]![0]).toBe('000123'); }
  });
  it('erkennt Zeichensatz und Trennzeichen fremder Dateien', () => {
    expect(readCsv(win1252('Nummer;Länge\r\n1;5,5 € – Öl')).rows).toEqual([['Nummer', 'Länge'], ['1', '5,5 € – Öl']]);
    expect(readCsv(strToU8('a\tb\n1,5\t"x\ty"')).rows[1]).toEqual(['1,5', 'x\ty']);
    expect(readCsv(new Uint8Array([0xff, 0xfe, ...new Uint8Array(new Uint16Array([...'ä;1'].map(c => c.charCodeAt(0))).buffer)])).rows).toEqual([['ä', '1']]);
    expect(readCsv(strToU8('sep=,\na,b\n1,2')).rows).toEqual([['a', 'b'], ['1', '2']]);
  });
  it('schreibt Zahlen ohne Exponent und ohne Tausenderpunkt', () => { expect([cellText(1234567.25, 'de'), cellText(1e-7, 'de'), cellText(0, 'de')]).toEqual(['1234567,25', '0,0000001', '0']); });
});
describe('PDF', () => {
  it('ist eine gültige Datei mit Seitenzahl, Umlaute stehen im Zeichensatz der Schrift', async () => {
    const bytes = await writePdf({ ...table, rows: Array.from({ length: 200 }, () => table.rows[0]!) }, 'de', '2027-01-01'), text = String.fromCharCode(...bytes.slice(0, 8)), all = new TextDecoder('latin1').decode(bytes);
    expect(text).toBe('%PDF-1.7'.slice(0, text.length).replace('7', text[7]!)); expect(all.trimEnd().endsWith('%%EOF')).toBe(true);
    const pages = Number(/\/Count (\d+)/.exec(all)![1]); expect(pages).toBeGreaterThan(3);
    const xref = Number(/startxref\s+(\d+)/.exec(all)![1]); expect(all.slice(xref, xref + 4)).toBe('xref');
    expect(toWinAnsi('ÄÖÜß€')).toEqual([0xc4, 0xd6, 0xdc, 0xdf, 0x80]);
  });
});
