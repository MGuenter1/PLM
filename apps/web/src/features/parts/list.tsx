import { useCallback, useMemo, useState } from 'react';
import { keepPreviousData, useQueries } from '@tanstack/react-query';
import type { AttributeDef, Output, PartRow, PartsQuery } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { displayValue } from '@plm/core/naming';
import { Badge, Button, Chip, ColumnPicker, Empty, HistogramRange, Icon, Split, State, Table, type Column, type Sort } from '@plm/ui';
import { showCount, showValue } from '../../format.ts';
import { editAreas, Link, useCall, usePlace, useSession, useTitle, type Session } from '../../session.tsx';
import { Waiting } from '../problem.tsx';

type Filter = PartsQuery['filters'][number];
type Facet = Output<'partsQuery'>['facets'][string];
const PAGE = 100;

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
const pick = ({ look }: Session, keys: string[]) => keys.flatMap(k => look.defs.get(k) ?? []);
function columnsFor(session: Session, filters: Filter[], chosen: string | undefined): { facets: AttributeDef[]; columns: AttributeDef[]; possible: AttributeDef[] } {
  const { config } = session, classes = filters.find(f => f.key === '$class' && f.op === 'in')?.values, own = classes?.length === 1 ? entriesOf(config, String(classes[0])).map(e => e.def) : undefined;
  const facets = own ? own.filter(d => d.facet).slice(0, 8) : pick(session, ['werkstoff', 'beschaffung', 'norm', 'masse']), usual = own ? [...facets].sort((a, b) => weight(b) - weight(a)).slice(0, 3) : pick(session, ['werkstoff', 'masse']);
  return { facets, columns: chosen === undefined ? usual : pick(session, chosen.split(' ').filter(Boolean)), possible: own ?? config.attributes.filter(d => d.state === 'active' && (d.scope.includes('part') || d.scope.includes('revision'))) };
}
const isNumber = (d: AttributeDef) => d.dataType === 'number' || d.dataType === 'integer' || d.dataType === 'computed';

function FacetBox({ name, facet, filter, onChange }: { name: string; facet: Facet; filter: Filter | undefined; onChange: (next: Filter | null) => void }) {
  const { t, locale, look } = useSession(), texts = useFacetTexts(), [all, setAll] = useState(false), title = texts.title(name);
  if (facet.kind === 'range') {
    if (facet.min === null || facet.max === null) return null;
    const def = look.defs.get(name), unit = def?.unit && def.unit !== '1' ? def.unit : undefined;
    return <section className="facet"><h3>{title}</h3><HistogramRange label={title} min={facet.min} max={facet.max} bars={facet.histogram} unit={unit} value={filter ? { ...(filter.min !== undefined && { min: filter.min }), ...(filter.max !== undefined && { max: filter.max }) } : null} onChange={v => onChange(v && { key: name, op: 'range', ...v })} /></section>;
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
  const session = useSession(), { client, config, label, locale, look, router, t } = session, { query } = usePlace(router), texts = useFacetTexts();
  const filters = useMemo(() => readFilters(query['filter']), [query]), { facets, columns: chosen, possible } = useMemo(() => columnsFor(session, filters, query['spalten']), [session, filters, query]), sort = query['sort'] ?? '';
  const ask: PartsQuery = useMemo(() => {
    const [key, dir] = sort.split(' ');
    return { ...(query['text'] && { text: query['text'].slice(0, 200) }), filters, sort: key ? [{ key, dir: dir === 'desc' ? 'desc' : 'asc' }] : [], columns: chosen.map(c => c.key), facets: ['$class', '$state', '$area', ...facets.map(f => f.key)], offset: 0, limit: PAGE };
  }, [query, filters, chosen, facets, sort]);
  const first = useCall('part', 'partsQuery', { body: ask }, { placeholderData: keepPreviousData });
  const [pages, setPages] = useState<number[]>([]);
  const onRange = useCallback((from: number, to: number) => { const next: number[] = []; for (let p = Math.max(1, Math.floor(from / PAGE)); p * PAGE < to; p++) next.push(p); setPages(old => old.join() === next.join() ? old : next); }, []);
  const more = useQueries({ queries: pages.map(p => { const body: PartsQuery = { ...ask, facets: [], offset: p * PAGE }; return { queryKey: ['part', 'partsQuery', { body }], queryFn: ({ signal }: { signal: AbortSignal }) => client.call('partsQuery', { body }, { signal }) }; }) });
  const rowAt = (i: number): PartRow | undefined => i < PAGE ? first.data?.rows[i] : more[pages.indexOf(Math.floor(i / PAGE))]?.data?.rows[i % PAGE];
  useTitle(t('nav.parts'));
  const go = (next: Record<string, string>) => router.go({ path: ['bauteile'], query: { ...query, ...next } }), change = (key: string, next: Filter | null) => go({ filter: filterText([...filters.filter(f => f.key !== key), ...(next ? [next] : [])]) });
  const columns = useMemo((): Column<PartRow>[] => [
    { key: '$number', title: t('parts.number'), width: 74, render: r => <Link className="num" tabIndex={-1} to={['bauteile', String(r.id)]}>{r.number}</Link> }, { key: '$name', title: t('parts.name'), width: 180, grow: 1, render: r => <span className="cut strong">{r.name}</span> },
    { key: '$revision', title: t('parts.revision'), width: 44, render: r => r.revision }, { key: '$state', title: t('parts.state'), width: 124, render: r => <State state={r.state}>{texts.state(r.state)}</State> },
    ...chosen.map((d): Column<PartRow> => ({ key: d.key, title: texts.title(d.key), width: 104, ...(isNumber(d) ? { end: true } : { grow: .25 }), render: r => { const v = r.attrs[d.key]; return v === undefined ? <span className="dim">–</span> : <span className="cut">{showValue(config, d, v, locale)}</span>; } })),
    { key: '$missing', title: t('parts.missingShort'), width: 70, end: true, render: r => r.missing > 0 && <Badge tone="warn">{t('parts.missing', { n: r.missing })}</Badge> },
  ], [chosen, texts, config, locale, t]);
  if (!first.data) return <Waiting error={first.error} retry={first.refetch} />;

  const { total, facets: found, tookMs } = first.data, [sortKey, sortDir] = sort.split(' '), groups = new Map(config.groups.map(g => [g.key, label(g.label)]));
  const text = (f: Filter) => { const name = texts.title(f.key), def = look.defs.get(f.key); return f.op === 'in' ? (f.values ?? []).map(v => texts.value(f.key, v)).join(', ') : f.op === 'empty' ? `${name}: ${t('parts.empty')}` : f.op === 'range' ? `${name} ${f.min !== undefined ? `${t('parts.from')} ${displayValue(config, def, f.min, locale)} ` : ''}${f.max !== undefined ? `${t('parts.to')} ${displayValue(config, def, f.max, locale)}` : ''}${def?.unit ? ` ${def.unit}` : ''}` : name; };
  return (
    <Split id="bauteile" left={{ label: t('parts.filters'), size: 272, min: 200, max: 420, content: Object.entries(found).map(([key, facet]) => <FacetBox key={key} name={key} facet={facet} filter={filters.find(f => f.key === key)} onChange={next => change(key, next)} />) }}>
      <div className="top"><h1 aria-live="polite" className="grow">{total === 1 ? t('parts.countOne') : t('parts.count', { n: showCount(total, locale) })} <small className="dim">{t('parts.took', { ms: displayValue(config, undefined, tookMs, locale) })}</small></h1>
        {editAreas(session).length > 0 && <Link className="button main" to={['bauteile', 'neu']} query={Object.fromEntries(filters.flatMap(f => f.key === '$class' && f.op === 'in' && f.values?.length === 1 ? [['klasse', String(f.values[0])]] : []))}><Icon name="plus" />{t('new.title')}</Link>}
        <ColumnPicker all={possible.map(d => ({ key: d.key, title: label(d.label), ...(d.groupKey && { group: groups.get(d.groupKey) ?? '' }) }))} shown={chosen.map(d => d.key)} onChange={keys => go({ spalten: keys.join(' ') || ' ' })} onReset={() => go({ spalten: '' })} />
        {(filters.length > 0 || query['text']) && <div className="chips">{query['text'] && <Chip label={query['text']} onRemove={() => go({ text: '' })}>„{query['text']}“</Chip>}{filters.map(f => <Chip key={f.key} label={text(f)} onRemove={() => change(f.key, null)}><span className="cut">{text(f)}</span></Chip>)}<Button small onClick={() => go({ filter: '', text: '' })}>{t('parts.clear')}</Button></div>}
      </div>
      {total === 0 ? <Empty icon="find" title={t('parts.none')}><p>{t('parts.noneHint')}</p></Empty>
        : <Table label={t('nav.parts')} count={total} row={rowAt} rowKey={i => rowAt(i)?.id} columns={columns} sort={sortKey ? { key: sortKey, dir: sortDir === 'desc' ? 'desc' : 'asc' } : null} onSort={(s: Sort | null) => go({ sort: s ? `${s.key} ${s.dir}` : '' })} onRange={onRange} clickOpens onOpen={i => { const r = rowAt(i); if (r) router.go({ path: ['bauteile', String(r.id)], query: {} }); }} />}
    </Split>
  );
}
