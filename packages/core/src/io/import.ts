// Tabelle einlesen: Datei öffnen, zuordnen, prüfen und erst nach einem Prüflauf mit demselben Ergebnis schreiben
import type { Input, Output } from '@plm/contracts';
import { readFile } from '../files/uploads.ts';
import { ProblemError } from '../problem.ts';
import type { Ctx } from '../runtime.ts';
import { readSheet, targetsOf } from './columns.ts';
import { readCsv } from './csv.ts';
import { planEbomImport } from './import-ebom.ts';
import { planPartsImport } from './import-parts.ts';
import { MAX_BYTES, tooLarge, unreadable, type TableFile } from './table.ts';
import { readXlsx } from './xlsx.ts';

async function open(ctx: Ctx, id: number): Promise<{ name: string; table: TableFile }> {
  // Nur was die Person selbst hochgeladen hat: sonst ließe sich über die Nummer jede Datei im System ansehen
  const [own] = await ctx.db.query('select 1 from file where id = $1 and uploaded_by = $2', [id, ctx.actor.id]);
  if (!own) throw new ProblemError('not_found', { text: { de: 'Diese Datei gibt es nicht. Bitte noch einmal hochladen.', en: 'This file does not exist. Please upload it again.' } });
  const file = await readFile(ctx.db, id);
  if (!['csv', 'xlsx', 'txt'].includes(file.format)) throw unreadable(/^xls/.test(file.format) ? 'Dieses Excel-Format wird nicht gelesen. Bitte in Excel als .xlsx oder .csv speichern.' : 'Möglich sind Dateien mit der Endung .xlsx und .csv.', 'Please use a file ending in .xlsx or .csv.');
  if (file.size > MAX_BYTES) throw tooLarge();
  const reader = (await ctx.files.get(file.sha256)).getReader(), bytes = new Uint8Array(file.size);
  for (let at = 0; ;) { const { done, value } = await reader.read(); if (done || !value) break; bytes.set(value, at); at += value.byteLength; }
  return { name: file.name, table: file.format === 'xlsx' ? readXlsx(bytes) : readCsv(bytes) };
}

export async function tableImport(ctx: Ctx, { body }: Input<'tableImport'>): Promise<Output<'tableImport'>> {
  if (!ctx.actor.can(body.target === 'parts' ? 'part.edit' : 'ebom.edit')) throw new ProblemError('forbidden');
  const { name, table } = await open(ctx, body.fileId), targets = targetsOf(ctx, body.target), sheet = readSheet(ctx, table, targets, body);
  const plan = body.target === 'parts' ? await planPartsImport(ctx, sheet, body, name) : await planEbomImport(ctx, sheet, body, name), { counts } = plan;
  const required = body.target === 'parts' ? ['$number', '$name', '$class'] : ['$number'], missing = !required.some(k => sheet.used.has(k)), label = required.map(k => `„${targets.find(t => t.key === k)!.label.de}“`).join(' oder ');
  if (missing) { counts.errors = [{ row: 0, message: { de: `Es fehlt eine Spalte für ${label}. Bitte zuordnen.`, en: 'The column with the part number is missing. Please assign it.' } }]; counts.failed = sheet.rows.length; counts.warnings = []; counts.samples = []; counts.created = counts.updated = 0; }
  if (table.otherSheets.length) counts.warnings.unshift({ row: 0, message: { de: `Gelesen wird nur das erste Tabellenblatt. Nicht gelesen: ${table.otherSheets.slice(0, 5).join(', ')}.`, en: `Only the first worksheet is read. Not read: ${table.otherSheets.slice(0, 5).join(', ')}.` } });
  const [print] = await ctx.db.query<{ token: string }>('select md5($1) as token', [JSON.stringify([ctx.config.release, body.fileId, body.target, body.skipErrors ?? false, plan.print])]), token = print!.token;
  const report = { columns: sheet.columns, targets: targets.map(t => ({ key: t.key, label: t.label })), rows: sheet.rows.length, ...counts, token, done: false };
  if (body.dryRun) return report;
  if (!body.token) throw new ProblemError('validation', { fields: [{ path: 'token', code: 'required', message: { de: 'Bitte zuerst den Prüflauf starten und seinen Abdruck mitschicken.', en: 'Please run the check first and send its token.' } }] });
  if (body.token !== token) throw new ProblemError('conflict', { text: { de: 'Seit dem Prüflauf hat sich etwas geändert. Bitte noch einmal prüfen.', en: 'Something has changed since the check. Please run it again.' } });
  if (counts.errors.length && (missing || body.target === 'ebom' || !body.skipErrors)) throw new ProblemError('validation', { text: { de: `${counts.failed === 1 ? 'Eine Zeile hat' : `${counts.failed} Zeilen haben`} Fehler. Eingelesen wurde nichts.`, en: `${counts.failed === 1 ? 'One row has' : `${counts.failed} rows have`} errors. Nothing was imported.` } });
  return { ...report, ...await plan.run(), done: true };
}
