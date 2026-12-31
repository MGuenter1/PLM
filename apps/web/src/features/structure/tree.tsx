// Einfache Ansicht der Stückliste. AP10 ersetzt sie durch die dreigeteilte Ansicht mit Design-BOM und 3D.
import { useMemo, useState } from 'react';
import type { EbomTree, PartRow } from '@plm/contracts';
import { displayValue } from '@plm/core/naming';
import { Empty, Segments, State, Table, type Column } from '@plm/ui';
import { showCount } from '../../format.ts';
import { Link, useCall, useSession, useTitle } from '../../session.tsx';
import { Waiting } from '../problem.tsx';

const RULES = ['latest', 'released', 'as_released'] as const;

function Chooser() {
  const { router, t } = useSession(), found = useCall('part', 'partsQuery', { body: { filters: [{ key: '$class', op: 'in', values: ['baugruppe'] }], sort: [], columns: [], facets: [], offset: 0, limit: 200 } });
  useTitle(t('tree.title'));
  if (!found.data) return <Waiting error={found.error} retry={found.refetch} />;
  const rows = found.data.rows, columns: Column<PartRow>[] = [{ key: 'number', title: t('parts.number'), width: 74, render: r => <Link className="num" tabIndex={-1} to={['struktur', String(r.id)]}>{r.number}</Link> }, { key: 'name', title: t('parts.name'), width: 220, grow: 1, render: r => <span className="cut strong">{r.name}</span> }, { key: 'revision', title: t('parts.revision'), width: 44, render: r => r.revision }];
  return <div className="column"><div className="top"><h1>{t('tree.choose')}</h1></div><Table label={t('tree.choose')} count={rows.length} row={i => rows[i]} columns={columns} clickOpens onOpen={i => router.go({ path: ['struktur', String(rows[i]!.id)], query: {} })} /></div>;
}

/** Zeigt nur Zeilen, deren Oberzeilen alle aufgeklappt sind. Oberzeilen stehen immer vor ihren Unterzeilen. */
function visibleRows(tree: EbomTree, open: ReadonlySet<number>): { node: number; level: number; more: boolean }[] {
  const { parent } = tree.nodes, level = new Int16Array(parent.length), out: { node: number; level: number; more: boolean }[] = [];
  for (let n = 0; n < parent.length; n++) {
    const up = parent[n]!;
    level[n] = up < 0 ? 1 : level[up] && open.has(up) ? level[up]! + 1 : 0;
    if (level[n]) out.push({ node: n, level: level[n]!, more: parent[n + 1] === n });
  }
  return out;
}

export function TreePage({ id, rule: wanted }: { id: number | undefined; rule: string }) { return id === undefined ? <Chooser /> : <Tree id={id} rule={RULES.find(r => r === wanted) ?? 'latest'} />; }

function Tree({ id, rule }: { id: number; rule: (typeof RULES)[number] }) {
  const { config, label, locale, router, t } = useSession(), part = useCall('part', 'partGet', { id, ...(rule !== 'latest' && { rule: 'released' }), body: {} }), root = part.data?.revision.id;
  const tree = useCall('part', 'ebomTree', { id: root ?? 0, rule, body: {} }, { enabled: root !== undefined }), [open, setOpen] = useState<ReadonlySet<number>>(new Set());
  const rows = useMemo(() => tree.data ? visibleRows(tree.data, open) : [], [tree.data, open]), states = useMemo(() => new Map<string, string>(config.states.map(s => [s.key, label(s.label)])), [config, label]);
  useTitle(part.data && `${t('tree.title')} ${part.data.part.number}`);
  const columns = useMemo((): Column<number>[] => {
    if (!tree.data) return [];
    const { parts: P, nodes: N } = tree.data, hidden = new Set(P.hidden), slot = (n: number) => N.part[n]!;
    return [
      { key: 'position', title: t('tree.position'), width: 52, render: n => <span className="num dim">{N.findNo[n]}</span> },
      { key: 'name', title: t('parts.name'), width: 260, grow: 1, render: n => <><span className="num dim">{P.number[slot(n)]}</span> <span className={hidden.has(slot(n)) ? 'dim' : 'strong'}>{hidden.has(slot(n)) ? t('parts.hidden') : P.name[slot(n)]}</span></> },
      { key: 'revision', title: t('parts.revision'), width: 44, render: n => P.revision[slot(n)] }, { key: 'state', title: t('parts.state'), width: 124, render: n => !hidden.has(slot(n)) && <State state={P.state[slot(n)]!}>{states.get(P.state[slot(n)]!)}</State> },
      { key: 'quantity', title: t('tree.quantity'), width: 100, end: true, render: n => `${N.quantity[n] == null ? '–' : displayValue(config, undefined, N.quantity[n]!, locale)} ${N.unit[n]}` },
      { key: 'sheet', title: t('tree.sheet'), width: 84, end: true, render: n => !hidden.has(slot(n)) && <Link tabIndex={-1} to={['bauteile', String(P.id[slot(n)])]} query={rule === 'latest' ? {} : { rev: String(P.revisionId[slot(n)]) }}>{t('tree.sheet')}</Link> },
    ];
  }, [tree.data, states, config, locale, rule, t]);
  if (!part.data || !tree.data) return <Waiting error={part.error ?? tree.error} retry={part.error ? part.refetch : tree.refetch} />;
  const { parts: P, nodes: N } = tree.data, toggle = (i: number) => setOpen(old => { const next = new Set(old), { node } = rows[i]!; if (!next.delete(node)) next.add(node); return next; });
  const openSheet = (i: number) => { const s = N.part[rows[i]!.node]!; if (!P.hidden?.includes(s)) router.go({ path: ['bauteile', String(P.id[s])], query: rule === 'latest' ? {} : { rev: String(P.revisionId[s]) } }); };
  return (
    <div className="column">
      <div className="top"><div className="grow"><p className="dim row"><span className="num">{part.data.part.number}</span><span>{t('sheet.revision', { code: part.data.revision.code })}</span><span>{t('tree.lines', { n: showCount(N.part.length, locale) })}</span></p><h1>{part.data.revision.name}</h1></div>
        <Segments label={t('tree.rule')} value={rule} options={RULES.map(r => ({ value: r, label: t(`tree.${r}`) }))} onChange={r => router.go({ path: ['struktur', String(id)], query: r === 'latest' ? {} : { ansicht: r } })} /></div>
      {rows.length === 0 ? <Empty icon="cube" title={t('tree.none')} /> : <Table label={t('tree.title')} count={rows.length} row={i => rows[i]?.node} columns={columns} onOpen={openSheet} tree={{ column: 'name', level: i => rows[i]!.level, open: i => rows[i]!.more ? open.has(rows[i]!.node) : undefined, toggle }} />}
    </div>
  );
}
