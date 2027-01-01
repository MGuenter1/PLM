// Filterspalte der Bauteilliste: Werte an- und abwählen, ausschließen, Bereiche, Text, Zeiträume
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { AttributeDef, Output, PartsQuery } from '@plm/contracts';
import { displayValue } from '@plm/core/naming';
import { Button, Checkbox, DateInput, HistogramRange, IconButton, Select, TextInput } from '@plm/ui';
import { showCount, showDay } from '../../format.ts';
import { useCall, useSession } from '../../session.tsx';
import { useReferences } from './references.ts';

export type Filter = PartsQuery['filters'][number];
export type Facet = Output<'partsQuery'>['facets'][string];
type One = string | number | boolean;

export const filterText = (filters: Filter[]): string => filters.length ? JSON.stringify(filters) : '';
export function readFilters(text = ''): Filter[] {
  try { const out = JSON.parse(text || '[]') as unknown; return Array.isArray(out) ? out.filter((f): f is Filter => typeof f === 'object' && f !== null && typeof (f as Filter).key === 'string' && typeof (f as Filter).op === 'string') : []; } catch { return []; }
}
/** Datumsfilter rechnen in Tagen seit 1970 */
const toDay = (day: number | undefined): string | null => day === undefined ? null : new Date(day * 86_400_000).toISOString().slice(0, 10), fromDay = (day: string): number => Math.floor(Date.parse(day) / 86_400_000);
/** Systemfelder, die sich zusätzlich filtern oder als Spalte zeigen lassen */
export const SYSTEM_FILTERS = ['$usage', '$revision', '$updated_at', '$created_by'] as const, SYSTEM_COLUMNS = ['$class', '$area', '$usage', '$updated_at'] as const;
/** Ja-Nein-Fragen, die in der Praxis oft vorkommen */
const quickOf = (me: number): { key: string; text: 'quick.missing'; filter: Filter }[] => ([['missing', { key: '$missing', op: 'range', min: 1 }], ['noModel', { key: '$has_geometry', op: 'in', values: [false] }], ['unused', { key: '$used', op: 'in', values: [false] }], ['mine', { key: '$created_by', op: 'in', values: [me] }]] as const).map(([k, filter]) => ({ key: k, text: `quick.${k}` as 'quick.missing', filter: filter as unknown as Filter }));

export const isDate = (key: string, def: AttributeDef | undefined) => key === '$updated_at' || def?.dataType === 'date';
const isText = (def: AttributeDef | undefined) => def?.dataType === 'text' || def?.dataType === 'longtext' || def?.dataType === 'link';

/** Beschriftung eines Filters und seiner Werte, auch für Systemfelder */
export function useFilterTexts() {
  const { config, label, look, locale, t } = useSession(), people = useCall('config', 'people', { body: {} }).data;
  return useMemo(() => {
    const areas = new Map(config.areas.map(a => [a.id, label(a.name)])), states = new Map<string, string>(config.states.map(s => [s.key, label(s.label)]));
    const system: Record<string, string> = { $class: t('parts.class'), $state: t('parts.state'), $area: t('parts.area'), $missing: t('start.missing'), $usage: t('field.usage'), $revision: t('parts.revisionLong'), $updated_at: t('sheet.changed'), $created_by: t('parts.createdBy') };
    const title = (key: string) => system[key] ?? (label(look.defs.get(key)?.label) || key);
    const value = (key: string, v: One): string => {
      if (key === '$class') return label(look.classes.get(String(v))?.label) || String(v);
      if (key === '$state') return states.get(String(v)) ?? String(v);
      if (key === '$area') return areas.get(Number(v)) ?? '';
      if (key === '$usage') return t(`usage.${v as 'active'}`);
      if (key === '$created_by' || look.defs.get(key)?.refTarget === 'user') return people?.find(p => p.id === v)?.name ?? `#${String(v)}`;
      return typeof v === 'boolean' ? t(v ? 'yes' : 'no') : displayValue(config, look.defs.get(key), v, locale);
    };
    const number = (key: string, v: number) => isDate(key, look.defs.get(key)) ? showDay(toDay(v)!, locale) : displayValue(config, look.defs.get(key), v, locale);
    const text = (f: Filter): string => {
      const quick = quickOf(config.me.id).find(q => JSON.stringify(q.filter) === JSON.stringify(f)), name = title(f.key), def = look.defs.get(f.key), unit = def?.unit && def.unit !== '1' ? ` ${def.unit}` : '';
      if (quick) return t(quick.text);
      switch (f.op) {
        case 'in': return (f.values ?? []).map(v => value(f.key, v)).join(', ');
        case 'not_in': return t('parts.not', { value: (f.values ?? []).map(v => value(f.key, v)).join(', ') });
        case 'contains': return t('parts.contains', { name, text: f.text ?? '' });
        case 'empty': return `${name}: ${t('parts.empty')}`;
        case 'not_empty': return `${name}: ${t('parts.filled')}`;
        case 'range': return `${name}${f.min !== undefined ? ` ${t('parts.from')} ${number(f.key, f.min)}` : ''}${f.max !== undefined ? ` ${t('parts.to')} ${number(f.key, f.max)}` : ''}${unit}`;
      }
    };
    return { title, value, text, state: (key: string) => states.get(key) ?? key };
  }, [config, label, look, locale, people, t]);
}

interface BoxProps { name: string; facet: Facet; filters: Filter[]; onChange: (next: Filter[]) => void; onRemove?: (() => void) | undefined }
export function FacetBox({ name, facet, filters, onChange, onRemove }: BoxProps) {
  const { t, locale, look } = useSession(), texts = useFilterTexts(), [all, setAll] = useState(false), title = texts.title(name), def = look.defs.get(name), pick = (op: Filter['op']) => filters.find(f => f.op === op), others = (...ops: Filter['op'][]) => filters.filter(f => !ops.includes(f.op));
  const box = (content: ReactNode) => <section className="facet" id={`filter-${name}`}><div className="row"><h3 className="grow">{title}</h3>{onRemove && <IconButton small icon="close" name={t('parts.dropFilter', { name: title })} onClick={onRemove} />}</div>{content}</section>;
  const count = (n: number) => <span className="dim num">{showCount(n, locale)}</span>, filled = pick('not_empty'), none = pick('empty');
  const emptyRow = (facet.empty > 0 || none || filled) && !name.startsWith('$') && <div className={`value ${filled ? 'not' : ''}`}><label className={none ? 'on' : ''}><input type="checkbox" checked={!!none} onChange={() => onChange(none ? others('empty') : [...others('not_empty'), { key: name, op: 'empty' }])} /><span className="grow dim">{t('parts.empty')}</span>{count(facet.empty)}</label>
    <IconButton small icon={filled ? 'undo' : 'minus'} name={t(filled ? 'parts.include' : 'parts.exclude', { value: `${title}: ${t('parts.empty')}` })} onClick={() => onChange(filled ? others('not_empty') : [...others('empty'), { key: name, op: 'not_empty' }])} /></div>;
  if (facet.kind === 'range') {
    const range = pick('range'), put = (v: { min?: number; max?: number } | null) => onChange(v && (v.min !== undefined || v.max !== undefined) ? [...others('range'), { key: name, op: 'range', ...v }] : others('range'));
    if ((facet.min === null || facet.max === null) && !range) return facet.empty && onRemove ? box(emptyRow || <p className="dim">{t('parts.noValues')}</p>) : null;
    if (isDate(name, def)) {
      const side = (which: 'min' | 'max', day: string | null) => { const { [which]: _, ...rest } = { ...(range?.min !== undefined && { min: range.min }), ...(range?.max !== undefined && { max: range.max }) }; put(day && Number(day.slice(0, 4)) > 1900 ? { ...rest, [which]: fromDay(day) } : rest); };
      return box(<><div className="dates"><DateInput small label={`${title} ${t('parts.from')}`} value={toDay(range?.min)} onChange={d => side('min', d)} /><span aria-hidden="true">–</span><DateInput small label={`${title} ${t('parts.to')}`} value={toDay(range?.max)} onChange={d => side('max', d)} /></div>{emptyRow}</>);
    }
    const unit = def?.unit && def.unit !== '1' ? def.unit : undefined, min = facet.min ?? range!.min ?? 0, max = facet.max ?? range!.max ?? min;
    return box(<><HistogramRange label={title} min={min} max={max} bars={facet.histogram} unit={unit} value={range ? { ...(range.min !== undefined && { min: range.min }), ...(range.max !== undefined && { max: range.max }) } : null} onChange={put} />{emptyRow}</>);
  }
  const chosen = new Set(pick('in')?.values ?? []), out = new Set(pick('not_in')?.values ?? []), known = new Set(facet.items.map(i => i.value)), marked = (v: One) => chosen.has(v) || out.has(v);
  // Ausgeschlossenes bleibt sichtbar, auch wenn es keine Treffer mehr hat
  const items = [...facet.items, ...[...out, ...chosen].filter(v => !known.has(v)).map(value => ({ value, count: 0 }))].sort((a, b) => Number(marked(b.value)) - Number(marked(a.value)));
  if (!items.length && !facet.empty && !isText(def) && !onRemove) return null;
  const put = (yes: Set<One>, no: Set<One>) => onChange([...others('in', 'not_in'), ...(yes.size ? [{ key: name, op: 'in' as const, values: [...yes] }] : []), ...(no.size ? [{ key: name, op: 'not_in' as const, values: [...no] }] : [])]);
  const toggle = (v: One) => { const yes = new Set(chosen), no = new Set(out); no.delete(v); if (!yes.delete(v)) yes.add(v); put(yes, no); }, exclude = (v: One) => { const yes = new Set(chosen), no = new Set(out); yes.delete(v); if (!no.delete(v)) no.add(v); put(yes, no); };
  const shown = all ? items : items.slice(0, 6), rest = items.length - 6;
  return box(<>
    {isText(def) && <Contains key={pick('contains')?.text ?? ''} label={t('parts.containsIn', { name: title })} value={pick('contains')?.text ?? ''} onChange={text => onChange(text ? [...others('contains'), { key: name, op: 'contains', text }] : others('contains'))} />}
    {shown.map(({ value, count: n }) => { const text = texts.value(name, value), not = out.has(value); return <div key={String(value)} className={`value ${not ? 'not' : ''}`}><label className={chosen.has(value) ? 'on' : ''}><input type="checkbox" checked={chosen.has(value)} onChange={() => toggle(value)} /><span className="cut grow" title={text}>{text}</span>{count(n)}</label><IconButton small icon={not ? 'undo' : 'minus'} name={t(not ? 'parts.include' : 'parts.exclude', { value: text })} onClick={() => exclude(value)} /></div>; })}
    {(all || items.length < 6 || none || filled) && emptyRow}
    {rest > 0 && <Button kind="plain" small onClick={() => setAll(!all)}>{all ? t('parts.less') : t('parts.more', { n: rest })}</Button>}
    {facet.more > 0 && all && <p className="dim">{t('parts.moreValues', { n: showCount(facet.more, locale) })}</p>}</>);
}
function Contains({ label, value, onChange }: { label: string; value: string; onChange: (text: string) => void }) {
  const [text, setText] = useState(value), done = () => { if (text.trim() !== value) onChange(text.trim()); };
  return <div className="containsbox" onBlur={done}><TextInput small type="search" label={label} placeholder={label} value={text} maxLength={200} onChange={setText} onKeyDown={e => { if (e.key === 'Enter') done(); }} /></div>;
}

export function QuickFilters({ filters, onChange, within, onWithin }: { filters: Filter[]; onChange: (next: Filter[]) => void; within: number | undefined; onWithin: (id: number | null) => void }) {
  const { config, t } = useSession(), references = useReferences(), [name, setName] = useState('');
  useEffect(() => { let here = true; setName(''); if (within !== undefined) void references.name('part', within).then(n => { if (here) setName(n ?? ''); }, () => {}); return () => { here = false; }; }, [references, within]);
  return <section className="facet"><h3>{t('quick.title')}</h3>{quickOf(config.me.id).map(q => { const on = filters.some(f => JSON.stringify(f) === JSON.stringify(q.filter)); return <Checkbox key={q.key} checked={on} onChange={() => onChange(on ? filters.filter(f => JSON.stringify(f) !== JSON.stringify(q.filter)) : [...filters.filter(f => f.key !== q.filter.key), q.filter])}>{t(q.text)}</Checkbox>; })}
    <div className="withinbox"><Select<number> small clearable label={t('quick.within')} placeholder={t('quick.within')} load={(text, signal) => references.find('part', text, signal)} value={within ?? null} shown={name || '…'} onChange={v => onWithin(v)} /></div></section>;
}
