// Einfache Ansicht der Stückliste. AP10 ersetzt sie durch die dreigeteilte Ansicht mit Design-BOM und 3D.
import { useMemo, useState } from 'react';
import type { EbomTree } from '@plm/contracts';
import { displayValue } from '@plm/core/naming';
import { Button, Empty, Icon, State, VirtualRows } from '@plm/ui';
import { showCount } from '../../format.ts';
import { Link, useCall, useSession } from '../../session.tsx';
import { Waiting } from '../problem.tsx';

const RULES = ['latest', 'released', 'as_released'] as const;

function Chooser() {
  const { t } = useSession(), found = useCall('part', 'partsQuery', { body: { filters: [{ key: '$class', op: 'in', values: ['baugruppe'] }], sort: [], columns: [], facets: [], offset: 0, limit: 200 } });
  if (!found.data) return <Waiting error={found.error} retry={found.refetch} />;
  return <div className="column"><div className="top"><h1>{t('tree.choose')}</h1></div><VirtualRows count={found.data.rows.length} height={38} label={t('tree.choose')}>{i => { const r = found.data.rows[i]!; return <div className="line" style={{ gridTemplateColumns: '84px 1fr 44px' }}><Link className="num whole" to={['struktur', String(r.id)]}>{r.number}</Link><span className="cut strong">{r.name}</span><span>{r.revision}</span></div>; }}</VirtualRows></div>;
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
  if (!part.data || !tree.data) return <Waiting error={part.error ?? tree.error} retry={part.error ? part.refetch : tree.refetch} />;
  const { parts: P, nodes: N } = tree.data, hidden = new Set(P.hidden), grid = { gridTemplateColumns: '58px minmax(260px, 1fr) 44px 124px 110px 90px' };
  const toggle = (node: number) => setOpen(old => { const next = new Set(old); if (!next.delete(node)) next.add(node); return next; });
  return (
    <div className="column">
      <div className="top"><div className="grow"><p className="dim row"><span className="num">{part.data.part.number}</span><span>{t('sheet.revision', { code: part.data.revision.code })}</span><span>{t('tree.lines', { n: showCount(N.part.length, locale) })}</span></p><h1>{part.data.revision.name}</h1></div>
        <div className="row" role="group" aria-label={t('tree.rule')}>{RULES.map(r => <Button key={r} small aria-pressed={r === rule} onClick={() => router.go({ path: ['struktur', String(id)], query: r === 'latest' ? {} : { ansicht: r } })}>{t(`tree.${r}`)}</Button>)}</div></div>
      {rows.length === 0 ? <Empty title={t('tree.none')} /> : <VirtualRows count={rows.length} height={38} label={t('tree.title')} head={<div className="line head" role="row" style={grid}>{[t('tree.position'), t('parts.name'), t('parts.revision'), t('parts.state')].map(text => <span key={text} role="columnheader">{text}</span>)}<span role="columnheader" className="right">{t('tree.quantity')}</span><span /></div>}>
        {i => { const { node, level, more } = rows[i]!, slot = N.part[node]!, off = hidden.has(slot), quantity = N.quantity[node]; return <div className="line" style={grid} aria-level={level}>
          <span className="num dim">{N.findNo[node]}</span>
          <span className="row" style={{ paddingLeft: (level - 1) * 20 }}>{more ? <button type="button" className={`fold ${open.has(node) ? 'open' : ''}`} aria-expanded={open.has(node)} aria-label={`${t(open.has(node) ? 'tree.collapse' : 'tree.expand')}: ${P.name[slot]}`} onClick={() => toggle(node)}><Icon name="open" /></button> : <span className="fold" />}<span className="num dim">{P.number[slot]}</span><span className={`cut ${off ? 'dim' : 'strong'}`}>{off ? t('parts.hidden') : P.name[slot]}</span></span>
          <span>{P.revision[slot]}</span><span>{!off && <State state={P.state[slot]!}>{states.get(P.state[slot]!)}</State>}</span><span className="right num">{quantity == null ? '–' : displayValue(config, undefined, quantity, locale)} {N.unit[node]}</span>
          <span className="right">{!off && <Link to={['bauteile', String(P.id[slot])]} query={rule === 'latest' ? {} : { rev: String(P.revisionId[slot]) }}>{t('tree.sheet')}</Link>}</span>
        </div>; }}
      </VirtualRows>}
    </div>
  );
}
