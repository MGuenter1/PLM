// Auswahl aus einer Liste, mit Suche. Eine Umsetzung für einen Wert, mehrere Werte und Werte, die erst beim Suchen geladen werden.
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { IconButton } from './basics.tsx';
import { useField } from './field.tsx';
import { useFloat } from './float.tsx';
import { Icon } from './icons.tsx';
import { useTexts } from './texts.ts';
import { useVirtual } from './virtual.ts';

export interface Option<V extends string | number = string> { value: V; label: string; /** steht grau dahinter und wird mit durchsucht */ hint?: string; color?: string; group?: string; disabled?: boolean }
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replaceAll('ß', 'ss');
/** Alle Wörter müssen vorkommen. Treffer am Anfang stehen vorn. */
export function matchOptions<V extends string | number>(options: readonly Option<V>[], text: string): readonly Option<V>[] {
  const words = plain(text).split(/\s+/).filter(Boolean);
  if (!words.length) return options;
  const hits = options.filter(o => { const all = plain(`${o.label} ${o.hint ?? ''}`); return words.every(w => all.includes(w)); }), start = (o: Option<V>) => plain(o.label).startsWith(words[0]!) ? 0 : 1;
  return hits.some(o => o.group) ? hits : [...hits].sort((a, b) => start(a) - start(b));
}

const ROW = 34, SEARCH_FROM = 9;
interface ListProps<V extends string | number> {
  options: readonly Option<V>[]; isChosen: (value: V) => boolean; onPick: (option: Option<V>) => void; multi: boolean; label: string;
  /** lädt Treffer, statt in `options` zu suchen */ load?: ((text: string, signal: AbortSignal) => Promise<Option<V>[]>) | undefined; placeholder?: string | undefined; footer?: ReactNode; /** Zeichen, mit dem die geschlossene Auswahl geöffnet wurde */ begin?: string; close: () => void;
}
/** Suchfeld und Liste. Der Fokus bleibt im Suchfeld, die Pfeiltasten bewegen die Markierung. */
export function OptionList<V extends string | number>({ options, isChosen, onPick, multi, label, load, placeholder, footer, begin = '', close }: ListProps<V>) {
  const t = useTexts(), id = useId(), box = useRef<HTMLDivElement>(null), [text, setText] = useState(load || options.length >= SEARCH_FROM ? begin : ''), [found, setFound] = useState<{ options: Option<V>[]; state: 'busy' | 'ok' | 'failed' }>({ options: [], state: 'busy' });
  useEffect(() => {
    if (!load) return;
    const stop = new AbortController(), wait = setTimeout(() => { load(text, stop.signal).then(o => { if (!stop.signal.aborted) setFound({ options: o, state: 'ok' }); }, () => { if (!stop.signal.aborted) setFound({ options: [], state: 'failed' }); }); }, text ? 120 : 0);
    return () => { stop.abort(); clearTimeout(wait); };
  }, [load, text]);
  const hits = useMemo(() => load ? found.options : matchOptions(options, text), [load, found.options, options, text]);
  // Überschriften der Gruppen sind eigene Zeilen gleicher Höhe
  const rows = useMemo(() => { const out: ({ head: string } | { option: Option<V>; nr: number })[] = []; let group: string | undefined; hits.forEach((option, nr) => { if (option.group !== undefined && option.group !== group) out.push({ head: group = option.group }); out.push({ option, nr }); }); return out; }, [hits]);
  const [active, setActive] = useState<V | undefined>(() => ((begin ? options.find(o => plain(o.label).startsWith(plain(begin))) : undefined) ?? options.find(o => isChosen(o.value)))?.value), at = Math.max(0, hits.findIndex(o => o.value === active)), rowOf = (nr: number) => rows.findIndex(r => 'nr' in r && r.nr === nr);
  const view = useVirtual(box, rows.length, ROW), withSearch = !!load || options.length >= SEARCH_FROM, { reveal } = view, activeRow = hits.length ? rowOf(at) : -1;
  useEffect(() => { if (activeRow >= 0) reveal(activeRow); }, [activeRow, reveal]);
  const typed = useRef({ text: plain(begin), at: begin ? Date.now() : 0 }), move = (to: number) => setActive(hits[Math.max(0, Math.min(hits.length - 1, to))]?.value);
  const keys = (e: KeyboardEvent) => {
    const step = { ArrowDown: at + 1, ArrowUp: at - 1, PageDown: at + 8, PageUp: at - 8, ...(!withSearch && { Home: 0, End: hits.length - 1 }) }[e.key];
    if (step !== undefined) { e.preventDefault(); move(step); }
    else if (e.key === 'Enter' || (e.key === ' ' && !withSearch)) { e.preventDefault(); const o = hits[at]; if (o && !o.disabled) { setActive(o.value); onPick(o); } }
    else if (e.key === 'Tab') close();
    else if (!withSearch && e.key.length === 1 && !e.ctrlKey && !e.metaKey) { const now = Date.now(), mem = typed.current; mem.text = now - mem.at > 700 ? plain(e.key) : mem.text + plain(e.key); mem.at = now; const hit = hits.findIndex(o => plain(o.label).startsWith(mem.text)); if (hit >= 0) move(hit); }
  };
  const list = { id, role: 'listbox', 'aria-label': label, 'aria-multiselectable': multi || undefined }, pointer = activeRow >= 0 ? `${id}-${at}` : undefined;
  return <div className="optionlist" onKeyDown={keys}>
    {withSearch && <label className="optionsearch"><Icon name="find" /><input data-first type="text" autoComplete="off" spellCheck={false} role="combobox" aria-expanded aria-autocomplete="list" aria-controls={id} aria-activedescendant={pointer} aria-label={t('searchIn', { name: label })} placeholder={placeholder ?? t('search')} value={text} onChange={e => { setText(e.target.value); setActive(undefined); }} /></label>}
    <div className="options" ref={box} {...list} {...(!withSearch && { tabIndex: 0, 'data-first': true, 'aria-activedescendant': pointer })}>
      <div role="presentation" style={{ height: view.height }}>{rows.slice(view.from, view.to).map((r, i) => {
        const style = { top: view.top(view.from + i), height: ROW };
        if ('head' in r) return <div key={`gruppe ${r.head}`} role="presentation" className="optionhead" style={style}>{r.head}</div>;
        const o = r.option, chosen = isChosen(o.value);
        return <div key={o.value} id={`${id}-${r.nr}`} role="option" aria-selected={chosen} aria-disabled={o.disabled || undefined} aria-setsize={hits.length} aria-posinset={r.nr + 1} className={`option ${r.nr === at ? 'active' : ''}`} style={style} onPointerMove={() => { if (o.value !== active) setActive(o.value); }} onClick={() => { if (!o.disabled) { setActive(o.value); onPick(o); } }}>
          <span className={multi ? 'tick box' : 'tick'}>{chosen && <Icon name="check" />}</span>{o.color && <i className="swatch" style={{ background: o.color }} />}<span className="cut grow">{o.label}</span>{o.hint && <span className="dim cut">{o.hint}</span>}</div>;
      })}</div>
    </div>
    {!hits.length && <p className="optionnote" role="status">{load && found.state !== 'ok' ? t(found.state === 'failed' ? 'loadFailed' : 'loading') : t('noHits')}</p>}
    {footer}
  </div>;
}

interface Common<V extends string | number> { options?: readonly Option<V>[]; load?: ListProps<V>['load']; /** Name, wenn die Auswahl nicht in einem `Field` steht */ label?: string; placeholder?: string; disabled?: boolean | undefined; small?: boolean }
const NOTHING: never[] = [];
/** Öffnet die Auswahl mit Pfeiltaste oder durch Lostippen. Das erste Zeichen geht dabei nicht verloren. */
function useOpening(float: { open: boolean; show: () => void }) {
  const [begin, setBegin] = useState('');
  return { begin, opens: (e: KeyboardEvent) => {
    const arrow = e.key === 'ArrowDown' || e.key === 'ArrowUp', letter = e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey;
    if (float.open || !arrow && !letter) return false;
    e.preventDefault(); setBegin(letter ? e.key : ''); float.show(); return true;
  }, reset: () => setBegin('') };
}

export function Select<V extends string | number = string>({ options = NOTHING, load, label, placeholder, disabled, small, value, onChange, shown, clearable }: Common<V> & { value: V | null; onChange: (value: V | null, option?: Option<V>) => void; /** Beschriftung des Werts, wenn die Werte erst geladen werden */ shown?: string | undefined; clearable?: boolean }) {
  const t = useTexts(), { info, name, aria } = useField(label), float = useFloat('listbox'), start = useOpening(float), id = useId(), chosen = options.find(o => o.value === value), text = value === null ? undefined : chosen?.label.trim() ?? shown ?? String(value), off = disabled || info.readOnly, canClear = (clearable ?? !info.required) && value !== null && !off && !label;
  return <span className="select">
    <button type="button" className={`field pick ${small ? 'small' : ''} ${canClear ? 'clearable' : ''} ${info.readOnly ? 'locked' : ''}`} disabled={off} {...aria} {...float.trigger} aria-label={label && `${label}: ${text ?? placeholder ?? t('choose')}`} aria-labelledby={label ? undefined : `${info.labelId ?? ''} ${id}`} onPointerDown={start.reset} onKeyDown={e => { if (start.opens(e)) return; if (e.key === 'Enter' || e.key === ' ') start.reset(); else if (canClear && (e.key === 'Delete' || e.key === 'Backspace')) onChange(null); }}>
      {chosen?.color && <i className="swatch" style={{ background: chosen.color }} />}<span id={id} className={`cut grow ${text === undefined ? 'placeholder' : ''}`}>{text ?? (info.missing ? t('missing') : placeholder ?? t('choose'))}</span><Icon name="down" /></button>
    {canClear && <button type="button" className="clear" aria-label={t('clear', { name })} onClick={() => onChange(null)}><Icon name="close" /></button>}
    <div {...float.panel} className="float list">{float.open && <OptionList options={options} load={load} label={name} multi={false} isChosen={v => v === value} begin={start.begin} close={float.close} onPick={o => { float.close(); if (o.value !== value) onChange(o.value, o); }} />}</div>
  </span>;
}

export function MultiSelect<V extends string | number = string>({ options = NOTHING, load, label, placeholder, disabled, small, value, onChange }: Common<V> & { value: readonly V[]; onChange: (value: V[]) => void }) {
  const t = useTexts(), { info, name, aria } = useField(label), float = useFloat('listbox'), start = useOpening(float), id = useId(), off = disabled || info.readOnly, names = value.map(v => options.find(o => o.value === v)?.label ?? String(v)), text = names.join(', ');
  const order = (list: V[]) => { const at = new Map(options.map((o, i) => [o.value, i])); return list.sort((a, b) => (at.get(a) ?? 1e9) - (at.get(b) ?? 1e9)); };
  return <span className="select">
    <button type="button" className={`field pick ${small ? 'small' : ''} ${info.readOnly ? 'locked' : ''}`} disabled={off} {...aria} {...float.trigger} aria-label={label && `${label}: ${text || (placeholder ?? t('choose'))}`} aria-labelledby={label ? undefined : `${info.labelId ?? ''} ${id}${names.length > 1 ? ` ${id}n` : ''}`} onPointerDown={start.reset} onKeyDown={e => { if (!start.opens(e) && (e.key === 'Enter' || e.key === ' ')) start.reset(); }}>
      <span id={id} className={`cut grow ${text ? '' : 'placeholder'}`}>{text || (info.missing ? t('missing') : placeholder ?? t('choose'))}</span>{' '}{names.length > 1 && <span id={`${id}n`} className="count">{names.length}</span>}<Icon name="down" /></button>
    <div {...float.panel} className="float list">{float.open && <OptionList options={options} load={load} label={name} multi isChosen={v => value.includes(v)} begin={start.begin} close={float.close} onPick={o => onChange(value.includes(o.value) ? value.filter(v => v !== o.value) : order([...value, o.value]))}
      footer={value.length > 0 && <div className="optionfoot"><span className="dim">{t('chosen', { n: value.length })}</span><IconButton small icon="close" name={t('clear', { name })} onClick={() => onChange([])} /></div>} />}</div>
  </span>;
}
