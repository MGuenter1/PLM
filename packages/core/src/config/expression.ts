// Kleine Ausdruckssprache für Formeln, Sichtbarkeit und Benennung. Eigener Parser, kein eval.
// Beispiele:  volumen * dichte / 1000      oberflaeche != 'blank' and not lackiert      concat('Welle ', durchmesser, '×', laenge)
import type { AttrValue } from '@plm/contracts';

export type Value = AttrValue | null;
type Unary = '-' | 'not';
type Binary = '+' | '-' | '*' | '/' | '=' | '!=' | '<' | '<=' | '>' | '>=' | 'and' | 'or';
export type Expr =
  | { t: 'const'; v: number | string | boolean | null } | { t: 'ref'; key: string; at: number }
  | { t: 'un'; op: Unary; a: Expr; at: number } | { t: 'bin'; op: Binary; a: Expr; b: Expr; at: number } | { t: 'call'; fn: FunctionName; args: Expr[]; at: number };

const FUNCTIONS = { if: [3, 3], min: [1, 20], max: [1, 20], round: [1, 2], concat: [1, 50] } as const satisfies Record<string, readonly [number, number]>;
type FunctionName = keyof typeof FUNCTIONS;
const isFunction = (name: string): name is FunctionName => Object.hasOwn(FUNCTIONS, name);

export class ExpressionError extends Error {
  /** Stelle im Text, ab 0 gezählt */
  readonly at: number;
  readonly text: { de: string; en: string };
  constructor(at: number, de: string, en: string) { super(`${de} (Stelle ${at + 1})`); this.name = 'ExpressionError'; this.at = at; this.text = { de, en }; }
}

const LIMIT = 2000, DEPTH = 60;
const TOKEN = /\s*(?:(\d+(?:\.\d+)?|\.\d+)|('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")|(\$?[a-z][a-z0-9_]*)|(<=|>=|!=|<>|==|[-+*/=<>(),]))/iy;
interface Token { kind: 'num' | 'str' | 'name' | 'op' | 'end'; text: string; at: number }

function tokenize(source: string): Token[] {
  if (source.length > LIMIT) throw new ExpressionError(LIMIT, `Höchstens ${LIMIT} Zeichen`, `At most ${LIMIT} characters`);
  const out: Token[] = [];
  let i = 0;
  while (source.slice(i).trim()) {
    TOKEN.lastIndex = i;
    const m = TOKEN.exec(source);
    if (!m) { const at = i + source.slice(i).search(/\S/); throw new ExpressionError(at, `Unerwartetes Zeichen „${source[at]}“`, `Unexpected character “${source[at]}”`); }
    const text = m[1] ?? m[2] ?? m[3] ?? m[4]!;
    out.push({ kind: m[1] ? 'num' : m[2] ? 'str' : m[3] ? 'name' : 'op', text: m[3] ? text.toLowerCase() : text, at: TOKEN.lastIndex - text.length });
    i = TOKEN.lastIndex;
  }
  out.push({ kind: 'end', text: '', at: source.length });
  return out;
}

// Bindungsstärke: je größer, desto enger
const POWER = new Map(Object.entries({ or: 1, and: 2, '=': 4, '!=': 4, '<': 4, '<=': 4, '>': 4, '>=': 4, '+': 5, '-': 5, '*': 6, '/': 6 }));
const named = (text: string) => text === '==' ? '=' : text === '<>' ? '!=' : text;

export function parse(source: string): Expr {
  const tokens = tokenize(source);
  let i = 0, depth = 0;
  const peek = () => tokens[i]!, next = () => tokens[i++]!;
  const expected = (what: string, en: string) => { const t = peek(); return new ExpressionError(t.at, t.kind === 'end' ? `Hier fehlt ${what}` : `Statt „${t.text}“ wird ${what} erwartet`, t.kind === 'end' ? `Missing ${en}` : `Expected ${en} instead of “${t.text}”`); };
  const close = () => { if (peek().text !== ')') throw expected('eine schließende Klammer', 'a closing bracket'); i++; };

  const primary = (): Expr => {
    const t = peek();
    if (t.kind === 'num') { i++; return { t: 'const', v: Number(t.text) }; }
    if (t.kind === 'str') { i++; return { t: 'const', v: t.text.slice(1, -1).replace(/\\(.)/g, '$1') }; }
    if (t.text === '(') { i++; const e = expression(0); close(); return e; }
    if (t.text === '-') { i++; return { t: 'un', op: '-', a: expression(6), at: t.at }; }
    if (t.kind === 'name') {
      if (t.text === 'not') { i++; return { t: 'un', op: 'not', a: expression(3), at: t.at }; }
      if (POWER.has(t.text)) throw expected('ein Wert', 'a value');
      i++;
      if (t.text === 'true' || t.text === 'false') return { t: 'const', v: t.text === 'true' };
      if (t.text === 'null') return { t: 'const', v: null };
      if (peek().text !== '(') return { t: 'ref', key: t.text, at: t.at };
      if (!isFunction(t.text)) throw new ExpressionError(t.at, `Die Funktion „${t.text}“ gibt es nicht`, `Unknown function “${t.text}”`);
      i++;
      const args: Expr[] = [];
      if (peek().text !== ')') for (;;) { args.push(expression(0)); if (peek().text !== ',') break; i++; }
      close();
      const [least, most] = FUNCTIONS[t.text];
      if (args.length < least || args.length > most) throw new ExpressionError(t.at, `„${t.text}“ braucht ${least === most ? least : `${least} bis ${most}`} Angaben`, `“${t.text}” takes ${least === most ? least : `${least} to ${most}`} arguments`);
      return { t: 'call', fn: t.text, args, at: t.at };
    }
    throw expected('ein Wert', 'a value');
  };
  const expression = (min: number): Expr => {
    if (++depth > DEPTH) throw new ExpressionError(peek().at, 'Zu tief verschachtelt', 'Nested too deeply');
    let left = primary();
    for (;;) {
      const t = peek(), op = named(t.text), power = t.kind === 'op' || t.kind === 'name' ? POWER.get(op) : undefined;
      if (!power || power <= min) break;
      next();
      const right = expression(power);
      if (power === 4 && peek().kind === 'op' && POWER.get(named(peek().text)) === 4) throw new ExpressionError(peek().at, 'Vergleiche bitte mit „and“ verbinden', 'Please combine comparisons with “and”');
      left = { t: 'bin', op: op as Binary, a: left, b: right, at: t.at };
    }
    depth--;
    return left;
  };
  const out = expression(0);
  if (peek().kind !== 'end') throw expected('das Ende oder ein Rechenzeichen', 'the end or an operator');
  return out;
}

const cache = new Map<string, Expr | ExpressionError>();
/** Wie `parse`, merkt sich aber das Ergebnis. Derselbe Ausdruck läuft oft für Tausende Teile. */
export function compile(source: string): Expr {
  let hit = cache.get(source);
  if (!hit) {
    try { hit = parse(source); } catch (error) { if (!(error instanceof ExpressionError)) throw error; hit = error; }
    if (cache.size > 2000) cache.clear();
    cache.set(source, hit);
  }
  if (hit instanceof ExpressionError) throw hit;
  return hit;
}

/** Alle Attribute, die ein Ausdruck liest. */
export function references(e: Expr, into = new Set<string>()): Set<string> {
  if (e.t === 'ref') into.add(e.key);
  else if (e.t === 'un') references(e.a, into);
  else if (e.t === 'bin') { references(e.a, into); references(e.b, into); }
  else if (e.t === 'call') e.args.forEach(a => references(a, into));
  return into;
}

const num = (v: Value) => typeof v === 'number' ? v : null;
const finite = (v: number) => Number.isFinite(v) ? v : null;
const truthy = (v: Value) => v === true;
/** Kaufmännisch gerundet und ohne die üblichen Fehler von Gleitkommazahlen: round(1.005, 2) = 1.01 */
export const roundTo = (v: number, digits: number): number => {
  const [m, x = '0'] = String(Math.abs(v)).split('e');
  const scaled = Math.round(Number(`${m}e${Number(x) + digits}`)), [m2, x2 = '0'] = String(scaled).split('e');
  return Math.sign(v) * Number(`${m2}e${Number(x2) - digits}`) || 0;
};

export interface Scope { get(key: string): Value; /** Darstellung in `concat`, zum Beispiel Beschriftung statt Schlüssel */ text?(key: string | null, value: Value): string }

/** Fehlt ein Wert, ist auch das Rechenergebnis leer. Vergleiche mit einem leeren Wert sind falsch, außer „= null“ und „!= …“. */
export function evaluate(e: Expr, scope: Scope): Value {
  switch (e.t) {
    case 'const': return e.v;
    case 'ref': return scope.get(e.key) ?? null;
    case 'un': { const a = evaluate(e.a, scope); if (e.op === 'not') return !truthy(a); const n = num(a); return n === null ? null : -n; }
    case 'bin': {
      if (e.op === 'and') return truthy(evaluate(e.a, scope)) && truthy(evaluate(e.b, scope));
      if (e.op === 'or') return truthy(evaluate(e.a, scope)) || truthy(evaluate(e.b, scope));
      const a = evaluate(e.a, scope), b = evaluate(e.b, scope);
      if (e.op === '=') return same(a, b);
      if (e.op === '!=') return !same(a, b);
      if (e.op === '<' || e.op === '<=' || e.op === '>' || e.op === '>=') {
        if (a === null || b === null || typeof a !== typeof b || typeof a === 'object') return false;
        return e.op === '<' ? a < b : e.op === '<=' ? a <= b : e.op === '>' ? a > b : a >= b;
      }
      const x = num(a), y = num(b);
      if (x === null || y === null) return null;
      return finite(e.op === '+' ? x + y : e.op === '-' ? x - y : e.op === '*' ? x * y : x / y);
    }
    case 'call': {
      if (e.fn === 'if') return evaluate(truthy(evaluate(e.args[0]!, scope)) ? e.args[1]! : e.args[2]!, scope);
      if (e.fn === 'concat') return e.args.map(a => { const v = evaluate(a, scope); return scope.text ? scope.text(a.t === 'ref' ? a.key : null, v) : plain(v); }).join('');
      const list = e.args.map(a => num(evaluate(a, scope)));
      if (e.fn === 'round') return list[0] == null || list[1] === null ? null : roundTo(list[0], Math.min(10, Math.max(0, Math.trunc(list[1] ?? 0))));
      const known = list.filter(v => v !== null);
      return known.length ? Math[e.fn](...known) : null;
    }
  }
}
const same = (a: Value, b: Value): boolean => Array.isArray(a) && typeof b === 'string' ? a.includes(b) : Array.isArray(b) && typeof a === 'string' ? b.includes(a) : typeof a === 'object' || typeof b === 'object' ? JSON.stringify(a) === JSON.stringify(b) : a === b;
const plain = (v: Value): string => v === null ? '' : typeof v === 'object' ? (Array.isArray(v) ? v.join(', ') : `${v.min ?? ''}–${v.max ?? ''}`) : String(v);

export type ValueType = 'number' | 'text' | 'boolean' | 'any';
/** Prüft einen Ausdruck, bevor er veröffentlicht wird: unbekannte Attribute und unpassende Typen. Liefert den Typ des Ergebnisses. */
export function check(e: Expr, typeOf: (key: string) => ValueType | undefined): ValueType {
  const want = (x: Expr, type: ValueType, at: number, what: [string, string]) => { const got = check(x, typeOf); if (got !== type && got !== 'any') throw new ExpressionError(at, `Hier wird ${what[0]} gebraucht`, `A ${what[1]} is needed here`); };
  const NUM: [string, string] = ['eine Zahl', 'number'], BOOL: [string, string] = ['eine Bedingung', 'condition'];
  switch (e.t) {
    case 'const': return e.v === null ? 'any' : typeof e.v === 'number' ? 'number' : typeof e.v === 'boolean' ? 'boolean' : 'text';
    case 'ref': { const type = typeOf(e.key); if (!type) throw new ExpressionError(e.at, `Das Attribut „${e.key}“ gibt es hier nicht`, `Attribute “${e.key}” does not exist here`); return type; }
    case 'un': if (e.op === 'not') { want(e.a, 'boolean', e.at, BOOL); return 'boolean'; } want(e.a, 'number', e.at, NUM); return 'number';
    case 'bin': {
      if (e.op === 'and' || e.op === 'or') { want(e.a, 'boolean', e.at, BOOL); want(e.b, 'boolean', e.at, BOOL); return 'boolean'; }
      if (['+', '-', '*', '/'].includes(e.op)) { want(e.a, 'number', e.at, NUM); want(e.b, 'number', e.at, NUM); return 'number'; }
      const a = check(e.a, typeOf), b = check(e.b, typeOf);
      if (a !== b && a !== 'any' && b !== 'any') throw new ExpressionError(e.at, 'Diese beiden Werte lassen sich nicht vergleichen', 'These two values cannot be compared');
      return 'boolean';
    }
    case 'call': {
      if (e.fn === 'concat') { e.args.forEach(a => check(a, typeOf)); return 'text'; }
      if (e.fn === 'if') { want(e.args[0]!, 'boolean', e.at, BOOL); const a = check(e.args[1]!, typeOf), b = check(e.args[2]!, typeOf); if (a !== b && a !== 'any' && b !== 'any') throw new ExpressionError(e.at, 'Beide Ergebnisse von „if“ brauchen denselben Typ', 'Both results of “if” need the same type'); return a === 'any' ? b : a; }
      e.args.forEach(a => want(a, 'number', e.at, NUM)); return 'number';
    }
  }
}
