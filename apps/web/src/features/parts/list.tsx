import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { keepPreviousData, useQueries } from '@tanstack/react-query';
import type { AttributeDef, PartRow, PartsQuery } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { displayValue } from '@plm/core/naming';
import { ActionBar, Badge, Button, Chip, ColumnPicker, Empty, Icon, Select, Split, State, Table, type Column, type RowKey, type Sort } from '@plm/ui';
import { showCount, showDay } from '../../format.ts';
import { changeAreas } from '../changes/common.tsx';
import { editAreas, Link, useCall, usePlace, useSession, useTitle, type Session } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { SwapDialog } from './actions.tsx';
import { comparePlace } from './edit.ts';
import { FacetBox, filterText, QuickFilters, readFilters, SYSTEM_COLUMNS, SYSTEM_FILTERS, useFilterTexts, type Filter } from './filters.tsx';
import { useValueTexts } from './saver.tsx';
import { UsageMark } from './mark.tsx';
import { Views } from './views.tsx';

const AddToChange = lazy(() => import('../changes/dialogs.tsx'));
const BulkDialog = lazy(() => import('./bulk.tsx'));
const ExportDialog = lazy(() => import('../io/export.tsx'));
const PAGE = 100, BASE = ['$class', '$state', '$area'], NOTHING: ReadonlySet<RowKey> = new Set();

/** Was die Klasse ausmacht, steht vorn: erst Eigenes wie die Verzahnung, dann Maße, zuletzt Allgemeines. */
const weight = (d: AttributeDef) => d.groupKey === 'verzahnung' ? 2 : d.groupKey === 'abmessungen' ? 1 : 0;
const pick = ({ look }: Session, keys: string[]) => keys.flatMap(k => look.defs.get(k) ?? []);
function columnsFor(session: Session, filters: Filter[], chosen: string | undefined): { facets: string[]; columns: string[]; possible: AttributeDef[] } {
  const { config, look } = session, classes = filters.find(f => f.key === '$class' && f.op === 'in')?.values, own = classes?.length === 1 ? entriesOf(config, String(classes[0])).map(e => e.def) : undefined;
  const facets = own ? own.filter(d => d.facet).slice(0, 8) : pick(session, ['werkstoff', 'beschaffung', 'norm', 'masse']), usual = own ? [...facets].sort((a, b) => weight(b) - weight(a)).slice(0, 3) : pick(session, ['werkstoff', 'masse']);
  return { facets: facets.map(d => d.key), columns: chosen === undefined ? usual.map(d => d.key) : chosen.split(' ').filter(k => look.defs.has(k) || (SYSTEM_COLUMNS as readonly string[]).includes(k)), possible: own ?? config.attributes.filter(d => d.state === 'active' && (d.scope.includes('part') || d.scope.includes('revision'))) };
}
const isNumber = (d: AttributeDef) => d.dataType === 'number' || d.dataType === 'integer' || d.dataType === 'computed';
const WIDTHS = 'plm.spaltenbreiten', readWidths = (): Record<string, number> => { try { return JSON.parse(localStorage.getItem(WIDTHS) ?? '{}') as Record<string, number>; } catch { return {}; } };

export function PartList() {
  const session = useSession(), { client, config, label, locale, look, router, t } = session, { query } = usePlace(router), texts = useFilterTexts(), values = useValueTexts();
  const filters = useMemo(() => readFilters(query['filter']), [query]), { facets, columns: chosen, possible } = useMemo(() => columnsFor(session, filters, query['spalten']), [session, filters, query]), sort = query['sort'] ?? '', within = Number(query['in']) || undefined;
  const extra = useMemo(() => (query['mehr'] ?? '').split(' ').filter(k => look.defs.has(k) || (SYSTEM_FILTERS as readonly string[]).includes(k)), [query, look]);
  // Dazu kommt jedes Feld, auf dem ein Filter liegt, sonst ließe er sich in der Spalte nicht mehr ändern
  const asked = useMemo(() => { const keys = [...BASE, ...facets], used = filters.map(f => f.key).filter(k => look.defs.has(k) || (SYSTEM_FILTERS as readonly string[]).includes(k)); return [...new Set([...keys, ...extra, ...used])]; }, [facets, extra, filters, look]);
  const picked = useMemo(() => ({ ...(query['text'] && { text: query['text'].slice(0, 200) }), filters, ...(within && { within: { partId: within, rule: 'latest' } }) }), [query['text'], filters, within]);
  const ask: PartsQuery = useMemo(() => {
    const [key, dir] = sort.split(' ');
    return { ...picked, sort: key ? [{ key, dir: dir === 'desc' ? 'desc' : 'asc' }] : [], columns: chosen.filter(c => !c.startsWith('$')), facets: asked, offset: 0, limit: PAGE };
  }, [picked, chosen, asked, sort]);
  const first = useCall('part', 'partsQuery', { body: ask }, { placeholderData: keepPreviousData });
  const [pages, setPages] = useState<number[]>([]);
  const onRange = useCallback((from: number, to: number) => { const next: number[] = []; for (let p = Math.max(1, Math.floor(from / PAGE)); p * PAGE < to; p++) next.push(p); setPages(old => old.join() === next.join() ? old : next); }, []);
  const more = useQueries({ queries: pages.map(p => { const body: PartsQuery = { ...ask, facets: [], offset: p * PAGE }; return { queryKey: ['part', 'partsQuery', { body }], queryFn: ({ signal }: { signal: AbortSignal }) => client.call('partsQuery', { body }, { signal }) }; }) });
  const rowAt = (i: number): PartRow | undefined => i < PAGE ? first.data?.rows[i] : more[pages.indexOf(Math.floor(i / PAGE))]?.data?.rows[i % PAGE];
  useTitle(t('nav.parts'));
  const go = (next: Record<string, string>) => router.go({ path: ['bauteile'], query: { ...query, ...next } }), change = (key: string, next: Filter[]) => go({ filter: filterText([...filters.filter(f => f.key !== key), ...next]) });
  const columns = useMemo((): Column<PartRow>[] => [
    { key: '$number', title: t('parts.number'), width: 74, render: r => <Link className="num" tabIndex={-1} to={['bauteile', String(r.id)]}>{r.number}</Link> }, { key: '$name', title: t('parts.name'), width: 180, grow: 1, render: r => <span className="row"><span className="cut strong">{r.name}</span><UsageMark usage={r.usage} /></span> },
    { key: '$revision', title: t('parts.revision'), width: 44, render: r => r.revision }, { key: '$state', title: t('parts.state'), width: 124, render: r => <State state={r.state}>{texts.state(r.state)}</State> },
    ...chosen.map((key): Column<PartRow> => {
      const d = look.defs.get(key);
      if (!d) return { key, title: texts.title(key), width: 110, render: r => <span className="cut">{key === '$class' ? texts.value(key, r.classKey) : key === '$area' ? texts.value(key, r.areaId) : key === '$usage' ? texts.value(key, r.usage) : showDay(r.updatedAt, locale)}</span> };
      return { key, title: texts.title(key), width: 104, ...(isNumber(d) ? { end: true } : { grow: .25 }), render: r => { const v = r.attrs[key]; return v === undefined ? <span className="dim">–</span> : <span className="cut">{values.value(key, v)}</span>; } };
    }),
    { key: '$missing', title: t('parts.missingShort'), width: 70, end: true, render: r => r.missing > 0 && <Badge tone="warn">{t('parts.missing', { n: r.missing })}</Badge> },
  ], [chosen, texts, look, locale, t, first.data]);
  const [widths, setWidths] = useState(readWidths), setWidth = (key: string, px: number | null) => setWidths(old => { const { [key]: _, ...rest } = old, next = px === null ? rest : { ...rest, [key]: px }; try { localStorage.setItem(WIDTHS, JSON.stringify(next)); } catch { /* gilt dann bis zum Neuladen */ } return next; });

  // Auswahl nach Revision. Ein neuer Filter hebt sie auf, damit nichts Unsichtbares mitgeändert wird.
  const [chosenRows, setRows] = useState(NOTHING), [everything, setEverything] = useState(false), [dialog, setDialog] = useState<'bulk' | 'change' | 'export' | 'exportChosen' | { part: { id: number; number: string } } | null>(null), seen = useRef(new Map<RowKey, PartRow>()), clear = () => { setRows(NOTHING); setEverything(false); };
  useEffect(clear, [picked]);
  for (const rows of [first.data?.rows, ...more.map(m => m.data?.rows)]) for (const r of rows ?? []) seen.current.set(r.revisionId, r);
  const range = async (from: number, to: number): Promise<RowKey[]> => { const out: RowKey[] = []; for (let at = from; at <= to; at += 500) out.push(...(await client.call('partsQuery', { body: { ...ask, columns: [], facets: [], offset: at, limit: Math.min(500, to - at + 1) } })).rows.map(r => { seen.current.set(r.revisionId, r); return r.revisionId; })); return out; };
  // Für „In Änderung aufnehmen“ braucht es die Teile selbst. Eines mehr als erlaubt genügt, damit der Dialog die Grenze zeigt.
  const chosenParts = async (): Promise<PartRow[]> => { const keys = everything ? await range(0, Math.min(first.data!.total, 501) - 1) : [...chosenRows]; return keys.flatMap(k => seen.current.get(k) ?? []); };
  // Ein neuer Filter steht unten in der Spalte und soll trotzdem zu sehen sein
  const added = useRef<string | null>(null);
  useEffect(() => { const box = added.current && first.data?.facets[added.current] && document.getElementById(`filter-${added.current}`); if (box) { added.current = null; box.scrollIntoView({ block: 'nearest' }); } }, [first.data]);
  if (!first.data) return <Waiting error={first.error} retry={first.refetch} />;

  const { total, facets: found, tookMs } = first.data, [sortKey, sortDir] = sort.split(' '), groups = new Map(config.groups.map(g => [g.key, label(g.label)])), mayEdit = editAreas(session).length > 0;
  const size = everything ? total : chosenRows.size, rows = everything ? [] : [...chosenRows].flatMap(k => seen.current.get(k) ?? []), two = rows.length === 2 && size === 2 ? rows : undefined, only = filters.find(f => f.key === '$class' && f.op === 'in')?.values?.map(String);
  const addable = [...SYSTEM_FILTERS.map(k => ({ value: k as string, label: texts.title(k) })), ...possible.filter(d => d.filterable).map(d => ({ value: d.key, label: label(d.label), ...(d.groupKey && { hint: groups.get(d.groupKey) ?? '' }) }))].filter(o => !asked.includes(o.value));
  return (
    <Split id="bauteile" left={{ label: t('parts.filters'), size: 272, min: 200, max: 420, content: <>
      <QuickFilters filters={filters} onChange={next => go({ filter: filterText(next) })} within={within} onWithin={id => go({ in: id === null ? '' : String(id) })} />
      {asked.map(key => found[key] && <FacetBox key={key} name={key} facet={found[key]} filters={filters.filter(f => f.key === key)} onChange={next => change(key, next)} onRemove={extra.includes(key) ? () => go({ mehr: extra.filter(k => k !== key).join(' '), filter: filterText(filters.filter(f => f.key !== key)) }) : undefined} />)}
      <section className="facet"><Select small label={t('parts.addFilter')} placeholder={t('parts.addFilter')} options={addable} value={null} onChange={k => { if (k) { added.current = k; go({ mehr: [...extra, k].join(' ') }); } }} /></section></> }}>
      <div className="top"><h1 aria-live="polite" className="grow">{total === 1 ? t('parts.countOne') : t('parts.count', { n: showCount(total, locale) })} <small className="dim">{t('parts.took', { ms: displayValue(config, undefined, tookMs, locale) })}</small></h1>
        {mayEdit && <Link className="button main" to={['bauteile', 'neu']} query={only?.length === 1 ? { klasse: only[0]! } : {}}><Icon name="plus" />{t('new.title')}</Link>}{mayEdit && <Link className="button" to={['bauteile', 'einlesen']}><Icon name="upload" />{t('io.import')}</Link>}
        <Views query={query} go={next => router.go({ path: ['bauteile'], query: next })} />
        <Button icon="download" disabled={total === 0} onClick={() => setDialog('export')}>{t('io.export')}</Button>
        <ColumnPicker all={[...SYSTEM_COLUMNS.map(k => ({ key: k as string, title: texts.title(k) })), ...possible.map(d => ({ key: d.key, title: label(d.label), ...(d.groupKey && { group: groups.get(d.groupKey) ?? '' }) }))]} shown={chosen} onChange={keys => go({ spalten: keys.join(' ') || ' ' })} onReset={() => go({ spalten: '' })} />
        {(filters.length > 0 || query['text'] || within) && <div className="chips">{query['text'] && <Chip label={query['text']} onRemove={() => go({ text: '' })}>„{query['text']}“</Chip>}{within && <Chip label={t('quick.within')} onRemove={() => go({ in: '' })}>{t('quick.within')}</Chip>}{filters.map((f, i) => <Chip key={`${f.key}-${f.op}`} label={texts.text(f)} onRemove={() => go({ filter: filterText(filters.filter((_, k) => k !== i)) })}><span className="cut">{texts.text(f)}</span></Chip>)}<Button small onClick={() => go({ filter: '', text: '', in: '' })}>{t('parts.clear')}</Button></div>}
      </div>
      {total === 0 ? <Empty icon="find" title={t('parts.none')}><p>{t('parts.noneHint')}</p></Empty>
        : <Table label={t('nav.parts')} count={total} row={rowAt} rowKey={i => rowAt(i)?.revisionId} columns={columns} sort={sortKey ? { key: sortKey, dir: sortDir === 'desc' ? 'desc' : 'asc' } : null} onSort={(s: Sort | null) => go({ sort: s ? `${s.key} ${s.dir}` : '' })} widths={widths} onWidth={setWidth}
          select={{ keys: chosenRows, onChange: keys => { setEverything(false); setRows(keys); }, all: everything, onAll: on => { setRows(NOTHING); setEverything(on); }, range }} onRange={onRange} clickOpens onOpen={i => { const r = rowAt(i); if (r) router.go({ path: ['bauteile', String(r.id)], query: {} }); }} />}
      {size > 0 && <ActionBar title={size === 1 ? t('select.one') : t('select.count', { n: showCount(size, locale) })}>
        {two && <Button icon="compare" onClick={() => router.go(comparePlace({ part: two[0]!.id, revision: two[0]!.revisionId }, { part: two[1]!.id, revision: two[1]!.revisionId }))}>{t('compare.open')}</Button>}
        {size === 1 && rows[0] && mayEdit && <><Button icon="copy" onClick={() => router.go({ path: ['bauteile', 'neu'], query: { kopie: String(rows[0]!.revisionId), von: String(rows[0]!.id) } })}>{t('action.copy')}</Button><Button onClick={() => setDialog({ part: { id: rows[0]!.id, number: rows[0]!.number } })}>{t('action.replace')}</Button></>}
        {mayEdit && changeAreas(session).length > 0 && <Button icon="plus" onClick={() => setDialog('change')}>{t('changes.addTo')}</Button>}
        {mayEdit && <Button kind="main" icon="edit" onClick={() => setDialog('bulk')}>{t('bulk.open')}</Button>}<Button icon="download" onClick={() => setDialog('exportChosen')}>{t('io.export')}</Button><Button onClick={clear}>{t('select.clear')}</Button></ActionBar>}
      {dialog === 'bulk' && <Suspense fallback={null}><BulkDialog selection={everything ? { query: picked } : { revisionIds: [...chosenRows].map(Number) }} count={size} classes={everything ? only ?? [] : rows.length === size ? [...new Set(rows.map(r => r.classKey))] : []} close={() => setDialog(null)} done={clear} /></Suspense>}
      {dialog === 'change' && <Suspense fallback={null}><AddToChange load={chosenParts} close={() => setDialog(null)} done={clear} /></Suspense>}
      {(dialog === 'export' || dialog === 'exportChosen') && <Suspense fallback={null}><ExportDialog kind="parts" chosen={dialog === 'exportChosen' ? size : undefined} what={dialog === 'exportChosen' && !everything ? { kind: 'parts', revisionIds: [...chosenRows].map(Number), columns: ask.columns } : { kind: 'parts', query: { ...ask, columns: [], facets: [], limit: 1 }, columns: ask.columns }} close={() => setDialog(null)} /></Suspense>}
      {dialog && typeof dialog === 'object' && <SwapDialog detail={dialog} merge={false} close={() => setDialog(null)} done={clear} />}
    </Split>
  );
}
