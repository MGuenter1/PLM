// Kommentare an einer Stelle im 3D-Modell: Punkte im Bild, ein Klick öffnet das Gespräch, ein Werkzeug setzt neue.
// Der Punkt hängt am Einbauort und bleibt dort, auch wenn sich das Teil verschiebt. Gibt es den Ort nicht mehr, steht der Kommentar nur noch im Datenblatt.
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Output, Scene } from '@plm/contracts';
import type { Camera, Viewer } from '@plm/core/runtime';
import { Button, Dialog, LongText, useToasts } from '@plm/ui';
import { showSince } from '../../format.ts';
import { problemOf, useCall, useSession } from '../../session.tsx';
import { Trouble, useAction } from '../parts/actions.tsx';
import type { Detail } from '../parts/edit.ts';
import { findPath, pathOf, sceneForest } from './forest.ts';
import { useWords } from './words.ts';

type Comment = Output<'commentList'>[number];
type Spot = { node: number; point: [number, number, number]; camera: Camera };
const isCamera = (c: unknown): c is Camera => typeof c === 'object' && c !== null && ['position', 'target', 'up'].every(k => Array.isArray((c as Record<string, unknown>)[k]));

export function StageComments({ detail, scene, modelId, viewer, asked, onAsked }: { detail: Detail; scene: Scene | undefined; modelId: number | undefined; viewer: Viewer | null; /** Kommentar aus der Adresse */ asked: number | undefined; onAsked(id: number | null): void }) {
  const { client, label } = useSession(), w = useWords(), queries = useQueryClient(), toasts = useToasts(), id = detail.part.id, list = useCall('part', 'commentList', { id, body: {} }).data, [placing, setPlacing] = useState(false), [spot, setSpot] = useState<Spot | null>(null), [text, setText] = useState(''), { busy, error, run } = useAction();
  const may = detail.part.may.includes('comment') && detail.part.mergedInto === undefined, forest = useMemo(() => scene && sceneForest(scene), [scene]);
  const marks = useMemo(() => (list ?? []).filter(c => c.anchor && !c.resolvedAt).flatMap(c => { const node = !forest ? -1 : c.anchor!.path.length ? findPath(forest, c.anchor!.path.join('.')) : 0; return node < 0 ? [] : [{ id: c.id, node, point: c.anchor!.point as [number, number, number] }]; }), [list, forest]);
  const open = list?.find(c => c.id === asked && c.parentId === undefined);
  useEffect(() => { viewer?.markers(marks.map((m, i) => ({ ...m, label: w('comment.mark', { n: i + 1 }) }))); }, [viewer, marks, w]);
  useEffect(() => viewer?.on('marker', onAsked), [viewer, onAsked]);
  useEffect(() => { viewer?.placeMarker(placing); return placing ? () => viewer?.placeMarker(false) : undefined; }, [viewer, placing]);
  useEffect(() => viewer?.on('place', (node, point) => { setPlacing(false); setText(''); setSpot({ node, point, camera: viewer.camera() }); }), [viewer]);
  // Wer über einen Link kommt, sieht die Stelle so wie die Person, die geschrieben hat
  const view = open?.anchor?.camera, shown = open?.id;
  useEffect(() => { if (viewer && scene && shown !== undefined && isCamera(view)) viewer.setCamera(view, true); }, [viewer, scene, shown]);
  const refresh = () => queries.invalidateQueries({ queryKey: ['part', 'commentList'] });
  const create = () => run(async () => {
    await client.call('commentCreate', { id, body: { body: text.trim(), revisionId: detail.revision.id, anchor: { designRevisionId: modelId!, path: spot!.node > 0 ? pathOf(forest!, spot!.node).split('.') : [], point: [...spot!.point], camera: spot!.camera } } });
    await refresh(); setSpot(null); toasts.show({ text: w('comment.saved') });
  });
  if (!scene || (!may && !marks.length)) return null;
  return <>{may && <Button icon="edit" aria-pressed={placing} title={w('comment.hint')} onClick={() => setPlacing(!placing)}><span>{w('comment.place')}</span></Button>}{placing && <p className="pill stagehint" role="status">{w('comment.hint')}</p>}
    {spot && <Dialog open onClose={() => setSpot(null)} size="small" keep={!!text} title={w('comment.new', { name: scene.nodes.name[spot.node] ?? detail.revision.name })} footer={<><Button onClick={() => setSpot(null)}>{w('cancel')}</Button><Button kind="main" busy={busy} disabled={!text.trim()} onClick={() => { void create(); }}>{w('comment.send')}</Button></>}><div className="form"><LongText label={w('comment.text')} value={text} maxLength={5000} onChange={setText} /><Trouble error={error} /></div></Dialog>}
    {open && <Thread key={open.id} root={open} all={list!} may={may} close={() => onAsked(null)} act={async work => { try { await work(); await refresh(); } catch (e) { const p = problemOf(e); toasts.show({ tone: 'bad', text: p ? label(p.message) : w('failed') }); } }} />}</>;
}

function Thread({ root, all, may, close, act }: { root: Comment; all: Comment[]; may: boolean; close: () => void; act: (work: () => Promise<unknown>) => Promise<void> }) {
  const { client, locale } = useSession(), w = useWords(), people = useCall('config', 'people', { body: {} }).data, [text, setText] = useState(''), [busy, setBusy] = useState(false), id = root.partId;
  const go = async (work: () => Promise<unknown>, then: () => void) => { setBusy(true); await act(async () => { await work(); then(); }); setBusy(false); };
  return <Dialog open kind="sheet" onClose={close} keep={!!text} title={w('comment.thread')} footer={may && !root.resolvedAt ? <><Button busy={busy} onClick={() => { void go(() => client.call('commentResolve', { id: root.id, body: {} }), close); }}>{w('comment.resolve')}</Button><Button kind="main" busy={busy} disabled={!text.trim()} onClick={() => { void go(() => client.call('commentCreate', { id, body: { parentId: root.id, body: text.trim() } }), () => setText('')); }}>{w('comment.reply')}</Button></> : undefined}>
    <ul className="comments">{[root, ...all.filter(c => c.parentId === root.id)].map(c => <li key={c.id}><p><b>{people?.find(p => p.id === c.authorId)?.name ?? '…'}</b> <span className="dim">{showSince(c.createdAt, locale)}</span></p><p className="said">{c.body}</p></li>)}</ul>
    {may && !root.resolvedAt && <LongText label={w('comment.answer')} placeholder={w('comment.answer')} value={text} maxLength={5000} onChange={setText} />}</Dialog>;
}
