import type { FieldError, Problem } from '@plm/contracts';
import type { Static } from '@sinclair/typebox';

export type ErrorCode = Problem['code'];
export type Field = Static<typeof FieldError>;
export type Text = { de: string; en?: string };

const STATUS: Record<ErrorCode, number> = { validation: 422, conflict: 409, locked: 423, transition: 409, checks_failed: 422, cycle: 422, duplicate: 409, forbidden: 403, unauthenticated: 401, not_found: 404, too_large: 413, too_many: 429, unavailable: 503, internal: 500 };
const DEFAULT: Record<ErrorCode, Text> = {
  validation: { de: 'Einige Angaben passen nicht. Bitte die markierten Felder prüfen.', en: 'Some values are not valid. Please check the marked fields.' },
  conflict: { de: 'Jemand anderes hat das inzwischen geändert. Bitte die beiden Stände vergleichen.', en: 'Someone else has changed this in the meantime. Please compare both versions.' },
  locked: { de: 'Dieser Stand ist gesperrt. Für eine Änderung bitte eine neue Revision anlegen.', en: 'This version is locked. Please create a new revision to change it.' },
  transition: { de: 'Dieser Statuswechsel ist hier nicht vorgesehen.', en: 'This status change is not allowed here.' },
  checks_failed: { de: 'Vor diesem Schritt fehlen noch Angaben.', en: 'Some requirements for this step are not met yet.' },
  cycle: { de: 'Eine Baugruppe kann sich nicht selbst enthalten.', en: 'An assembly cannot contain itself.' },
  duplicate: { de: 'Das gibt es schon. Bitte einen anderen Wert wählen.', en: 'This already exists. Please choose a different value.' },
  forbidden: { de: 'Dafür fehlt dir das Recht. Die Administration kann es vergeben.', en: 'You are not allowed to do this. An administrator can grant access.' },
  unauthenticated: { de: 'Bitte zuerst anmelden.', en: 'Please sign in first.' },
  not_found: { de: 'Das wurde nicht gefunden. Vielleicht wurde es gelöscht, oder der Zugriff fehlt.', en: 'This was not found. It may have been deleted, or you may not have access.' },
  too_large: { de: 'Das ist zu groß.', en: 'This is too large.' },
  too_many: { de: 'Das waren zu viele Versuche in kurzer Zeit. Bitte einen Moment warten.', en: 'Too many attempts in a short time. Please wait a moment.' },
  unavailable: { de: 'Das ist gerade nicht verfügbar. Bitte später erneut versuchen.', en: 'This is not available right now. Please try again later.' },
  internal: { de: 'Das hat nicht geklappt. Der Fehler ist protokolliert, bitte erneut versuchen.', en: 'Something went wrong. The error has been logged, please try again.' },
};

/** Jeder erwartete Fehler der Fachlogik. Nur sein Text erreicht den Benutzer. */
export class ProblemError extends Error {
  readonly code: ErrorCode;
  readonly text: Text;
  readonly fields: Field[] | undefined;
  readonly current: unknown;
  constructor(code: ErrorCode, options: { text?: Text; fields?: Field[]; current?: unknown; cause?: unknown } = {}) {
    super(`${code}: ${(options.text ?? DEFAULT[code]).de}`, { cause: options.cause });
    this.name = 'ProblemError';
    this.code = code;
    this.text = options.text ?? DEFAULT[code];
    this.fields = options.fields;
    this.current = options.current;
  }
}

/** Die Konfiguration im Arbeitsspeicher ist älter als die in der Datenbank. `createApp` liest sie neu und wiederholt den Aufruf. */
export class StaleConfig extends ProblemError { constructor() { super('unavailable'); this.name = 'StaleConfig'; } }

const SQL: Record<string, ErrorCode> = { PL001: 'locked', PL002: 'transition', '23505': 'duplicate', '23514': 'validation', '23503': 'validation', '23502': 'validation', '22P02': 'validation', '22003': 'validation', '40001': 'conflict', '40P01': 'conflict', '57P01': 'unavailable', '57P03': 'unavailable', '53300': 'unavailable', ECONNREFUSED: 'unavailable', ECONNRESET: 'unavailable' };
const sqlCode = (error: unknown) => typeof error === 'object' && error !== null && 'code' in error ? String((error as { code: unknown }).code) : '';

/** Die Datenbank hat zwei gleichzeitige Änderungen gegeneinander abgebrochen. Ein neuer Versuch gelingt meistens. */
export const isRetryable = (error: unknown): boolean => ['40001', '40P01'].includes(sqlCode(error));

/** Übersetzt jeden Fehler in einen ProblemError. Meldungen der Datenbank bleiben im Protokoll des Servers. */
export function toProblemError(error: unknown): ProblemError {
  if (error instanceof ProblemError) return error;
  return new ProblemError(SQL[sqlCode(error)] ?? 'internal', { cause: error });
}

export function toProblem(error: unknown, requestId: string): Problem {
  const e = toProblemError(error);
  return { code: e.code, status: STATUS[e.code], message: e.text, requestId, ...(e.fields && { fields: e.fields }), ...(e.current !== undefined && { current: e.current }) };
}
