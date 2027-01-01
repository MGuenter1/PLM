// Design-BOM: jede Zeile ist ein verbautes Exemplar. Bearbeiten von Hand, Referenzgeometrie kennzeichnen, neue 3D-Datei einlesen.
import { useMemo, useState } from 'react';
import type { Design, DesignRow } from '@plm/contracts';
import { Badge, Button, Dialog, Empty, IconButton, Menu, Table, TextInput, type Column, type Zone } from '@plm/ui';
import { useCall, useSession } from '../../session.tsx';
import type { Rows } from './forest.ts';
import type { Tree } from './page.tsx';
import { UploadDialog } from './import.tsx';
import { DesignPicker } from './pickers.tsx';
import { useWords } from './words.ts';
import { useWorkspace } from './workspace.ts';

export const useDesign = (id: number | undefined) => useCall('part', 'designGet', { id: id ?? 0, body: {} }, { enabled: id !== undefined });
export const stateOf = (d: Design) => d.revisions.find(r => r.id === d.latestRevisionId)!;
/** Darf man die Positionen dieses Modells jetzt ändern? Sonst der Grund. */
export function useDesignLock(): (d: Design) => string {
  const { config } = useSession(), w = useWords(), { rule } = useWorkspace();
  return d => rule !== 'latest' ? w('ebom.oldView') : !d.may.includes('design.edit') ? w('design.forbidden') : stateOf(d).state !== 'in_work' ? w('design.locked') : d.reservedBy !== null && d.reservedBy !== config.me.id ? w('design.reserved') : '';
}

export function DesignPane({ rows, tree: folding }: { rows: Rows | undefined; tree: Tree }) {
  const { client, config, t } = useSession(), w = useWords(), ws = useWorkspace(), { scene, selection, edits, detail } = ws, N = scene?.nodes, [dialog, setDialog] = useState<'add' | 'upload' | null>(null), lockOf = useDesignLock();
  const chosen = selection.scene[0], isAssembly = (n: number) => N!.shape[n]! < 0 || N!.parent[n + 1] === n, target = !N ? undefined : chosen === undefined || chosen <= 0 ? 0 : isAssembly(chosen) ? chosen : N.parent[chosen]!;
  const design = useDesign(target === undefined ? undefined : N!.designId[target]), top = useDesign(N?.designId[0]), lock = design.data ? lockOf(design.data) : '…', references = useMemo(() => new Set(N?.reference), [N]);
  const columns = useMemo((): Column<number>[] => !N ? [] : [
    { key: 'name', title: t('parts.name'), width: 210, grow: 1, render: n => <span className={N.name[n] ? 'strong' : 'dim'}>{N.name[n] || t('parts.hidden')}</span> },
    { key: 'reference', title: w('design.note'), width: 86, end: true, render: n => references.has(n) ? <Badge>{w('design.reference')}</Badge> : N.partId[n] == null && N.name[n] && <Badge tone="info">{w('design.noPart')}</Badge> },
  ], [N, references, t, w]);

  const parentState = async (n: number) => { const d = await client.call('designGet', { id: N!.designId[N!.parent[n]!]!, body: {} }); return { id: d.latestRevisionId, version: stateOf(d).version }; };
  const siblings = (n: number) => { const up = N!.parent[n]!, out: number[] = []; for (let i = up + 1; i < N!.parent.length && N!.parent[i]! >= up; i++) if (N!.parent[i] === up) out.push(i); return out; };
  const inside = (n: number, above: number) => { for (let i = n; i > 0; i = N!.parent[i]!) if (i === above) return true; return false; };
  const move = async (n: number, to: number, zone: Zone) => {
    try {
      const from = await parentState(n), uid = N!.uid[n]!, text = w('ebom.moved', { name: N!.name[n]! });
      const into = zone === 'into' ? to : N!.parent[to]!;
      if (N!.designId[into] === N!.designId[N!.parent[n]!]) { const order = siblings(n).filter(x => x !== n), same = siblings(to).indexOf(to), at = order.indexOf(siblings(n)[same]!); await edits.design(text, from.id, from.version, [{ op: 'update', positionUid: uid, sort: zone === 'after' ? at + 1 : at }]); return; }
      const d = await client.call('designGet', { id: N!.designId[into]!, body: {} }), sort = zone === 'into' ? undefined : siblings(to).indexOf(to) + (zone === 'after' ? 1 : 0);
      // Im Raum bleibt das Teil, wo es ist, auch wenn die neue Baugruppe anders liegt
      await edits.design(text, from.id, from.version, [{ op: 'move', positionUid: uid, toDesignRevisionId: d.latestRevisionId, transform: relative(worldOf(N!, into), worldOf(N!, n)), ...(sort !== undefined && { sort }) }]);
    } catch (e) { edits.failed(e); }
  };
  const free = ws.rule === 'latest' && ws.mayDesign;
  const begin = async () => { const { part } = detail; await edits.run(w('design.begun'), () => client.call('designCreate', { body: { name: detail.revision.name, kind: 'assembly', areaId: part.areaId, partId: part.id } })); };
  const mine = top.data?.reservedBy === config.me.id;
  return <div className="sidepane">
    <div className="paneltools">
      {scene && free && <Button small icon="plus" disabled={lock !== ''} title={lock} onClick={() => setDialog('add')}>{w('ebom.add')}</Button>}
      {free && <Button small icon="upload" onClick={() => setDialog('upload')}>{w(scene ? 'design.newFile' : 'design.file')}</Button>}
      {!free && <span className="dim cut">{w(ws.rule === 'latest' ? 'design.forbidden' : 'ebom.oldView')}</span>}
      <span className="grow" />{scene && <><IconButton small icon="down" name={w('open.all')} onClick={() => folding.all(true)} /><IconButton small icon="up" name={w('open.none')} onClick={() => folding.all(false)} /></>}
      {top.data && free && <Menu small end items={[{ key: 'reserve', label: w(mine ? 'design.release' : 'design.reserve'), icon: 'edit', disabled: top.data.reservedBy !== null && !mine, run: () => void edits.run(w(mine ? 'design.released' : 'design.reservedNow'), () => client.call('designReserve', { id: top.data!.id, body: { reserve: !mine } }), () => () => client.call('designReserve', { id: top.data!.id, body: { reserve: mine } })) }]} />}
    </div>
    {top.data?.reservedBy != null && <p className="strip">{w(mine ? 'design.reservedByMe' : 'design.reserved')}</p>}
    {!scene || !rows ? <Empty icon="cube" title={w('design.none')}>{free && <><p>{w('design.noneHint')}</p><Button onClick={() => void begin()}>{w('design.begin')}</Button></>}</Empty>
      : rows.count === 0 ? <Empty icon="cube" title={w(N!.parent.length > 1 ? 'filter.none' : 'design.empty')} />
        : <Table label={w('tab.design')} count={rows.count} row={i => rows.node[i]} rowKey={i => rows.node[i]} rowHeight={34} columns={columns} active={chosen === undefined ? -1 : rows.rowOf(chosen)} onActive={i => ws.pickPlaces([rows.node[i]!])} onOpen={i => { if (rows.fold[i]) folding.toggle(rows.node[i]!); }}
          tree={{ column: 'name', level: i => rows.level[i]!, open: i => rows.fold[i] ? rows.fold[i] === 2 : undefined, toggle: i => folding.toggle(rows.node[i]!) }}
          {...(free && { move: { can: (i: number) => N!.name[rows.node[i]!] !== '', over: (a: number, b: number, zone: Zone) => !inside(rows.node[b]!, rows.node[a]!) && (zone !== 'into' || (isAssembly(rows.node[b]!) && N!.parent[rows.node[a]!] !== rows.node[b])), drop: (a: number, b: number, zone: Zone) => void move(rows.node[a]!, rows.node[b]!, zone) } })} />}
    {dialog === 'add' && design.data && <AddModel design={design.data} close={() => setDialog(null)} />}
    {dialog === 'upload' && <UploadDialog areaId={detail.part.areaId} {...(N ? { target: N.designId[0]! } : { partId: detail.part.id })} close={() => setDialog(null)} />}
  </div>;
}

function AddModel({ design, close }: { design: Design; close: () => void }) {
  const { client } = useSession(), w = useWords(), { edits } = useWorkspace(), [model, setModel] = useState<DesignRow | null>(null), [name, setName] = useState('');
  const save = async () => {
    try {
      const fresh = name.trim() && !model ? await client.call('designCreate', { body: { name: name.trim(), kind: 'assembly', areaId: design.areaId } }) : undefined, id = model?.id ?? fresh?.id;
      if (id && await edits.design(w('ebom.added', { name: model?.name ?? name.trim() }), design.latestRevisionId, stateOf(design).version, [{ op: 'add', designId: id }])) close();
    } catch (e) { edits.failed(e); }
  };
  return <Dialog open onClose={close} title={w('ebom.addTo', { name: design.name })} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!model && !name.trim()} busy={edits.busy} onClick={() => void save()}>{w('ebom.add')}</Button></>}>
    <div className="formgrid"><DesignPicker label={w('design.model')} placeholder={w('design.find')} value={model} onPick={setModel} except={design.id} /><p className="dim">{w('design.or')}</p><TextInput label={w('design.newGroup')} placeholder={w('design.newGroup')} value={name} disabled={model !== null} onChange={setName} /></div>
  </Dialog>;
}

// ---------- Lagen ----------
type Nodes = { parent: number[]; transform: number[] };
function compose(a: readonly number[], b: readonly number[]): number[] { const out: number[] = []; for (let r = 0; r < 3; r++) for (let c = 0; c < 4; c++) out.push(a[r * 4]! * b[c]! + a[r * 4 + 1]! * b[4 + c]! + a[r * 4 + 2]! * b[8 + c]! + (c === 3 ? a[r * 4 + 3]! : 0)); return out; }
export function worldOf(nodes: Nodes, node: number): number[] { const own = nodes.transform.slice(node * 12, node * 12 + 12); return nodes.parent[node]! < 0 ? own : compose(worldOf(nodes, nodes.parent[node]!), own); }
/** Lage von `b` gesehen aus `a`. Auch für gespiegelte oder skalierte Lagen richtig. */
export function relative(a: readonly number[], b: readonly number[]): number[] {
  const [m, n, o, x, p, q, r, y, s, t, u, z] = a as [number, number, number, number, number, number, number, number, number, number, number, number], det = m * (q * u - r * t) - n * (p * u - r * s) + o * (p * t - q * s), i = [q * u - r * t, o * t - n * u, n * r - o * q, r * s - p * u, m * u - o * s, o * p - m * r, p * t - q * s, n * s - m * t, m * q - n * p].map(v => v / det);
  const inverse = [0, 1, 2].flatMap(k => [i[k * 3]!, i[k * 3 + 1]!, i[k * 3 + 2]!, -(i[k * 3]! * x + i[k * 3 + 1]! * y + i[k * 3 + 2]! * z)]);
  return compose(inverse, b).map(v => Math.round(v * 1e9) / 1e9 + 0);
}
