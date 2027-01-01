// Ohne Auswahl: eine Baugruppe suchen und öffnen
import { useEffect, useMemo, useState } from 'react';
import type { Output, PartRow } from '@plm/contracts';
import { Empty, State, Table, TextInput, type Column } from '@plm/ui';
import { Link, useCall, useSession, useTitle } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { UsageMark } from '../parts/mark.tsx';
import { useWords } from './words.ts';

export function Chooser() {
  const { config, label, look, router, t } = useSession(), w = useWords(), [typed, setTyped] = useState(''), [text, setText] = useState('');
  useEffect(() => { const wait = setTimeout(() => setText(typed), 150); return () => clearTimeout(wait); }, [typed]);
  const classes = useMemo(() => config.classes.filter(c => c.kind === 'assembly' && c.active && look.classes.has(c.key)).map(c => c.key), [config, look]);
  const found = useCall('part', 'partsQuery', { body: { ...(text && { text }), filters: [{ key: '$class', op: 'in', values: classes }], sort: [], columns: [], facets: [], offset: 0, limit: 200 } }, { placeholderData: (old: Output<'partsQuery'> | undefined) => old });
  useTitle(t('tree.title'));
  const columns = useMemo((): Column<PartRow>[] => [{ key: 'number', title: t('parts.number'), width: 74, render: r => <Link className="num" tabIndex={-1} to={['struktur', String(r.id)]}>{r.number}</Link> }, { key: 'name', title: t('parts.name'), width: 220, grow: 1, render: r => <span className="row"><span className="cut strong">{r.name}</span><UsageMark usage={r.usage} /></span> }, { key: 'revision', title: t('parts.revision'), width: 44, render: r => r.revision }, { key: 'state', title: t('parts.state'), width: 130, render: r => <State state={r.state}>{label(config.states.find(s => s.key === r.state)?.label)}</State> }], [config, label, t]);
  if (!found.data) return <Waiting error={found.error} retry={found.refetch} />;
  const { rows, total } = found.data;
  return <div className="column"><div className="top"><h1>{t('tree.choose')}</h1><div className="chooserfind"><TextInput type="search" label={w('choose.find')} placeholder={w('choose.find')} value={typed} onChange={setTyped} /></div>{total > rows.length && <p className="dim">{w('choose.first', { n: rows.length, all: total })}</p>}</div>
    {rows.length ? <Table label={t('tree.choose')} count={rows.length} row={i => rows[i]} columns={columns} clickOpens onOpen={i => router.go({ path: ['struktur', String(rows[i]!.id)], query: {} })} /> : <Empty icon="find" title={w('filter.none')} />}</div>;
}
