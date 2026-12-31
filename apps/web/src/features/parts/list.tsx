import { useCallback, useMemo, useState } from 'react';
import { keepPreviousData, useQueries } from '@tanstack/react-query';
import type { AttributeDef, Output, PartRow, PartsQuery } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { displayValue } from '@plm/core/naming';
import { Button, Empty, Icon, State, VirtualRows } from '@plm/ui';
import { showCount, showDay, showValue } from '../../format.ts';
import { Link, useCall, usePlace, useSession, type Session } from '../../session.tsx';
import { Waiting } from '../problem.tsx';

type Filter = PartsQuery['filters'][number];
type Facet = Output<'partsQuery'>['facets'][string];
const PAGE = 100, ROW = 38;

export const filterText = (filters: Filter[]): string => filters.length ? JSON.stringify(filters) : '';
function readFilters(text = ''): Filter[] {
  try { const out = JSON.parse(text || '[]') as unknown; return Array.isArray(out) ? out.filter((f): f is Filter => typeof f === 'object' && f !== null && typeof (f as Filter).key === 'string' && typeof (f as Filter).op === 'string') : []; } catch { return []; }
}

/** Beschriftung eines Filterwerts, auch für Systemfelder */
function useFacetTexts() {
  const { config, label, look, locale, t } = useSession();
  return useMemo(() => {
    const areas = new Map(config.areas.map(a => [a.id, label(a.name)])), states = new Map<string, string>(config.states.map(s => [s.key, label(s.label)]));
    const system: Record<string, string> = { $class: t('parts.class'), $state: t('parts.state'), $area: t('parts.area'), $missing: t('start.missing') };
    return {
      title: (key: string) => system[key] ?? (label(look.defs.get(key)?.label) || key),
      value: (key: string, v: string | number | boolean) => key === '$class' ? label(look.classes.get(String(v))?.label) || String(v) : key === '$state' ? states.get(String(v)) ?? String(v) : key === '$area' ? areas.get(Number(v)) ?? '' : typeof v === 'boolean' ? t(v ? 'yes' : 'no') : displayValue(config, look.defs.get(key), v, locale),
      state: (key: string) => states.get(key) ?? key,
    };
  }, [config, label, look, locale, t]);
}

/** Was die Klasse ausmacht, steht vorn: erst Eigenes wie die Verzahnung, dann Maße, zuletzt Allgemeines. */
const weight = (d: AttributeDef) => d.groupKey === 'verzahnung' ? 2 : d.groupKey === 'abmessungen' ? 1 : 0;
function columnsFor({ config, look }: Session, filters: Filter[]): { facets: AttributeDef[]; columns: AttributeDef[] } {
  const chosen = filters.find(f => f.key === '$class' && f.op === 'in')?.values, keys = chosen?.length === 1 ? [String(chosen[0])] : [];
  const facets = keys.length ? entriesOf(config, keys[0]!).map(e => e.def).filter(d => d.facet).slice(0, 8) : ['werkstoff', 'beschaffung', 'norm', 'masse'].flatMap(k => look.defs.get(k) ?? []);
  const own = keys.length ? [...facets].sort((a, b) => weight(b) - weight(a)).slice(0, 3) : ['werkstoff', 'masse'].flatMap(k => look.defs.get(k) ?? []);
  return { facets, columns: own };
}

function FacetBox({ name, facet, filter, onChange }: { name: string; facet: Facet; filter: Filter | undefined; onChange: (next: Filter | null) => void }) {
  const { t, locale, look, config } = useSession(), texts = useFacetTexts(), [all, setAll] = useState(false), title = texts.title(name);
  if (facet.kind === 'range') {
    if (facet.min === null || facet.max === null) return null;
    const top = Math.max(1, ...facet.histogram), def = look.defs.get(name), width = (facet.max - facet.min) / facet.histogram.length || 1;
    const set = (side: 'min' | 'max', text: string) => { const next: Filter = { key: name, op: 'range', ...(filter?.min !== undefined && { min: filter.min }), ...(filter?.max !== undefined && { max: filter.max }) }; if (text === '' || !Number.isFinite(Number(text))) delete next[side]; else next[side] = Number(text); onChange(next.min === undefined && next.max === undefined ? null : next); };
    return <section className="facet"><h3>{title}{def?.unit && <span className="dim"> {def.unit}</span>}</h3>
      <div className="bars" aria-hidden="true">{facet.histogram.map((n, i) => { const at = facet.min! + (i + .5) * width; return <i key={i} className={filter && at >= (filter.min ?? -Infinity) && at <= (filter.max ?? Infinity) ? 'on' : ''} style={{ height: `${n ? Math.max(6, n / top * 100) : 0}%` }} />; })}</div>
      <div className="row">{(['min', 'max'] as const).map(side => <input key={side} type="number" step="any" className="field num" aria-label={`${title} ${t(side === 'min' ? 'parts.from' : 'parts.to')}`} placeholder={displayValue(config, def, facet[side], locale)} defaultValue={filter?.[side] ?? ''} onBlur={e => set(side, e.target.value)} onKeyDown={e => { if (e.key === 'Enter') set(side, e.currentTarget.value); }} />)}</div>
    </section>;
  }
  const chosen = new Set(filter?.values ?? []), wantsEmpty = filter?.op === 'empty', items = [...facet.items].sort((a, b) => Number(chosen.has(b.value)) - Number(chosen.has(a.value)));
  if (!items.length && !facet.empty) return null;
  const toggle = (v: string | number | boolean) => { const next = new Set(chosen); if (!next.delete(v)) next.add(v); onChange(next.size ? { key: name, op: 'in', values: [...next] } : null); };
  const shown = all ? items : items.slice(0, 6), rest = items.length - 6;
  return <section className="facet"><h3>{title}</h3>
    {shown.map(({ value, count }) => <label key={String(value)} className={chosen.has(value) ? 'on' : ''}><input type="checkbox" checked={chosen.has(value)} onChange={() => toggle(value)} /><span className="cut grow">{texts.value(name, value)}</span><span className="dim num">{showCount(count, locale)}</span></label>)}
    {facet.empty > 0 && (all || items.length < 6) && !name.startsWith('$') && <label><input type="checkbox" checked={wantsEmpty} onChange={() => onChange(wantsEmpty ? null : { key: name, op: 'empty' })} /><span className="grow dim">{t('parts.empty')}</span><span className="dim num">{showCount(facet.empty, locale)}</span></label>}
    {rest > 0 && <Button kind="plain" small onClick={() => setAll(!all)}>{all ? t('parts.less') : t('parts.more', { n: rest })}</Button>}
  </section>;
}

export function PartList() {
  const session = useSession(), { client, config, locale, look, router, t } = session, { query } = usePlace(router), texts = useFacetTexts();
  const filters = useMemo(() => readFilters(query['filter']), [query]), { facets, columns } = useMemo(() => columnsFor(session, filters), [session, filters]), sort = query['sort'] ?? '';
  const ask: PartsQuery = useMemo(() => {
    const [key, dir] = sort.split(' ');
    return { ...(query['text'] && { text: query['text'].slice(0, 200) }), filters, sort: key ? [{ key, dir: dir === 'desc' ? 'desc' : 'asc' }] : [], columns: columns.map(c => c.key), facets: ['$class', '$state', '$area', ...facets.map(f => f.key)], offset: 0, limit: PAGE };
  }, [query, filters, columns, facets, sort]);
  const first = useCall('part', 'partsQuery', { body: ask }, { placeholderData: keepPreviousData });
  const [pages, setPages] = useState<number[]>([]);
  const onRange = useCallback((from: number, to: number) => { const next: number[] = []; for (let p = Math.max(1, Math.floor(from / PAGE)); p * PAGE < to; p++) next.push(p); setPages(old => old.join() === next.join() ? old : next); }, []);
  const more = useQueries({ queries: pages.map(p => { const body: PartsQuery = { ...ask, facets: [], offset: p * PAGE }; return { queryKey: ['part', 'partsQuery', { body }], queryFn: ({ signal }: { signal: AbortSignal }) => client.call('partsQuery', { body }, { signal }) }; }) });
  const rowAt = (i: number): PartRow | undefined => i < PAGE ? first.data?.rows[i] : more[pages.indexOf(Math.floor(i / PAGE))]?.data?.rows[i % PAGE];
  const go = (next: Record<string, string>) => router.go({ path: ['bauteile'], query: { ...query, ...next } }), change = (key: string, next: Filter | null) => go({ filter: filterText([...filters.filter(f => f.key !== key), ...(next ? [next] : [])]) });
  if (!first.data) return <Waiting error={first.error} retry={first.refetch} />;

  const { total, facets: found, tookMs } = first.data, right = (d: AttributeDef) => d.dataType === 'number' || d.dataType === 'integer' || d.dataType === 'computed';
  const grid = { gridTemplateColumns: `84px minmax(180px, 1fr) 44px 124px ${columns.map(c => right(c) ? '104px' : 'minmax(90px, 150px)').join(' ')} 78px` };
  const head = (key: string, text: string, end = false) => { const active = sort.startsWith(`${key} `), down = sort.endsWith(' desc'); return <span key={key} role="columnheader" aria-sort={active ? down ? 'descending' : 'ascending' : undefined} className={end ? 'right' : ''}><button type="button" onClick={() => go({ sort: active ? down ? '' : `${key} desc` : `${key} asc` })}>{text}{active && (down ? ' ↓' : ' ↑')}</button></span>; };
  const chip = (f: Filter) => { const name = texts.title(f.key), def = look.defs.get(f.key); return f.op === 'in' ? (f.values ?? []).map(v => texts.value(f.key, v)).join(', ') : f.op === 'empty' ? `${name}: ${t('parts.empty')}` : f.op === 'range' ? `${name} ${f.min !== undefined ? `${t('parts.from')} ${displayValue(config, def, f.min, locale)} ` : ''}${f.max !== undefined ? `${t('parts.to')} ${displayValue(config, def, f.max, locale)}` : ''}${def?.unit ? ` ${def.unit}` : ''}` : name; };
  return (
    <div className="split">
      <aside aria-label={t('parts.filters')}>{Object.entries(found).map(([key, facet]) => <FacetBox key={`${key}${JSON.stringify(filters.find(f => f.key === key && f.op === 'range') ?? '')}`} name={key} facet={facet} filter={filters.find(f => f.key === key)} onChange={next => change(key, next)} />)}</aside>
      <div className="column">
        <div className="top"><h1 aria-live="polite">{total === 1 ? t('parts.countOne') : t('parts.count', { n: showCount(total, locale) })} <small className="dim">{t('parts.took', { ms: displayValue(config, undefined, tookMs, locale) })}</small></h1>
          {filters.length > 0 && <div className="chips">{filters.map(f => <button key={f.key} type="button" className="chip" aria-label={t('parts.remove', { name: chip(f) })} onClick={() => change(f.key, null)}>{chip(f)}<Icon name="close" /></button>)}<Button small onClick={() => go({ filter: '' })}>{t('parts.clear')}</Button></div>}
        </div>
        {total === 0 ? <Empty title={t('parts.none')}><p>{t('parts.noneHint')}</p></Empty> : (
          <VirtualRows count={total} height={ROW} label={t('nav.parts')} onRange={onRange} head={<div className="line head" role="row" style={grid}>{head('$number', t('parts.number'))}{head('$name', t('parts.name'))}{head('$revision', t('parts.revision'))}{head('$state', t('parts.state'))}{columns.map(c => head(c.key, texts.title(c.key), right(c)))}{head('$missing', '', true)}</div>}>
            {i => { const r = rowAt(i); return r ? <div className="line" style={grid}>
              <Link role="cell" className="num whole" to={['bauteile', String(r.id)]}>{r.number}</Link><span role="cell" className="cut strong">{r.name}</span><span role="cell">{r.revision}</span><span role="cell"><State state={r.state}>{texts.state(r.state)}</State></span>
              {columns.map(c => { const v = r.attrs[c.key]; return <span key={c.key} role="cell" className={`cut ${right(c) ? 'right num' : ''} ${v === undefined ? 'dim' : ''}`}>{v === undefined ? '–' : c.dataType === 'date' ? showDay(String(v), locale) : showValue(config, c, v, locale)}</span>; })}
              <span role="cell" className="right">{r.missing > 0 && <span className="missing">{t('parts.missing', { n: r.missing })}</span>}</span>
            </div> : <div className="line" />; }}
          </VirtualRows>)}
      </div>
    </div>
  );
}
