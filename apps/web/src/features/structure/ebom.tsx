// EBOM: Baum mit Mengen. Bearbeiten in der Zeile, mit der Maus ziehen oder mit Alt und Pfeiltasten, aus Excel einfügen.
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ClipboardEvent, type KeyboardEvent } from 'react';
import type { EbomLine, PartRow } from '@plm/contracts';
import { displayValue } from '@plm/core/naming';
import { Button, Dialog, Empty, Field, IconButton, Menu, Notice, NumberInput, Table, type Column, type Zone } from '@plm/ui';
import { useCall, useSession } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import type { Rows } from './forest.ts';
import { reorder } from './lines.ts';
import { ComingExport } from './export.ts';
import { PasteDialog } from './paste.tsx';
import { PartPicker } from './pickers.tsx';
import { TotalsDialog } from './totals.tsx';
import type { Tree } from './page.tsx';
import { useWords } from './words.ts';
import { useWorkspace, type Assembly } from './workspace.ts';

/** Positionen einer Baugruppe mit allem, was zum Bearbeiten nötig ist */
export function useLines(assembly: Assembly | undefined, rule: string) { return useCall('part', 'ebomLines', { id: assembly?.revisionId ?? 0, rule, body: {} }, { enabled: assembly !== undefined }); }

export function EbomPane({ rows, tree: folding }: { rows: Rows; tree: Tree }) {
  const { client, config, locale, router, t } = useSession(), w = useWords(), ws = useWorkspace(), { tree, selection, edits, alignment } = ws, { nodes: N, parts: P } = tree;
  const [editing, setEditing] = useState<number | null>(null), [dialog, setDialog] = useState<'add' | 'paste' | 'totals' | 'export' | null>(null), [pasted, setPasted] = useState('');
  const hidden = useMemo(() => new Set(P.hidden), [P]), name = useCallback((n: number) => hidden.has(N.part[n]!) ? t('parts.hidden') : P.name[N.part[n]!]!, [hidden, N, P, t]);
  // Wohin Neues kommt: in die gewählte Baugruppe, sonst dorthin, wo die gewählte Zeile steht
  const isAssembly = (n: number) => n >= 0 && N.parent[n + 1] === n, target = ws.assembly(selection.ebom < 0 ? -1 : isAssembly(selection.ebom) ? selection.ebom : N.parent[selection.ebom]!);
  const freshLines = (a: Assembly) => client.call('ebomLines', { id: a.revisionId, body: {} });

  // Es gilt der Stand, den die Person beim Öffnen des Felds gesehen hat. Sonst überschriebe sie still, was jemand inzwischen eingetragen hat.
  const begun = useRef<{ assembly: Assembly; lineId: number; seen: number | null; lines: ReturnType<typeof freshLines> } | null>(null);
  const edit = (n: number) => { const a = ws.assembly(N.parent[n]!), lines = freshLines(a); lines.catch(() => {}); begun.current = { assembly: a, lineId: N.lineId[n]!, seen: N.quantity[n]!, lines }; setEditing(n); };
  // Ein frischer Baum kann anders zählen: das offene Feld bleibt an seiner Position
  useEffect(() => { const b = begun.current; if (editing !== null && b && N.lineId[editing] !== b.lineId) { const at = N.lineId.indexOf(b.lineId); setEditing(at < 0 ? null : at); } }, [N]);
  const saveQuantity = async (n: number, quantity: number | null) => {
    setEditing(null);
    const b = begun.current;
    if (!b || quantity === null || quantity === b.seen) return;
    const a = b.assembly;
    try {
      const { version, lines } = await b.lines, line = lines.find(l => l.id === b.lineId);
      if (line && line.quantity !== b.seen) { edits.clash(w('ebom.clash', { name: name(n), n: line.quantity === null ? w('ebom.asRequired') : displayValue(config, undefined, line.quantity, locale) })); return; }
      if (line) await edits.ebom(w('ebom.quantitySet', { name: name(n), n: displayValue(config, undefined, quantity, locale) }), [{ revisionId: a.revisionId, version, ops: [{ op: 'update', lineUid: line.lineUid, quantity }] }]);
    } catch (e) { edits.failed(e); }
  };
  /** Verschiebt innerhalb einer Baugruppe oder in eine andere */
  const move = async (n: number, to: number, zone: Zone) => {
    const from = ws.assembly(N.parent[n]!), into = ws.assembly(zone === 'into' ? to : N.parent[to]!);
    try {
      const own = await freshLines(from), line = own.lines.find(l => l.id === N.lineId[n]);
      if (!line) return;
      if (into.revisionId === from.revisionId) {
        const order = own.lines.filter(l => l !== line), at = order.findIndex(l => l.id === N.lineId[to]), ops = reorder(own.lines.map(l => ({ uid: l.lineUid, findNo: l.findNo })), line.lineUid, zone === 'after' ? at + 1 : at);
        if (ops.length) await edits.ebom(w('ebom.moved', { name: name(n) }), [{ revisionId: from.revisionId, version: own.version, ops }]);
        return;
      }
      const there = await freshLines(into), numbers = there.lines.map(l => ({ uid: l.lineUid, findNo: l.findNo })), at = zone === 'into' ? numbers.length : there.lines.findIndex(l => l.id === N.lineId[to]) + (zone === 'after' ? 1 : 0), ops = reorder(numbers, line.lineUid, at), findNo = ops[0]?.op === 'update' ? ops[0].findNo : undefined;
      await edits.ebom(w('ebom.movedTo', { name: name(n), to: into.name }), [{ revisionId: into.revisionId, version: there.version, ops: [{ op: 'move', lineUid: line.lineUid, fromRevisionId: from.revisionId, toRevisionId: into.revisionId, ...(findNo && { findNo }) }, ...ops.slice(1)] }, { revisionId: from.revisionId, version: own.version, ops: [] }]);
    } catch (e) { edits.failed(e); }
  };
  const inside = (n: number, top: number) => { for (let i = n; i >= 0; i = N.parent[i]!) if (i === top) return true; return false; };
  const can = (i: number) => ws.assembly(N.parent[rows.node[i]!]!).open && !hidden.has(N.part[rows.node[i]!]!);
  const over = (a: number, b: number, zone: Zone) => { const from = rows.node[a]!, to = rows.node[b]!; return !inside(to, from) && (zone === 'into' ? isAssembly(to) && N.parent[from] !== to && ws.assembly(to).open : ws.assembly(N.parent[to]!).open); };
  const keys = (e: KeyboardEvent) => {
    if (e.target !== e.currentTarget.querySelector('.table') || selection.ebom < 0) return;
    const n = selection.ebom, i = rows.rowOf(n);
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown') && i >= 0 && can(i)) {
      e.preventDefault();
      const step = e.key === 'ArrowUp' ? -1 : 1;
      let to = i + step;
      while (to >= 0 && to < rows.count && rows.level[to]! > rows.level[i]!) to += step;
      if (to >= 0 && to < rows.count && rows.level[to] === rows.level[i]) void move(n, rows.node[to]!, step < 0 ? 'before' : 'after');
    }
    if (e.key === 'F2' && i >= 0 && can(i)) { e.preventDefault(); edit(n); }
  };
  const paste = (e: ClipboardEvent) => { if ((e.target as Element).closest('input, textarea') || !target.open) return; const text = e.clipboardData.getData('text/plain'); if (text.trim()) { e.preventDefault(); setPasted(text); setDialog('paste'); } };

  const open = useMemo(() => { const seen = new Map<number, boolean>(); return (n: number) => { const up = N.parent[n]!; let v = seen.get(up); if (v === undefined) seen.set(up, v = ws.assembly(up).open); return v && !hidden.has(N.part[n]!); }; }, [N, hidden, ws.assembly]);
  const columns = useMemo((): Column<number>[] => [
    { key: 'name', title: t('parts.name'), width: 200, grow: 1, render: n => <><span className="num dim">{N.findNo[n]}</span> <span className={hidden.has(N.part[n]!) ? 'dim' : 'strong'}>{name(n)}</span></> },
    { key: 'number', title: t('parts.number'), width: 58, render: n => <span className="num dim cut">{P.number[N.part[n]!]}</span> },
    { key: 'quantity', title: t('tree.quantity'), width: 86, end: true, render: n => editing === n ? <QuantityCell value={N.quantity[n]!} label={w('ebom.quantityOf', { name: name(n) })} done={v => void saveQuantity(n, v)} />
      : open(n) ? <button type="button" className="inline" tabIndex={-1} title={w('ebom.quantityHint')} onClick={() => edit(n)}>{N.quantity[n] == null ? w('ebom.asRequired') : displayValue(config, undefined, N.quantity[n]!, locale)} {N.unit[n]}</button>
        : <span>{N.quantity[n] == null ? w('ebom.asRequired') : displayValue(config, undefined, N.quantity[n]!, locale)} {N.unit[n]}</span> },
  ], [N, P, hidden, name, open, editing, config, locale, t, w]);
  const at = rows.rowOf(selection.ebom), proposals = alignment?.items.some(i => i.rows.some(r => r.proposal.length));
  return <div className="sidepane" onKeyDown={keys} onPaste={paste}>
    <div className="paneltools">
      {target.open ? <Button small icon="plus" onClick={() => setDialog('add')}>{w('ebom.add')}</Button> : <span className="dim cut" title={w('ebom.lockedHint')}>{w(ws.rule === 'latest' ? 'ebom.locked' : 'ebom.oldView')}</span>}
      <span className="grow" />
      <IconButton small icon="down" name={w('open.all')} onClick={() => folding.all(true)} /><IconButton small icon="up" name={w('open.none')} onClick={() => folding.all(false)} />
      <Menu small end items={[
        { key: 'paste', label: w('ebom.paste'), icon: 'copy', disabled: !target.open, run: () => { setPasted(''); setDialog('paste'); } },
        { key: 'renumber', label: w('ebom.renumber', { name: target.name }), icon: 'columns', disabled: !target.open, run: () => void freshLines(target).then(({ version }) => edits.ebom(w('ebom.renumbered'), [{ revisionId: target.revisionId, version, ops: [{ op: 'renumber', start: 10, step: 10 }] }]), edits.failed) },
        { key: 'import', label: w('io.import'), icon: 'upload', disabled: !target.open, run: () => router.go({ path: ['struktur', 'einlesen'], query: { teil: String(target.partId), rev: String(target.revisionId) } }) },
        null, { key: 'export', label: w('io.export'), icon: 'download', disabled: !N.part.length, run: () => setDialog('export') }, { key: 'totals', label: w('totals.title'), icon: 'info', run: () => setDialog('totals') }]} />
    </div>
    {N.part.length === 0 ? <Empty icon="section" title={t('tree.none')}>{proposals && target.open ? <><p>{w('ebom.deriveHint')}</p><Button kind="main" onClick={() => ws.openTab('abgleich')}>{w('ebom.derive')}</Button></> : target.open && <p>{w('ebom.emptyHint')}</p>}</Empty>
      : rows.count === 0 ? <Empty icon="find" title={w('filter.none')} />
        : <Table label={t('tree.title')} count={rows.count} row={i => rows.node[i]} rowKey={i => rows.node[i]} rowHeight={34} columns={columns} active={at} onActive={i => ws.pickLine(rows.node[i]!)} onOpen={i => { const n = rows.node[i]!; if (open(n)) edit(n); else if (rows.fold[i]) folding.toggle(n); }}
          tree={{ column: 'name', level: i => rows.level[i]!, open: i => rows.fold[i] ? rows.fold[i] === 2 : undefined, toggle: i => folding.toggle(rows.node[i]!) }} move={{ can, over, drop: (a, b, zone) => void move(rows.node[a]!, rows.node[b]!, zone) }} />}
    {dialog === 'add' && <AddDialog assembly={target} close={() => setDialog(null)} />}
    {dialog === 'paste' && <PasteDialog assembly={target} text={pasted} close={() => setDialog(null)} />}
    {dialog === 'export' && <Suspense fallback={null}><ComingExport kind="ebom" name={target.name} what={{ kind: 'ebom', revisionId: target.revisionId, rule: ws.rule }} close={() => setDialog(null)} /></Suspense>}
    {dialog === 'totals' && <TotalsDialog close={() => setDialog(null)} />}
  </div>;
}

/** Eingabe speichert, Esc verwirft, Verlassen speichert ebenfalls */
function QuantityCell({ value, label, done }: { value: number | null; label: string; done: (v: number | null) => void }) {
  const [now, setNow] = useState(value), [bad, setBad] = useState(false), over = useRef(false), end = (v: number | null) => { if (!over.current) { over.current = true; done(v); } }, finish = (v: number | null, e: { currentTarget: HTMLElement }) => { const table = e.currentTarget.closest<HTMLElement>('.table'); end(bad || (v !== null && v <= 0) ? value : v); table?.focus({ preventScroll: true }); };
  return <span className="cellinput" ref={el => { if (el && !el.contains(document.activeElement)) { const input = el.querySelector('input'); input?.focus(); input?.select(); } }} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); finish(now, e); } if (e.key === 'Escape') { e.stopPropagation(); finish(value, e); } }} onBlur={() => end(bad || (now !== null && now <= 0) ? value : now)}><NumberInput small label={label} value={value} onChange={setNow} onInvalid={setBad} /></span>;
}

function AddDialog({ assembly, close }: { assembly: Assembly; close: () => void }) {
  const w = useWords(), { t } = useSession(), { edits } = useWorkspace(), lines = useLines(assembly, 'latest'), [part, setPart] = useState<PartRow | null>(null), [quantity, setQuantity] = useState<number | null>(1), [bad, setBad] = useState(false);
  const twin = part && lines.data?.lines.find((l: EbomLine) => l.part.id === part.id), ready = part && lines.data && !bad && (quantity === null || quantity > 0);
  const save = async () => { if (!ready) return; if (await edits.ebom(w('ebom.added', { name: part.name }), [{ revisionId: assembly.revisionId, version: lines.data!.version, ops: [{ op: 'add', partId: part.id, ...(quantity === null ? { asRequired: true } : { quantity }) }] }])) close(); };
  useEffect(() => { document.querySelector<HTMLElement>('dialog[open] .pick')?.click(); }, []);
  return <Dialog open onClose={close} title={w('ebom.addTo', { name: assembly.name })} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!ready} busy={edits.busy} onClick={() => void save()}>{w('ebom.add')}</Button></>}>
    <form className="formgrid" onSubmit={e => { e.preventDefault(); void save(); }}>
      {lines.error && <Waiting error={lines.error} retry={lines.refetch} />}
      <PartPicker label={w('part')} placeholder={w('part.find')} value={part} onPick={setPart} except={assembly.partId} />
      <Field label={t('tree.quantity')}><NumberInput value={quantity} onChange={setQuantity} onInvalid={setBad} placeholder={w('ebom.asRequired')} /></Field>
      <p className="dim">{w('ebom.addHint')}</p>{twin && <Notice>{w('ebom.twin', { pos: twin.findNo })}</Notice>}
    </form>
  </Dialog>;
}
