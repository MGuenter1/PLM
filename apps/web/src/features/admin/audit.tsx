// Protokoll des ganzen Systems mit Filter und Prüfung der Siegel
import { useMemo, useState } from 'react';
import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import type { Output } from '@plm/contracts';
import { Badge, Button, DateInput, Dialog, Empty, Field, Notice, Select, Table, type Column } from '@plm/ui';
import type { ClientError } from '../../client/error.ts';
import { showCount, showDay } from '../../format.ts';
import { Link, useCall, useSession, useTitle } from '../../session.tsx';
import type { AdminKey } from '../../texts/admin.ts';
import type { TextKey } from '../../texts/de.ts';
import { Trouble, useAction } from '../parts/actions.tsx';
import { useReferences } from '../parts/references.ts';
import { Waiting } from '../problem.tsx';
import { useWords } from './words.ts';

type Event = Output<'auditList'>[number];
const KINDS = ['part', 'revision', 'ebom', 'baseline', 'design', 'design_revision', 'change', 'comment', 'file', 'view', 'config', 'user', 'role', 'area', 'token', 'webhook'] as const, PAGE = 100;
const time = (iso: string, locale: string) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
const nameIn = (v: unknown): string => { const o = typeof v === 'object' && v !== null ? v as Record<string, unknown> : {}; return ['number', 'name', 'displayName', 'title', 'key'].map(k => o[k]).find((x): x is string => typeof x === 'string') ?? ''; };

export function AuditPage() {
  const { client, locale, t } = useSession(), w = useWords(), people = useCall('config', 'people', { body: {} }).data, [actor, setActor] = useState<number | null>(null), [kind, setKind] = useState<string | null>(null), [from, setFrom] = useState<string | null>(null), [to, setTo] = useState<string | null>(null), [open, setOpen] = useState<Event | null>(null);
  useTitle(w('nav.audit'));
  const filter = { ...(actor !== null && { actorId: actor }), ...(kind !== null && { objectType: kind }), ...(from && { from }), ...(to && { to }) };
  const list = useInfiniteQuery({ queryKey: ['job', 'auditList', filter], initialPageParam: 0, queryFn: ({ pageParam, signal }) => client.call('auditList', { ...filter, limit: PAGE, ...(pageParam > 0 && { before: pageParam }), body: {} }, { signal }), getNextPageParam: last => last.length === PAGE ? last.at(-1)!.id : undefined });
  const rows = useMemo(() => list.data?.pages.flat() ?? [], [list.data]);
  const columns = useMemo((): Column<Event>[] => {
    const title = (e: Event) => t(`history.${e.objectType}.${e.action}` as TextKey) ?? t(`history.${e.action}` as TextKey) ?? e.action;
    return [{ key: 'at', title: w('audit.when'), width: 170, render: e => <time dateTime={e.at}>{showDay(e.at, locale)}, {time(e.at, locale)}</time> }, { key: 'who', title: w('audit.who'), width: 160, render: e => <span className="cut">{e.actorId === null ? w('audit.system') : people?.find(p => p.id === e.actorId)?.name ?? '…'}</span> },
      { key: 'kind', title: w('audit.kind'), width: 130, render: e => w(`audit.${e.objectType}` as AdminKey) ?? e.objectType }, { key: 'what', title: w('audit.what'), width: 220, grow: 1, render: e => <span className="cut">{title(e)}</span> },
      { key: 'object', title: w('audit.object'), width: 200, grow: 1, render: e => e.hidden ? <Badge>{w('audit.hidden')}</Badge> : <span className="cut">{nameIn(e.after) || nameIn(e.before) || (e.partId !== undefined ? <PartName id={e.partId} /> : <span className="dim">{e.objectId}</span>)}{e.note && <span className="dim"> „{e.note}“</span>}</span> }];
  }, [w, t, locale, people]);
  return <div className="column"><div className="top"><div className="grow"><h1>{w('nav.audit')}</h1><p className="dim">{w('audit.hint')}</p></div></div><Seal />
    <div className="inset row wrap auditfilter"><Field label={w('audit.who')}><Select clearable options={(people ?? []).map(p => ({ value: p.id, label: p.name }))} value={actor} onChange={setActor} /></Field><Field label={w('audit.kind')}><Select clearable options={KINDS.map(k => ({ value: k as string, label: w(`audit.${k}`) }))} value={kind} onChange={setKind} /></Field>
      <Field label={w('audit.from')}><DateInput label={w('audit.from')} value={from} onChange={setFrom} /></Field><Field label={w('audit.to')}><DateInput label={w('audit.to')} value={to} onChange={setTo} /></Field></div>
    {!list.data ? <Waiting error={list.error as ClientError | null} retry={list.refetch} /> : !rows.length ? <Empty icon="find" title={w('audit.none')} /> : <><Table label={w('nav.audit')} count={rows.length} row={i => rows[i]} rowKey={i => rows[i]?.id} columns={columns} onOpen={i => { if (rows[i]) setOpen(rows[i]); }} clickOpens />
      {list.hasNextPage && <div className="inset"><Button busy={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>{w('audit.more')}</Button></div>}</>}
    {open && <Dialog open onClose={() => setOpen(null)} title={w('audit.entry', { n: open.id })} footer={<Button kind="main" onClick={() => setOpen(null)}>{w('audit.close')}</Button>}><div className="stack">{open.hidden ? <Notice kind="calm">{w('audit.hiddenHint')}</Notice> : <>{open.partId !== undefined && <p><Link to={['bauteile', String(open.partId)]}><PartName id={open.partId} /></Link></p>}{(['before', 'after'] as const).map(k => open[k] !== undefined && <section key={k} className="stack"><h3>{w(`audit.${k}`)}</h3><pre className="code auditvalue" role="region" tabIndex={0} aria-label={w(`audit.${k}`)}>{JSON.stringify(open[k], null, 2).slice(0, 20_000)}</pre></section>)}</>}{!open.hidden && open.before === undefined && open.after === undefined && <p className="dim">{w('audit.noValues')}</p>}</div></Dialog>}</div>;
}

/** Nummer und Name eines Teils, wenn der Eintrag selbst keinen nennt. Ein gelöschtes Teil bleibt ohne. */
function PartName({ id }: { id: number }) {
  const references = useReferences(), name = useQuery({ queryKey: ['part', 'auditName', id], queryFn: () => references.name('part', id).catch(() => null), staleTime: 60_000 }).data;
  return <>{name === undefined ? '…' : name ?? <span className="dim">{id}</span>}</>;
}

function Seal() {
  const { client, locale } = useSession(), w = useWords(), [found, setFound] = useState<Output<'auditCheck'> | null>(null), { run, busy, error } = useAction(), n = (v: number) => showCount(v, locale);
  return <div className="inset stack"><div className="row wrap"><Button icon="check" busy={busy} onClick={() => { void run(async () => { setFound(null); setFound(await client.call('auditCheck', { body: {} })); }); }}>{w('audit.check')}</Button><span className="dim">{w('audit.checkHint')}</span></div><Trouble error={error} />
    <div role="status">{found && (found.ok ? <Notice kind="good">{w('audit.fine', { n: n(found.checkedEvents), open: n(found.unsealed ?? 0) })}{found.sealedAt && ` ${w('audit.sealed', { when: `${showDay(found.sealedAt, locale)}, ${time(found.sealedAt, locale)}` })}`}{found.seal && <p className="sealtext">{w('audit.seal')} <code>{found.seal}</code></p>}</Notice> : <Notice kind="bad">{w('audit.broken', { id: n(found.firstBroken ?? 0) })}</Notice>)}</div></div>;
}
