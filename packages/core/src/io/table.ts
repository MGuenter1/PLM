// Eine Tabelle aus einer Datei oder für eine Datei, unabhängig vom Format
import { ProblemError } from '../problem.ts';

/** Ein Tag steht als `{ day }`, damit er in Excel ein echtes Datum wird. `{ error }` ist eine Zelle, die Excel selbst nicht berechnen konnte. */
export type Cell = string | number | boolean | { day: string } | { error: string } | null;
/** `comma`: 1,5 ist eine Zahl mit Dezimalkomma. Sonst trennt das Komma Tausender. */
export interface TableFile { rows: Cell[][]; comma: boolean; /** Namen weiterer Tabellenblätter mit Inhalt, die niemand liest */ otherSheets: string[] }
export interface Column { title: string; /** rechtsbündig */ end?: boolean; /** Breite in Zeichen */ width?: number }
export interface OutTable { title: string; columns: Column[]; rows: Cell[][]; /** Ebene je Zeile ab 1, macht Ebenen in Excel einklappbar */ levels?: number[]; /** Hinweis unter der Überschrift, nur im PDF */ note?: string }

export const MAX_ROWS = 100_000, MAX_COLUMNS = 400, MAX_BYTES = 60 * 1024 * 1024;
export const isBlank = (cell: Cell | undefined): boolean => cell === null || cell === undefined || (typeof cell === 'string' && cell.trim() === '');
export const unreadable = (de: string, en: string) => new ProblemError('validation', { text: { de, en } });
export const tooLarge = () => new ProblemError('too_large', { text: { de: `Die Tabelle ist zu groß. Möglich sind ${MAX_ROWS.toLocaleString('de')} Zeilen und ${MAX_COLUMNS} Spalten. Bitte in mehrere Dateien teilen.`, en: `The table is too large. The limit is ${MAX_ROWS.toLocaleString('en')} rows and ${MAX_COLUMNS} columns. Please split it into several files.` } });
/** Lässt andere Aufrufe zu Wort kommen, solange eine große Tabelle entsteht */
export const breathe = () => new Promise<void>(done => { setTimeout(done, 0); });
