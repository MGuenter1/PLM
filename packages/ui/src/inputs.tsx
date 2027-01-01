// Eingaben für alle Arten von Werten. Jede steht in einem `Field` oder bekommt mit `label` einen eigenen Namen.
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type Ref } from 'react';
import { useField } from './field.tsx';
import { Icon } from './icons.tsx';
import { readNumber, writeNumber } from './number.ts';
import { useLocale, useTexts } from './texts.ts';

interface Base { label?: string | undefined; placeholder?: string | undefined; disabled?: boolean | undefined; small?: boolean | undefined }
const missingText = (missing: boolean | undefined, own: string | undefined, t: ReturnType<typeof useTexts>) => missing ? t('missing') : own;

export function TextInput({ label, placeholder, disabled, small, value, onChange, type = 'text', maxLength, ref, onKeyDown, autoComplete = 'off' }: Base & { value: string; onChange: (value: string) => void; type?: 'text' | 'search' | 'email' | 'password'; /** damit ein Kennwortspeicher das Feld erkennt */ autoComplete?: 'off' | 'username' | 'current-password' | 'new-password'; maxLength?: number | undefined; ref?: Ref<HTMLInputElement>; onKeyDown?: (e: KeyboardEvent<HTMLInputElement>) => void }) {
  const t = useTexts(), { info, aria } = useField(label);
  return <input ref={ref} type={type} className={`field ${small ? 'small' : ''}`} autoComplete={autoComplete} {...aria} readOnly={info.readOnly} disabled={disabled} maxLength={maxLength} placeholder={missingText(info.missing, placeholder, t)} value={value} onChange={e => onChange(e.target.value)} onKeyDown={onKeyDown} />;
}
/** Wächst mit dem Text */
export function LongText({ label, placeholder, disabled, value, onChange, maxLength }: Base & { value: string; onChange: (value: string) => void; maxLength?: number | undefined }) {
  const t = useTexts(), { info, aria } = useField(label);
  return <textarea className="field" rows={3} {...aria} readOnly={info.readOnly} disabled={disabled} maxLength={maxLength} placeholder={missingText(info.missing, placeholder, t)} value={value} onChange={e => onChange(e.target.value)} />;
}

/** Zahl mit Einheit. Unlesbares bleibt stehen und wird gemeldet, der bisherige Wert ändert sich nicht. */
export function NumberInput({ label, placeholder, disabled, small, value, onChange, unit, integer = false, onInvalid }: Base & { value: number | null; onChange: (value: number | null) => void; unit?: string | undefined; integer?: boolean | undefined; onInvalid?: (invalid: boolean) => void }) {
  const t = useTexts(), locale = useLocale(), { info, aria } = useField(label), [text, setText] = useState(() => writeNumber(value, locale)), [bad, setBad] = useState(false), last = useRef({ value, locale });
  // Von außen geänderte Werte übernehmen, beim Tippen aber den Text so lassen, wie er ist
  useEffect(() => { if (last.current.value !== value || last.current.locale !== locale) { last.current = { value, locale }; setText(writeNumber(value, locale)); setBad(false); info.setOwnError?.(''); } }, [value, locale]);
  const read = (next: string) => {
    setText(next);
    const n = readNumber(next, unit), wrong = n === undefined || (integer && n !== null && !Number.isInteger(n));
    if (wrong !== bad) { setBad(wrong); onInvalid?.(wrong); }
    if (!wrong) { info.setOwnError?.(''); if (n !== value) { last.current.value = n; onChange(n); } }
  };
  const leave = () => { if (bad) info.setOwnError?.(t(readNumber(text, unit) === undefined ? 'notNumber' : 'notInteger')); else setText(writeNumber(value, locale)); };
  return <span className={`unitfield ${unit ? 'with' : ''}`}><input type="text" inputMode={integer ? 'numeric' : 'decimal'} className={`field num ${small ? 'small' : ''}`} autoComplete="off" {...aria} aria-invalid={bad || aria['aria-invalid']} readOnly={info.readOnly} disabled={disabled} placeholder={missingText(info.missing, placeholder, t)} value={text} onChange={e => read(e.target.value)} onBlur={leave} />{unit && <span className="unit">{unit}</span>}</span>;
}

export type RangeValue = { min?: number; max?: number };
export function RangeInput({ label, disabled, small, value, onChange, unit }: Base & { value: RangeValue | null; onChange: (value: RangeValue | null) => void; unit?: string | undefined }) {
  const t = useTexts(), { info, name } = useField(label), wrong = value?.min !== undefined && value.max !== undefined && value.min > value.max;
  useEffect(() => { info.setOwnError?.(wrong ? t('rangeOrder') : ''); }, [wrong, value?.min, value?.max]);
  const set = (side: 'min' | 'max', n: number | null) => { const next = { ...value }; if (n === null) delete next[side]; else next[side] = n; onChange(next.min === undefined && next.max === undefined ? null : next); };
  return <span className="rangefield" role="group" aria-label={label} aria-labelledby={label ? undefined : info.labelId}><NumberInput label={`${name} ${t('from')}`} placeholder={t('from')} disabled={disabled} small={small} value={value?.min ?? null} onChange={n => set('min', n)} /><span aria-hidden="true">–</span><NumberInput label={`${name} ${t('to')}`} placeholder={t('to')} disabled={disabled} small={small} value={value?.max ?? null} unit={unit} onChange={n => set('max', n)} /></span>;
}

export function DateInput({ label, disabled, small, value, onChange, min, max }: Base & { /** JJJJ-MM-TT */ value: string | null; onChange: (value: string | null) => void; min?: string | undefined; max?: string | undefined }) {
  const { info, aria } = useField(label);
  return <input type="date" className={`field ${small ? 'small' : ''} ${value ? '' : 'unset'}`} {...aria} readOnly={info.readOnly} disabled={disabled} min={min} max={max ?? '9999-12-31'} value={value ?? ''} onChange={e => onChange(e.target.value || null)} />;
}

export function LinkInput({ label, placeholder = 'https://', disabled, small, value, onChange }: Base & { value: string; onChange: (value: string) => void }) {
  const t = useTexts(), { info, aria } = useField(label), good = /^https?:\/\/\S+$/i.test(value);
  return <span className="linkfield"><input type="url" className={`field ${small ? 'small' : ''}`} {...aria} readOnly={info.readOnly} disabled={disabled} placeholder={missingText(info.missing, placeholder, t)} value={value} onChange={e => { onChange(e.target.value); info.setOwnError?.(''); }} onBlur={() => info.setOwnError?.(value && !good ? t('notUrl') : '')} />{good && <a className="iconbutton" href={value} target="_blank" rel="noreferrer" aria-label={t('openLink')}><Icon name="link" /></a>}</span>;
}

/** Ja, Nein oder noch nicht angegeben. Ein zweiter Klick auf den gewählten Wert leert ihn. */
export function YesNo({ label, disabled, value, onChange }: Base & { value: boolean | null; onChange: (value: boolean | null) => void }) {
  const t = useTexts(), { info, aria } = useField(label), off = disabled || info.readOnly;
  const { id: _, ...rest } = aria;
  return <span className="segments" role="group" {...rest} aria-invalid={undefined}>{[true, false].map(v => <button key={String(v)} type="button" aria-pressed={value === v} disabled={off} onClick={() => onChange(value === v && !info.required ? null : v)}>{t(v ? 'yes' : 'no')}</button>)}</span>;
}
export function Checkbox({ checked, mixed = false, disabled, onChange, children }: { checked: boolean; mixed?: boolean; disabled?: boolean | undefined; onChange: (checked: boolean) => void; children: ReactNode }) {
  return <label className="check"><input type="checkbox" checked={checked} disabled={disabled} ref={el => { if (el) el.indeterminate = mixed; }} onChange={e => onChange(e.target.checked)} />{children}</label>;
}
/** Einstellung, die sofort wirkt */
export function Switch({ checked, disabled, onChange, children }: { checked: boolean; disabled?: boolean | undefined; onChange: (checked: boolean) => void; children: ReactNode }) {
  return <label className="switch"><span className="grow">{children}</span><input type="checkbox" role="switch" checked={checked} disabled={disabled} onChange={e => onChange(e.target.checked)} /></label>;
}
/** Wert, den das System selbst berechnet */
export function Computed({ value, unit }: { value: string | null; unit?: string | undefined }) {
  const t = useTexts(), { info, aria } = useField();
  return <output className="computed" id={aria.id} aria-labelledby={info.labelId}>{value === null ? <span className="dim">–</span> : <strong className="num">{value}</strong>}{unit && value !== null && <span className="dim">{unit}</span>}<span className="dim">{t('computed')}</span></output>;
}

/** Verteilung der Werte mit zwei Griffen. Beide Griffe sind echte Schieberegler und gehen per Tastatur. */
export function HistogramRange({ label, min, max, bars, value, unit, onChange }: { label: string; min: number; max: number; bars: readonly number[]; value: RangeValue | null; unit?: string | undefined; onChange: (value: RangeValue | null) => void }) {
  const t = useTexts(), locale = useLocale(), [drag, setDrag] = useState<RangeValue | null>(null), now = drag ?? value, low = Math.max(min, now?.min ?? min), high = Math.min(max, now?.max ?? max), top = Math.max(1, ...bars), step = niceStep((max - min) / 100), share = (v: number) => max === min ? 0 : (v - min) / (max - min) * 100;
  const change = (side: 'min' | 'max', v: number) => { const next = { min: low, max: high, [side]: side === 'min' ? Math.min(v, high) : Math.max(v, low) }; setDrag({ ...(next.min > min && { min: next.min }), ...(next.max < max && { max: next.max }) }); };
  // Erst beim Loslassen filtern, sonst läuft bei jedem Pixel eine Abfrage
  const done = () => { if (!drag) return; setDrag(null); onChange(drag.min === undefined && drag.max === undefined ? null : drag); };
  const exact = (side: 'min' | 'max', v: number | null) => { const { [side]: _, ...rest } = value ?? {}, next: RangeValue = v === null ? rest : { ...rest, [side]: v }; onChange(next.min === undefined && next.max === undefined ? null : next.min !== undefined && next.max !== undefined && next.min > next.max ? { min: v!, max: v! } : next); };
  const text = (v: number) => `${writeNumber(v, locale, 4)}${unit ? ` ${unit}` : ''}`;
  return <div className="histogram"><div className="exact"><Exact label={`${label} ${t('from')}`} value={now?.min ?? null} other={writeNumber(min, locale, 4)} unit={undefined} onChange={v => exact('min', v)} /><span className="dim">{t('to')}</span><Exact label={`${label} ${t('to')}`} value={now?.max ?? null} other={writeNumber(max, locale, 4)} unit={unit} onChange={v => exact('max', v)} /></div>
    <div className="bars" aria-hidden="true">{bars.map((n, i) => { const at = min + (i + .5) * (max - min) / bars.length; return <i key={i} className={at >= low && at <= high ? 'on' : ''} style={{ height: `${n ? Math.max(6, n / top * 100) : 0}%` }} />; })}</div>
    <div className="handles"><i style={{ left: `${share(low)}%`, right: `${100 - share(high)}%` }} />{(['min', 'max'] as const).map(side => { const v = side === 'min' ? low : high; return <input key={side} type="range" min={min} max={max} step={step} value={v} aria-label={`${label} ${t(side === 'min' ? 'from' : 'to')}`} aria-valuetext={text(v)} onChange={e => change(side, Number(e.target.value))} onPointerUp={done} onKeyUp={done} onBlur={done} />; })}</div>
  </div>;
}
/** Genauer Wert: gilt mit Eingabe oder beim Verlassen, nicht bei jeder Ziffer */
function Exact({ label, value, other, unit, onChange }: { label: string; value: number | null; /** Grenze, solange nichts gewählt ist */ other: string; unit: string | undefined; onChange: (value: number | null) => void }) {
  const [now, setNow] = useState(value), [bad, setBad] = useState(false), done = () => { if (!bad && now !== value) onChange(now); };
  useEffect(() => setNow(value), [value]);
  return <span onBlur={done} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); done(); } }}><NumberInput small label={label} placeholder={other} unit={unit} value={now} onChange={setNow} onInvalid={setBad} /></span>;
}
/** Rundet eine Schrittweite auf 1, 2 oder 5 mal Zehnerpotenz */
export function niceStep(raw: number): number { if (!(raw > 0)) return 1; const p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return Number(((f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p).toPrecision(1)); }
