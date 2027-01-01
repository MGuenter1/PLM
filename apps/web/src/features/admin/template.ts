// Benennungsregel als Text mit Platzhaltern: „{klasse} {norm} {gewinde}×{laenge}“ statt concat($class, ' ', norm, …)
import { compile } from '@plm/core/config-draft';

const CLASS = '$class', CLASS_WORD = 'klasse';
/** null: Die Regel rechnet und lässt sich nur als Formel zeigen */
export function readTemplate(rule: string): string | null {
  let e;
  try { e = compile(rule); } catch { return null; }
  const parts = e.t === 'call' && e.fn === 'concat' ? e.args : [e], out: string[] = [];
  for (const p of parts) {
    if (p.t === 'ref') out.push(`{${p.key === CLASS ? CLASS_WORD : p.key}}`);
    else if (p.t === 'const' && typeof p.v === 'string' && !/[{}]/.test(p.v)) out.push(p.v);
    else return null;
  }
  return out.join('');
}
/** null: eine Klammer ist noch offen oder der Platzhalter leer */
export function writeTemplate(text: string): string | null {
  const parts = text.split(/(\{[^{}]*\})/).filter(Boolean).map(p => {
    const key = /^\{\s*(\$?[a-z][a-z0-9_]*)\s*\}$/.exec(p)?.[1];
    return key ? key === CLASS_WORD ? CLASS : key : /[{}]/.test(p) ? null : `'${p.replace(/[\\']/g, '\\$&')}'`;
  });
  return parts.some(p => p === null) ? null : parts.length ? `concat(${parts.join(', ')})` : '';
}
