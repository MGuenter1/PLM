// Abgleich zwischen Design-BOM und EBOM über das ganze Produkt. Links die Liste, rechts der Vorschlag zur gewählten Zeile.
import { useMemo, useState } from 'react';
import type { Alignment, AlignmentRow, Config, PartRow } from '@plm/contracts';
import { displayValue, type Locale } from '@plm/core/naming';
import { Button, Checkbox, Dialog, Empty, Field, LongText, Notice, Table, useToasts, type Column } from '@plm/ui';
import { useSession } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { placesOf } from './forest.ts';
import { useWords, type Words } from './words.ts';
import { useWorkspace } from './workspace.ts';
import type { ClientError } from '../../client/error.ts';

export interface Entry { item: Alignment; row: AlignmentRow }
type ListRow = { head: string } | { key: string; entry?: Entry; /** Referenzgeometrie */ ignored?: { item: Alignment; path: string[]; name: string } };
export const entryKey = (item: Alignment, row: AlignmentRow) => `${item.revisionId}|${row.rowId}`;
const isOpen = ({ row }: Entry) => row.deviation !== 'none' && (!row.exception || row.exception.stale);
const nameOf = (p: PartRow | undefined, hidden: string) => p ? p.hidden ? hidden : p.name : '';

export function useEntries(items: readonly Alignment[] | undefined): { open: Entry[]; known: Entry[] } {
  return useMemo(() => { const all = (items ?? []).flatMap(item => item.rows.map(row => ({ item, row }))); return { open: all.filter(isOpen), known: all.filter(e => !isOpen(e)) }; }, [items]);
}
/** Was der Vorschlag tut, in einem Satz */
export function proposalText(w: Words, config: Config, locale: Locale, { row }: Entry, hidden: string): string {
  const [op] = row.proposal, n = (v: number | null | undefined) => v == null ? w('ebom.asRequired') : displayValue(config, undefined, v, locale), pos = row.findNo ?? '';
  if (!op) return row.model ? w('align.noPart', { name: row.model.name }) : w('align.noProposal');
  if (op.op === 'add') return op.asRequired ? w('align.addAsRequired') : w('align.add', { n: n(op.quantity) });
  if (op.op === 'remove') return w('align.remove', { pos });
  if (op.op === 'update' && op.partId) return w('align.swap', { pos, old: nameOf(row.ebomPart, hidden), new: nameOf(row.designPart, hidden) });
  if (op.op === 'update' && op.geometryExpected === false) return w('align.noGeometry', { pos });
  return op.op === 'update' ? w('align.setQuantity', { pos, a: n(row.ebomQuantity), b: n(op.quantity) }) : '';
}

export function AlignPane({ error, retry }: { error: ClientError | null; retry: () => unknown }) {
  const { config, locale, t } = useSession(), w = useWords(), ws = useWorkspace(), { alignment, selection, scene, tree } = ws, { open, known } = useEntries(alignment?.items), [review, setReview] = useState(false), toasts = useToasts();
  const list = useMemo((): ListRow[] => {
    const entry = (e: Entry): ListRow => ({ key: entryKey(e.item, e.row), entry: e }), ignored = (alignment?.items ?? []).flatMap(item => item.ignored.map((g): ListRow => ({ key: `${item.revisionId}|${g.positionPath.join('/')}`, ignored: { item, path: g.positionPath, name: g.name } })));
    return [...(open.length ? [{ head: w('align.open') }, ...open.map(entry)] : []), ...(known.length || ignored.length ? [{ head: w('align.known') }, ...known.map(entry), ...ignored] : [])];
  }, [alignment, open, known, w]);
  const hidden = t('parts.hidden'), n = (v: number | null | undefined) => v == null ? w('ebom.asRequired') : displayValue(config, undefined, v, locale);
  const columns = useMemo((): Column<ListRow>[] => [
    { key: 'name', title: w('align.what'), width: 190, grow: 1, render: r => 'head' in r ? <strong>{r.head}</strong> : r.ignored ? <Two title={r.ignored.name} hint={`${w('align.reference')} · ${nameOf(r.ignored.item.part, hidden)}`} tone="none" />
      : <Two title={nameOf(r.entry!.row.designPart ?? r.entry!.row.ebomPart, hidden) || (r.entry!.row.model?.name ?? '')} hint={`${w(r.entry!.row.deviation === 'none' ? 'align.none' : `align.${r.entry!.row.deviation}`)} · ${nameOf(r.entry!.item.part, hidden)}`} tone={isOpen(r.entry!) ? r.entry!.row.deviation : 'known'} /> },
    { key: 'count', title: w('align.direction'), width: 116, end: true, render: r => 'head' in r ? null : r.ignored ? <Two title="1" hint={w('align.onlyDesign')} /> : <Counts row={r.entry!.row} /> },
  ], [w, hidden, config, locale]);
  function Counts({ row }: { row: AlignmentRow }) {
    if (row.deviation === 'none') return <Two title={`${n(row.ebomQuantity)} ${row.unit ?? ''}`} hint={w('align.onlyEbom')} />;
    if (row.deviation === 'other_part' && row.designCount === row.ebomQuantity) return <Two title={n(row.designCount)} hint={w('align.otherPart')} />;
    const diff = row.ebomQuantity === null ? null : row.designCount - row.ebomQuantity;
    return <Two title={`${row.designCount} → ${row.lineUid ? n(row.ebomQuantity) : 0}`} hint={!row.lineUid ? w('align.missing') : row.deviation === 'only_ebom' ? w('align.onlyEbom') : diff === null ? '' : w(diff > 0 ? 'align.less' : 'align.more', { n: n(Math.abs(diff)) })} />;
  }
  if (ws.rule !== 'latest') return <Empty icon="compare" title={w('align.latestOnly')}><Button onClick={() => ws.openTab('abgleich')}>{w('align.toLatest')}</Button></Empty>;
  if (!alignment) return <Waiting error={error} retry={retry} />;
  const pick = (i: number) => {
    const r = list[i];
    if (!r || 'head' in r) return;
    const item = r.entry?.item ?? r.ignored!.item, places = scene ? placesOf(scene, item.part.id, { positionPaths: r.entry?.row.positionPaths ?? [r.ignored!.path] }) : [];
    // Zeile der EBOM dazu, damit die Auswahl beim Wechsel des Reiters stehen bleibt
    const { nodes: N, parts: P } = tree, part = r.entry?.row.ebomPart?.id, ebom = part === undefined ? -1 : N.part.findIndex((s, x) => P.id[s] === part && N.findNo[x] === r.entry!.row.findNo && (N.parent[x]! < 0 ? item.revisionId === tree.rootRevisionId : P.revisionId[N.part[N.parent[x]!]!] === item.revisionId));
    ws.select({ ebom, scene: places, row: r.key });
  };
  return <div className="sidepane">
    {open.length === 0 && list.length > 0 && <p className="strip">{w('align.cleanKnown')}</p>}
    {list.length === 0 ? <Empty icon="check" title={w('align.clean')}><p>{w(alignment.assemblies ? 'align.cleanHint' : 'align.noDesign')}</p></Empty>
      : <Table label={w('tab.abgleich')} count={list.length} row={i => list[i]} rowKey={i => { const r = list[i]!; return 'head' in r ? r.head : r.key; }} rowHeight={58} columns={columns} rowClass={r => 'head' in r ? 'grouphead' : ''} active={list.findIndex(r => 'key' in r && r.key === selection.row)} onActive={pick} />}
    <div className="panelfoot"><Button icon="undo" disabled={!toasts.last} title={toasts.last} onClick={() => void toasts.undo()}>{w('undo')}</Button><span className="grow" />{open.length > 0 && <Button kind="main" onClick={() => setReview(true)}>{open.length === 1 ? w('align.reviewOne') : w('align.review', { n: open.length })}</Button>}</div>
    {review && <ReviewDialog entries={open} close={() => setReview(false)} />}
  </div>;
}
const Two = ({ title, hint, tone }: { title: string; hint: string; tone?: string }) => <span className={`two ${tone ? `tone ${tone}` : ''}`}><span className="cut strong">{title}</span><small className="dim cut">{hint}</small></span>;

/** Vorschau aller Vorschläge auf einmal. So entsteht auch die erste EBOM aus einer Design-BOM. */
function ReviewDialog({ entries, close }: { entries: Entry[]; close: () => void }) {
  const { client, config, locale, t } = useSession(), w = useWords(), { edits, assembly, detail } = useWorkspace(), hidden = t('parts.hidden');
  const able = useMemo(() => entries.filter(e => e.row.proposal.length && e.item.part.state === 'in_work'), [entries]), [off, setOff] = useState<ReadonlySet<string>>(new Set()), chosen = able.filter(e => !off.has(entryKey(e.item, e.row)));
  const groups = useMemo(() => { const out = new Map<number, Entry[]>(); for (const e of entries) out.set(e.item.revisionId, [...out.get(e.item.revisionId) ?? [], e]); return [...out.values()]; }, [entries]);
  const may = assembly(-1).open || detail.part.may.includes('ebom.edit');
  const save = async () => {
    const items = groups.flatMap(g => { const rowIds = g.filter(e => chosen.includes(e)).map(e => e.row.rowId); return rowIds.length ? [{ revisionId: g[0]!.item.revisionId, version: g[0]!.item.version, rowIds }] : []; });
    if (await edits.run(w('align.appliedAll', { n: chosen.length }), () => client.call('alignmentTreeApply', { id: detail.revision.id, body: { items } }), edits.back)) close();
  };
  return <Dialog open size="wide" onClose={close} title={w('align.reviewTitle')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!chosen.length || !may} busy={edits.busy} onClick={() => void save()}>{w('align.applyAll', { n: chosen.length })}</Button></>}>
    <p className="dim">{w('align.reviewHint')}</p>
    {groups.map(g => <section key={g[0]!.item.revisionId} className="reviewgroup"><h3>{g[0]!.item.part.hidden ? hidden : `${g[0]!.item.part.number} ${g[0]!.item.part.name}`}</h3>{g[0]!.item.part.state !== 'in_work' && <Notice kind="calm">{w('align.locked')}</Notice>}
      <ul>{g.slice(0, 300).map(e => { const key = entryKey(e.item, e.row); return <li key={key}><Checkbox checked={chosen.includes(e)} disabled={!able.includes(e)} onChange={on => setOff(old => { const next = new Set(old); if (on) next.delete(key); else next.add(key); return next; })}><span className="grow cut strong">{nameOf(e.row.designPart ?? e.row.ebomPart, hidden) || e.row.model?.name}</span><span className="dim">{proposalText(w, config, locale, e, hidden)}</span></Checkbox></li>; })}</ul>{g.length > 300 && <p className="dim">{w('align.moreRows', { n: g.length - 300 })}</p>}</section>)}
  </Dialog>;
}

/** Rechte Spalte zu einer Zeile des Abgleichs */
export function AlignDetail({ entry, all }: { entry: Entry; all: readonly Entry[] }) {
  const { client, config, locale, t } = useSession(), w = useWords(), { edits, detail, select, selection } = useWorkspace(), { item, row } = entry, [reason, setReason] = useState<string | null>(null), hidden = t('parts.hidden');
  const open = isOpen(entry), may = item.part.state === 'in_work' && detail.part.may.includes('ebom.edit'), name = nameOf(row.designPart ?? row.ebomPart, hidden) || row.model?.name || '', show = (v: number | null) => v === null ? '–' : displayValue(config, undefined, v, locale);
  const gone = () => select({ ...selection, row: undefined });
  const apply = async () => { if (await edits.run(w('align.applied', { name }), () => client.call('alignmentTreeApply', { id: detail.revision.id, body: { items: [{ revisionId: item.revisionId, version: item.version, rowIds: [row.rowId] }] } }), edits.back)) gone(); };
  const explain = async (text: string | null) => {
    const was = row.exception?.reason ?? null, set = (version: number, to: string | null) => client.call('alignmentException', { id: item.revisionId, body: { version, rowId: row.rowId, reason: to } });
    if (await edits.run(text === null ? w('align.reopened', { name }) : w('align.explained', { name }), () => set(item.version, text), r => () => set(r.version, was))) setReason(null);
  };
  // Wanderte eine Position im 3D-Modell in eine andere Baugruppe, steht sie hier als neu und dort als entfallen. Ein Umzug behält Alternativteile und Angaben.
  const twin = row.deviation === 'only_design' || row.deviation === 'only_ebom' ? all.find(e => isOpen(e) && e.item !== item && e.item.part.state === 'in_work' && e.row.deviation === (row.deviation === 'only_design' ? 'only_ebom' : 'only_design') && (e.row.designPart ?? e.row.ebomPart)?.id === (row.designPart ?? row.ebomPart)?.id) : undefined;
  const from = row.deviation === 'only_ebom' ? entry : twin, to = row.deviation === 'only_ebom' ? twin : entry;
  const relocate = async () => {
    if (!from || !to) return;
    const uid = from.row.lineUid!, add = to.row.proposal[0], quantity = add?.op === 'add' ? add.quantity : undefined;
    if (await edits.ebom(w('align.relocated', { name, to: nameOf(to.item.part, hidden) }), [{ revisionId: to.item.revisionId, version: to.item.version, ops: [{ op: 'move', lineUid: uid, fromRevisionId: from.item.revisionId, toRevisionId: to.item.revisionId }, { op: 'update', lineUid: uid, positionPaths: to.row.positionPaths, ...(quantity !== undefined && { quantity }) }] }, { revisionId: from.item.revisionId, version: from.item.version, ops: [] }])) gone();
  };
  return <>
    {row.deviation !== 'none' && <div className="tilepair"><div><strong className="num">{row.designCount}</strong><span className="dim">{w('align.inModel')}</span></div><div><strong className="num">{row.lineUid ? show(row.ebomQuantity) : 0}</strong><span className="dim">{w('align.inEbom')}</span></div></div>}
    {open ? <div className="proposal"><p className="strong">{row.proposal.length ? w('align.proposal', { text: proposalText(w, config, locale, entry, hidden) }) : proposalText(w, config, locale, entry, hidden)}</p>
      {row.exception?.stale && <Notice kind="calm">{w('align.stale', { reason: row.exception.reason })}</Notice>}
      {!may ? <p className="dim">{w(item.part.state === 'in_work' ? 'align.forbidden' : 'align.locked')}</p> : reason === null ? <>
        {twin && <Button kind="main" busy={edits.busy} onClick={() => void relocate()}>{w('align.relocate', { to: nameOf(to!.item.part, hidden) })}</Button>}
        {row.proposal.length > 0 && <Button kind={twin ? undefined : 'main'} busy={edits.busy} onClick={() => void apply()}>{w('align.apply')}</Button>}
        <Button onClick={() => setReason(row.exception?.reason ?? '')}>{w('align.keep')}</Button></>
        : <form className="formgrid" onSubmit={e => { e.preventDefault(); void explain(reason); }}><Field label={w('align.reason')} hint={w('align.reasonHint')}><LongText value={reason} onChange={setReason} maxLength={500} /></Field><div className="row"><Button kind="main" type="submit" disabled={reason.trim().length < 3} busy={edits.busy}>{w('align.keepSave')}</Button><Button onClick={() => setReason(null)}>{w('cancel')}</Button></div></form>}
    </div> : row.exception ? <div className="proposal calm"><p className="strong">{w('align.because')}</p><p>{row.exception.reason}</p>{may && <Button busy={edits.busy} onClick={() => void explain(null)}>{w('align.reopen')}</Button>}</div> : <p className="dim">{w('align.noneHint')}</p>}
  </>;
}
