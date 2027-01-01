import { useEffect, useMemo, useState } from 'react';
import { useInfiniteQuery } from '@tanstack/react-query';
import { Badge, Button, Empty, Segments, Table, TextInput, type Column } from '@plm/ui';
import type { ChangeRow, Input } from '@plm/contracts';
import { showDay } from '../../format.ts';
import type { ClientError } from '../../client/error.ts';
import { Link, useCall, usePlace, useSession, useTitle } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { ChangeState, changeAreas, changePlace } from './common.tsx';
import { NewChange } from './dialogs.tsx';

const VIEWS = { offen: { open: true }, meine: { open: true, mine: true }, pruefung: { state: 'in_review' }, fertig: { open: false } } as const satisfies Record<string, Partial<Input<'changeList'>>>;
type View = keyof typeof VIEWS;
const PAGE = 100;

export function ChangeList() {
  const session = useSession(), { client, label, config, locale, router, t } = session, { query } = usePlace(router), view: View = Object.hasOwn(VIEWS, query['zeigen'] ?? '') ? query['zeigen'] as View : 'offen', text = query['text'] ?? '', [typed, setTyped] = useState(text);
  useTitle(t('nav.changes'));
  const go = (next: Record<string, string>) => router.go({ path: ['aenderungen'], query: { ...query, ...next } });
  useEffect(() => { setTyped(text); }, [text]);
  useEffect(() => { if (typed === text) return; const wait = setTimeout(() => go({ text: typed }), 250); return () => clearTimeout(wait); }, [typed]);
  const list = useInfiniteQuery<ChangeRow[], ClientError, { pages: ChangeRow[][] }, unknown[], number>({ queryKey: ['part', 'changeList', view, text], initialPageParam: 0, queryFn: ({ pageParam, signal }) => client.call('changeList', { ...VIEWS[view], ...(text.trim() && { text: text.trim() }), ...(pageParam > 0 && { before: pageParam }), limit: PAGE, body: {} }, { signal }), getNextPageParam: last => last.length === PAGE ? last.at(-1)!.id : undefined });
  const people = useCall('config', 'people', { body: {} }).data, rows = useMemo(() => list.data?.pages.flat() ?? [], [list.data]), today = new Date().toISOString().slice(0, 10), may = changeAreas(session).length > 0;
  const columns = useMemo((): Column<ChangeRow>[] => [
    { key: 'number', title: t('changes.number'), width: 84, render: c => <Link className="num" tabIndex={-1} to={['aenderungen', String(c.id)]}>{c.number}</Link> },
    { key: 'title', title: t('changes.title'), width: 240, grow: 1, render: c => <span className="cut strong">{c.title}</span> },
    { key: 'state', title: t('parts.state'), width: 124, render: c => <ChangeState state={c.state} /> },
    { key: 'decide', title: t('changes.turn'), width: 150, render: c => c.toDecide && <Badge tone="info">{t('changes.yourTurn')}</Badge> },
    { key: 'parts', title: t('changes.partsShort'), width: 60, end: true, render: c => c.parts },
    { key: 'owner', title: t('changes.owner'), width: 130, render: c => <span className="cut">{people?.find(p => p.id === c.ownerId)?.name ?? '…'}</span> },
    { key: 'area', title: t('parts.area'), width: 120, render: c => <span className="cut">{label(config.areas.find(a => a.id === c.areaId)?.name)}</span> },
    { key: 'due', title: t('changes.due'), width: 110, render: c => c.dueOn && <span className={c.dueOn < today && VIEWS[view] !== VIEWS.fertig ? 'late' : ''}>{showDay(c.dueOn, locale)}</span> },
    { key: 'created', title: t('sheet.created'), width: 100, render: c => showDay(c.createdAt, locale) },
  ], [t, people, label, config, locale, today, view]);
  return <div className="column">
    <div className="top"><h1 className="grow">{t('nav.changes')}</h1>{may && <Button kind="main" icon="plus" onClick={() => go({ neu: '1' })}>{t('changes.new')}</Button>}
      <div className="row changebar"><Segments<View> label={t('changes.show')} value={view} onChange={v => go({ zeigen: v === 'offen' ? '' : v })} options={(['offen', 'meine', 'pruefung', 'fertig'] as const).map(v => ({ value: v, label: t(`changes.view.${v}`) }))} /><TextInput type="search" label={t('changes.find')} placeholder={t('changes.find')} value={typed} onChange={setTyped} /></div></div>
    {!list.data ? <Waiting error={list.error} retry={list.refetch} /> : !rows.length ? <Empty icon="compare" title={t(text ? 'changes.noneFound' : 'changes.none')}><p>{t(text ? 'changes.noneFoundHint' : 'changes.noneHint')}</p></Empty>
      : <Table label={t('nav.changes')} count={rows.length} row={i => rows[i]} rowKey={i => rows[i]?.id} columns={columns} clickOpens onOpen={i => { if (rows[i]) router.go(changePlace(rows[i].id)); }} onRange={(_, to) => { if (to >= rows.length - 20 && list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage(); }} />}
    {query['neu'] && may && <NewChange close={() => go({ neu: '' })} />}
  </div>;
}
