// Filter für Baum und 3D-Modell zugleich, mit denselben Merkmalen wie die Liste der Bauteile
import { useEffect, useMemo, useState } from 'react';
import type { Output, PartsQuery } from '@plm/contracts';
import { Button, Popover, TextInput } from '@plm/ui';
import { useCall, usePlace, useSession } from '../../session.tsx';
import { FacetBox, filterText, readFilters } from '../parts/list.tsx';
import { useWords } from './words.ts';

const FACETS = ['$state', '$class', 'werkstoff', 'beschaffung', 'lieferant', 'norm', 'masse'];
export function useStructureFilter(partId: number, rule: string) {
  const { router, look } = useSession(), { query, path } = usePlace(router), text = query['text'] ?? '', filters = useMemo(() => readFilters(query['filter']), [query['filter']]), active = text !== '' || filters.length > 0;
  const base = { ...(text && { text: text.slice(0, 200) }), filters, within: { partId, rule } }, found = useCall('part', 'partsMatch', { body: { ...base } }, { enabled: active });
  const revisions = useMemo(() => active && found.data ? new Set(found.data.revisionIds) : undefined, [active, found.data]);
  return { text, filters, active, base, found: revisions, error: found.error, facets: FACETS.filter(k => k.startsWith('$') || look.defs.has(k)), change: (next: Record<string, string>) => router.go({ path, query: { ...query, ...next } }, true) };
}
type Use = ReturnType<typeof useStructureFilter>;

export function FilterBar({ filter, hits }: { filter: Use; hits: number | undefined }) {
  const w = useWords(), { t } = useSession(), [text, setText] = useState(filter.text);
  useEffect(() => { setText(filter.text); }, [filter.text]);
  useEffect(() => { if (text === filter.text) return; const wait = setTimeout(() => filter.change({ text }), 200); return () => clearTimeout(wait); }, [text]);
  return <div className="filterbar"><TextInput small type="search" label={w('filter.text')} placeholder={w('filter.text')} value={text} onChange={setText} />
    <Popover label={t('parts.filters')} button={f => <Button small icon="filter" aria-pressed={filter.filters.length > 0} {...f.trigger}>{t('parts.filters')}{filter.filters.length > 0 && <span className="count">{filter.filters.length}</span>}</Button>}>{() => <Facets filter={filter} />}</Popover>
    {filter.active && <><Button small kind="plain" onClick={() => { setText(''); filter.change({ text: '', filter: '' }); }}>{w('filter.clear')}</Button><p className="dim" role="status">{hits !== undefined && w('filter.hits', { n: hits })}</p></>}</div>;
}
function Facets({ filter }: { filter: Use }) {
  const body: PartsQuery = { ...filter.base, sort: [], columns: [], facets: filter.facets, offset: 0, limit: 0 }, found = useCall('part', 'partsQuery', { body }, { placeholderData: (old: Output<'partsQuery'> | undefined) => old });
  return <div className="facets">{Object.entries(found.data?.facets ?? {}).map(([key, facet]) => <FacetBox key={key} name={key} facet={facet} filter={filter.filters.find(f => f.key === key)} onChange={next => filter.change({ filter: filterText([...filter.filters.filter(f => f.key !== key), ...(next ? [next] : [])]) })} />)}</div>;
}
