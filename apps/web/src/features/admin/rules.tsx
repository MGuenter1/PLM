// Eingaben für Bedingung, Formel und Benennung
import { useEffect, useRef, useState } from 'react';
import type { AttributeDef } from '@plm/contracts';
import { Button, Field, IconButton, LongText, MultiSelect, NumberInput, Segments, Select, TextInput, type Option } from '@plm/ui';
import { useSession } from '../../session.tsx';
import { readCondition, writeCondition, type Condition, type Test } from './condition.ts';
import { isListed, isNumeric } from './model.ts';
import { useDraft, useWords } from './words.ts';

export const useAttributeOptions = (keys: readonly string[]): Option[] => { const { label } = useSession(), { look } = useDraft(); return keys.flatMap(k => { const d = look.defs.get(k); return d?.state === 'active' ? [{ value: k, label: label(d.label), hint: k }] : []; }); };
const opsOf = (def: AttributeDef | undefined): Test['op'][] => !def ? [] : isListed(def.dataType) ? ['in', 'not', 'filled', 'empty'] : def.dataType === 'number' || def.dataType === 'integer' ? ['>=', '<=', '>', '<', 'in', 'filled', 'empty'] : def.dataType === 'boolean' ? ['in', 'filled', 'empty'] : def.dataType === 'text' ? ['in', 'not', 'filled', 'empty'] : ['filled', 'empty'];
const START: Condition = { join: 'and', tests: [{ key: '', op: 'in', values: [] }] };

/** Zeilen wie „Oberfläche ist Verzinkt“. Kompliziertes bleibt als Formel stehen und lässt sich dort ändern. */
export function ConditionEditor({ value, keys, onChange, readOnly }: { value: string | undefined; /** Attribute, von denen die Bedingung abhängen kann */ keys: readonly string[]; onChange: (value: string | undefined) => void; readOnly: boolean }) {
  const { label } = useSession(), w = useWords(), { look } = useDraft(), written = useRef(value), options = useAttributeOptions(keys), read = (text: string | undefined) => text === undefined ? null : readCondition(text);
  const [on, setOn] = useState(value !== undefined), [rows, setRows] = useState<Condition | null>(() => read(value)), [formula, setFormula] = useState(value !== undefined && !read(value));
  useEffect(() => { if (value !== written.current) { written.current = value; setOn(value !== undefined); setRows(read(value)); setFormula(value !== undefined && !read(value)); } }, [value]);
  const send = (text: string | undefined) => { written.current = text; onChange(text); }, change = (next: Condition) => { setRows(next); send(writeCondition(next) || undefined); }, condition = rows ?? START;
  const setTest = (i: number, patch: Partial<Test>) => change({ ...condition, tests: condition.tests.map((t, n) => n === i ? { ...t, ...patch } : t) });
  const pick = (i: number, key: string | null) => { const ops = opsOf(look.defs.get(key ?? '')); setTest(i, { key: key ?? '', op: ops[0] ?? 'in', values: [] }); };
  const input = (t: Test, i: number) => {
    const def = look.defs.get(t.key), name = w('condition.value', { n: i + 1 });
    if (!def || t.op === 'filled' || t.op === 'empty') return null;
    if (isListed(def.dataType)) return <MultiSelect label={name} disabled={readOnly} options={(look.lists.get(def.listKey ?? '') ? [...look.lists.get(def.listKey!)!.values()] : []).filter(x => x.active || t.values.includes(x.key)).map(x => ({ value: x.key, label: label(x.label) }))} value={t.values.map(String)} onChange={values => setTest(i, { values })} />;
    if (def.dataType === 'boolean') return <Segments label={name} disabled={readOnly} value={t.values.length ? t.values[0] ? 'yes' : 'no' : undefined} options={[{ value: 'yes', label: w('yes') }, { value: 'no', label: w('no') }]} onChange={v => setTest(i, { values: [v === 'yes'] })} />;
    if (isNumeric(def.dataType)) return <NumberInput label={name} disabled={readOnly} unit={def.unit} value={typeof t.values[0] === 'number' ? t.values[0] : null} onChange={v => setTest(i, { values: v === null ? [] : [v] })} />;
    return <TextInput label={name} disabled={readOnly} value={String(t.values[0] ?? '')} onChange={v => setTest(i, { values: v ? [v] : [] })} />;
  };
  return <section className="stack" aria-label={w('condition.title')}>
    <div className="row"><span className="fieldlabel grow">{w('condition.title')}</span><Segments label={w('condition.title')} disabled={readOnly} value={on ? 'if' : 'always'} options={[{ value: 'always', label: w('condition.always') }, { value: 'if', label: w('condition.if') }]} onChange={v => { setOn(v === 'if'); if (v === 'always') { setRows(null); setFormula(false); send(undefined); } else setRows(START); }} /></div>
    {on && !formula && <div className="conditions">{condition.tests.map((t, i) => { const def = look.defs.get(t.key); return <div key={i} className="condition">
      {i > 0 && <Segments label={w('condition.join')} disabled={readOnly} value={condition.join} options={[{ value: 'and', label: w('condition.and') }, { value: 'or', label: w('condition.or') }]} onChange={join => change({ ...condition, join })} />}
      <div className="row"><Select label={w('condition.attribute', { n: i + 1 })} placeholder={w('condition.choose')} disabled={readOnly} options={options} value={t.key || null} onChange={k => pick(i, k)} />{condition.tests.length > 1 && !readOnly && <IconButton small icon="close" name={w('condition.drop', { n: i + 1 })} onClick={() => change({ ...condition, tests: condition.tests.filter((_, n) => n !== i) })} />}</div>
      {def && <div className="row"><Select label={w('condition.op', { n: i + 1 })} disabled={readOnly} options={opsOf(def).map(op => ({ value: op, label: w(op === 'in' && isNumeric(def.dataType) ? 'op.equal' : `op.${op}`) }))} value={t.op} onChange={op => setTest(i, { op: op as Test['op'], ...((op === 'filled' || op === 'empty') && { values: [] }) })} />{input(t, i)}</div>}
    </div>; })}
      {!readOnly && <div className="row"><Button small icon="plus" onClick={() => setRows({ ...condition, tests: [...condition.tests, { key: '', op: 'in', values: [] }] })}>{w('condition.add')}</Button><Button small kind="plain" onClick={() => setFormula(true)}>{w('condition.formula')}</Button></div>}</div>}
    {on && formula && <><Field label={w('condition.asFormula')} hint={w('condition.formulaHint')} readOnly={readOnly}><LongText value={value ?? ''} maxLength={2000} onChange={v => { send(v.trim() ? v : undefined); setRows(read(v)); }} /></Field>{!readOnly && readCondition(value ?? '') && <div><Button small kind="plain" onClick={() => { setRows(read(value)); setFormula(false); }}>{w('condition.asRows')}</Button></div>}</>}
  </section>;
}

/** Formel mit einer Liste der Attribute, die sie lesen kann */
export function FormulaInput({ label, hint, value, keys, onChange, readOnly, error }: { label: string; hint: string; value: string; keys: readonly string[]; onChange: (value: string) => void; readOnly: boolean; error?: string | undefined }) {
  const options = useAttributeOptions(keys);
  return <div className="stack"><Field label={label} hint={hint} readOnly={readOnly} error={error}><LongText value={value} maxLength={2000} onChange={v => onChange(v.replace(/\n/g, ' '))} /></Field>{!readOnly && <Insert options={options} onPick={k => onChange(`${value}${value && !/[\s(]$/.test(value) ? ' ' : ''}${k}`)} />}</div>;
}
export function Insert({ options, onPick }: { options: Option[]; onPick: (key: string) => void }) { const w = useWords(); return <Select small label={w('insert')} placeholder={w('insert')} options={options} value={null} onChange={k => { if (k) onPick(k); }} />; }
