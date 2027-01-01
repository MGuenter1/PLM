import type { TObject, TSchema } from '@sinclair/typebox';
import { Value, ValueErrorType, type ValueError } from '@sinclair/typebox/value';
import { routes, type Input, type Output, type RouteName } from '@plm/contracts';
import { redact, unreadableKeys } from './access/redact.ts';
import { isRetryable, ProblemError, StaleConfig, type Field, type Text } from './problem.ts';
import type { Ctx, Db, Handlers } from './runtime.ts';

/** Lesende Aufrufe, die nur wegen der Größe ihrer Angaben POST verwenden. Sie laufen ohne Transaktion und ohne Kennung. */
const READ_ONLY = new Set<RouteName>(['partsQuery', 'partsRows', 'partsMatch', 'partsValues', 'duplicates', 'namePreview', 'bomCompare', 'draftCheck', 'auditCheck']);
/** Bewegt Dateien und führt seine kurze Transaktion selbst. Doppelt ausgeführt entsteht trotzdem nichts doppelt. */
const OWN_TRANSACTION = new Set<RouteName>(['uploadFinish']);
/** Hält den veröffentlichten Stand nicht fest, sondern ersetzt ihn, und prüft ihn selbst. */
const CHANGES_CONFIG = new Set<RouteName>(['draftPublish']);
/** Ihre Antwort enthält einmalig ein Geheimnis. Gespeichert wird sie ohne, eine Wiederholung bekommt es also nicht noch einmal. */
const SECRET_ANSWER = new Set<RouteName>(['userInvite', 'tokenCreate', 'webhookSave']);
export const isWrite = (name: RouteName): boolean => routes[name].method !== 'GET' && !READ_ONLY.has(name);

const isUuid = (v: string) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);

function explain(e: ValueError): { code: string; text: Text } {
  const s = e.schema as { minimum?: number; maximum?: number; minLength?: number; maxLength?: number; minItems?: number; maxItems?: number };
  const n = (de: string, en: string, code: string) => ({ code, text: { de, en } });
  switch (e.type) {
    case ValueErrorType.ObjectRequiredProperty: return n('Diese Angabe fehlt.', 'This value is missing.', 'required');
    case ValueErrorType.StringMaxLength: return n(`Höchstens ${s.maxLength} Zeichen.`, `At most ${s.maxLength} characters.`, 'max_length');
    case ValueErrorType.StringMinLength: return n(s.minLength === 1 ? 'Diese Angabe fehlt.' : `Mindestens ${s.minLength} Zeichen.`, s.minLength === 1 ? 'This value is missing.' : `At least ${s.minLength} characters.`, s.minLength === 1 ? 'required' : 'min_length');
    case ValueErrorType.IntegerMinimum: case ValueErrorType.NumberMinimum: return n(`Mindestens ${s.minimum}.`, `At least ${s.minimum}.`, 'min');
    case ValueErrorType.IntegerMaximum: case ValueErrorType.NumberMaximum: return n(`Höchstens ${s.maximum}.`, `At most ${s.maximum}.`, 'max');
    case ValueErrorType.ArrayMinItems: return n(`Mindestens ${s.minItems} ${s.minItems === 1 ? 'Eintrag' : 'Einträge'}.`, `At least ${s.minItems} ${s.minItems === 1 ? 'entry' : 'entries'}.`, 'min_items');
    case ValueErrorType.ArrayMaxItems: return n(`Höchstens ${s.maxItems} Einträge.`, `At most ${s.maxItems} entries.`, 'max_items');
    case ValueErrorType.StringPattern: return n('Hat nicht die vorgesehene Form.', 'Does not have the expected format.', 'pattern');
    default: return n('Dieser Wert passt hier nicht.', 'This value does not fit here.', 'type');
  }
}
const pathOf = (e: ValueError) => e.path.split('/').slice(1).join('.');

function verify(schema: TSchema, value: unknown): void {
  if (Value.Check(schema, value)) return;
  const fields: Field[] = [], seen = new Set<string>();
  for (const e of Value.Errors(schema, value)) {
    const path = pathOf(e);
    if (seen.has(path)) continue;
    seen.add(path);
    const { code, text } = explain(e);
    fields.push({ path, code, message: text });
    if (fields.length >= 50) break;
  }
  throw new ProblemError('validation', { fields });
}

/** Kurzer Abdruck der Eingabe: dieselbe Kennung mit anderem Inhalt ist ein Fehler des Aufrufers und keine Wiederholung. */
function print(value: unknown): string {
  const text = JSON.stringify(value) ?? '';
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); a = Math.imul(a ^ c, 0x01000193); b = Math.imul(b ^ c, 0x85ebca6b) ^ (b >>> 13); }
  return `${text.length}-${(a >>> 0).toString(16)}${(b >>> 0).toString(16)}`;
}

export interface CallRecord { route: RouteName; ms: number; error?: unknown }
export interface DispatchOptions {
  handlers: Handlers;
  /** Prüft auch die Antworten gegen den Vertrag. In Tests und Entwicklung an, im Betrieb aus. */
  checkOutput?: boolean;
  /** Nach dem Abschluss einer Änderung, vor der Antwort: hält die Indizes für den Aufrufer aktuell. */
  onCommitted?: (partIds: number[]) => Promise<void>;
  onCall?: (call: CallRecord) => void;
}
export type Dispatch = <N extends RouteName>(name: N, input: unknown, base: Omit<Ctx, 'requestId'>, requestId?: string) => Promise<Output<N>>;

/**
 * Führt jede Route des Vertrags aus: Eingabe umwandeln und prüfen, Recht prüfen, Handler rufen.
 * Schreibende Aufrufe laufen vollständig in einer Transaktion. Kommt dieselbe Kennung noch einmal, gibt es die gespeicherte Antwort.
 */
export function createDispatch({ handlers, checkOutput = false, onCommitted, onCall }: DispatchOptions): Dispatch {
  const execute = async <N extends RouteName>(name: N, raw: unknown, base: Omit<Ctx, 'requestId'>, id?: string): Promise<Output<N>> => {
    const route = routes[name];
    if (!route) throw new ProblemError('not_found');
    if (id !== undefined && !isUuid(id)) throw new ProblemError('validation', { fields: [{ path: 'X-Request-Id', code: 'pattern', message: { de: 'Die Kennung muss eine UUID sein.', en: 'The request id must be a UUID.' } }] });
    const requestId = id?.toLowerCase() ?? crypto.randomUUID();
    const given = (raw ?? {}) as Record<string, unknown>;
    // Pfad und Abfrage kommen über HTTP als Text an. Was weder dort noch im Vertrag steht, wird nicht weitergereicht.
    const pick = (schema: TSchema) => { const known = Object.keys((schema as TObject).properties ?? {}); const part = Object.fromEntries(known.filter(k => given[k] !== undefined).map(k => [k, given[k]])); return Value.Convert(schema, part) as Record<string, unknown>; };
    const params = pick(route.params), query = pick(route.query), body = given.body ?? {};
    verify(route.params, params); verify(route.query, query); verify(route.body, body);
    if (!base.actor.can(route.needs)) throw new ProblemError('forbidden');
    const handler = handlers[name] as ((ctx: Ctx, input: Input<N>) => Promise<Output<N>>) | undefined;
    if (!handler) throw new ProblemError('unavailable', { text: { de: 'Diese Funktion ist noch nicht fertig.', en: 'This feature is not ready yet.' } });
    const input = { ...query, ...params, body } as Input<N>;
    const unreadable = unreadableKeys(base.config, base.actor);
    const finish = (out: Output<N>): Output<N> => {
      // Eine leere Antwort ist {} und nie undefined, damit beide Adapter dasselbe liefern
      const value = redact(out ?? {}, unreadable);
      if (checkOutput && !Value.Check(route.res as TSchema, value)) { const first = Value.Errors(route.res as TSchema, value).First(); throw new Error(`Antwort von ${name} passt nicht zum Vertrag: ${first?.path} ${first?.message}, Wert ${JSON.stringify(first?.value)?.slice(0, 200)}`); }
      return value as Output<N>;
    };
    if (!isWrite(name) || OWN_TRANSACTION.has(name)) return finish(await handler({ ...base, requestId }, input));

    const mark = print([name, input]);
    const attempt = () => base.db.tx(async (db: Db) => {
      // Läuft derselbe Aufruf gerade woanders, wartet diese Zeile, bis er abgeschlossen ist
      const fresh = await db.query('insert into request_log (user_id, request_id, route, input_print) values ($1, $2::uuid, $3, $4) on conflict do nothing returning 1 as ok', [base.actor.id, requestId, name, mark]);
      if (!fresh.length) {
        const [known] = await db.query<{ route: string; input_print: string; response: Output<N> }>('select route, input_print, response from request_log where user_id = $1 and request_id = $2::uuid', [base.actor.id, requestId]);
        if (known?.route !== name || known.input_print !== mark) throw new ProblemError('validation', { text: { de: 'Diese Kennung wurde schon für einen anderen Aufruf verwendet.', en: 'This request id has already been used for a different call.' } });
        return { out: known.response, parts: [] };
      }
      // Bis zum Ende dieser Transaktion wird keine andere Konfiguration gültig. Geprüft und gespeichert wird also nach denselben Regeln.
      if (!CHANGES_CONFIG.has(name)) { const [held] = await db.query<{ release: number }>('select hold_config() as release'); if (held!.release !== base.config.release) throw new StaleConfig(); }
      const out = finish(await handler({ ...base, db, requestId }, input));
      await db.query('update request_log set response = $3::jsonb where user_id = $1 and request_id = $2::uuid', [base.actor.id, requestId, JSON.stringify(SECRET_ANSWER.has(name) ? { ...out as object, secret: undefined } : out)]);
      const parts = onCommitted ? await db.query<{ part_id: number }>('select distinct part_id from event where request_id = $1::uuid and part_id is not null', [requestId]) : [];
      return { out, parts: parts.map(p => p.part_id) };
    });
    for (let round = 1; ; round++) {
      try {
        const { out, parts } = await attempt();
        if (parts.length) await onCommitted!(parts);
        return out;
      } catch (error) {
        if (round >= 3 || !isRetryable(error)) throw error;
        await new Promise<void>(done => { setTimeout(done, 10 * round + Math.random() * 20); });
      }
    }
  };
  return async (name, input, base, requestId) => {
    const started = performance.now();
    try { const out = await execute(name, input, base, requestId); onCall?.({ route: name, ms: performance.now() - started }); return out; }
    catch (error) {
      if (!(error instanceof StaleConfig)) onCall?.({ route: name, ms: performance.now() - started, error });
      // Ein Konflikt bringt den aktuellen Stand mit, auch dort gelten Leserechte
      if (error instanceof ProblemError && error.current !== undefined) { const { code, text, fields } = error, current = redact(error.current, unreadableKeys(base.config, base.actor)); if (current !== error.current) throw new ProblemError(code, { text, ...(fields && { fields }), current, cause: error }); }
      throw error;
    }
  };
}

