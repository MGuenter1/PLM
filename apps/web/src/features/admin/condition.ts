// Bedingungen wie „Oberfläche ist verzinkt oder vernickelt“ als Zeilen statt als Formel. Was sich so nicht zeigen lässt, bleibt eine Formel.
import { compile, type Expr } from '@plm/core/config-draft';

export type Const = string | number | boolean;
export interface Test { key: string; /** in und not: einer oder keiner der Werte, das Attribut muss dabei ausgefüllt sein */ op: 'in' | 'not' | 'filled' | 'empty' | '<' | '<=' | '>' | '>='; values: Const[] }
export interface Condition { join: 'and' | 'or'; tests: Test[] }

const quote = (v: Const) => typeof v === 'string' ? `'${v.replace(/[\\']/g, '\\$&')}'` : String(v);
function writeTest({ key, op, values }: Test): string {
  if (op === 'filled') return `${key} != null`;
  if (op === 'empty') return `${key} = null`;
  if (op === 'in') return values.length ? values.map(v => `${key} = ${quote(v)}`).join(' or ') : '';
  // „ist nicht“ allein wäre auch bei einem leeren Wert wahr, das erwartet niemand
  if (op === 'not') return values.length ? [`${key} != null`, ...values.map(v => `${key} != ${quote(v)}`)].join(' and ') : '';
  return typeof values[0] === 'number' ? `${key} ${op} ${values[0]}` : '';
}
/** Unfertige Zeilen fehlen im Ergebnis. Leer heißt: immer sichtbar. */
export function writeCondition({ join, tests }: Condition): string {
  const parts = tests.map(t => ({ t, text: writeTest(t) })).filter(p => p.text);
  return parts.map(({ t, text }) => parts.length > 1 && ((t.op === 'in' && t.values.length > 1 && join === 'and') || (t.op === 'not' && join === 'or')) ? `(${text})` : text).join(` ${join} `);
}

const flat = (e: Expr, op: 'and' | 'or'): Expr[] => e.t === 'bin' && e.op === op ? [...flat(e.a, op), ...flat(e.b, op)] : [e];
const constant = (e: Expr): { v: Const | null } | null => e.t === 'const' ? { v: e.v } : e.t === 'un' && e.op === '-' && e.a.t === 'const' && typeof e.a.v === 'number' ? { v: -e.a.v } : null;
type Single = { key: string; op: '=' | '!=' | '<' | '<=' | '>' | '>='; v: Const | null };
function single(e: Expr): Single | null {
  if (e.t === 'ref') return { key: e.key, op: '=', v: true };
  if (e.t === 'un' && e.op === 'not' && e.a.t === 'ref') return null;   // auch wahr, wenn nichts angegeben ist
  if (e.t !== 'bin' || e.a.t !== 'ref' || !['=', '!=', '<', '<=', '>', '>='].includes(e.op)) return null;
  const c = constant(e.b);
  return c && { key: e.a.key, op: e.op as Single['op'], v: c.v };
}
/** Fasst Nachbarn über dasselbe Attribut zusammen: a = 1 or a = 2 wird „ist 1 oder 2“ */
function group(parts: Expr[], join: 'and' | 'or'): Test[] | null {
  const out: Test[] = [], same = join === 'or' ? '=' : '!=';
  for (let i = 0; i < parts.length;) {
    const first = single(parts[i]!);
    if (!first) { const inner = nested(parts[i]!, join); if (!inner) return null; out.push(inner); i++; continue; }
    const run = [first];
    while (first.op === same && i + run.length < parts.length) { const next = single(parts[i + run.length]!); if (next?.key !== first.key || next.op !== same) break; run.push(next); }
    i += run.length;
    const test = toTest(run);
    if (!test) return null;
    out.push(test);
  }
  return out;
}
function toTest(run: Single[]): Test | null {
  const { key, op } = run[0]!, values = run.flatMap(r => r.v === null ? [] : [r.v]), withNull = values.length < run.length;
  if (op === '=') return withNull ? values.length ? null : { key, op: 'empty', values: [] } : { key, op: 'in', values };
  if (op === '!=') return !withNull ? null : values.length ? { key, op: 'not', values } : { key, op: 'filled', values: [] };
  return typeof values[0] === 'number' ? { key, op, values: [values[0]] } : null;
}
function nested(e: Expr, outer: 'and' | 'or'): Test | null { const inner = outer === 'and' ? 'or' : 'and', tests = e.t === 'bin' && e.op === inner ? group(flat(e, inner), inner) : null; return tests?.length === 1 ? tests[0]! : null; }

export function readCondition(text: string): Condition | null {
  let e: Expr;
  try { e = compile(text); } catch { return null; }
  const join = e.t === 'bin' && e.op === 'or' ? 'or' : 'and', tests = group(flat(e, join), join);
  return tests && { join: tests.length === 1 ? 'and' : join, tests };
}
