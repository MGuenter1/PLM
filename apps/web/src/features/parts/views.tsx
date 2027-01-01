// Gespeicherte Ansichten der Liste: Filter, Spalten und Sortierung unter einem Namen, für sich oder für andere
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Output } from '@plm/contracts';
import { Badge, Button, Dialog, Field, IconButton, Popover, Segments, Select, TextInput, useToasts } from '@plm/ui';
import { editAreas, problemOf, useCall, useSession } from '../../session.tsx';
import { Trouble, useAction } from './actions.tsx';

type View = Output<'viewList'>[number];
/** Was eine Ansicht ausmacht. `ansicht` selbst gehört nicht dazu. */
const PARTS = ['filter', 'text', 'spalten', 'sort', 'mehr', 'in'] as const;
export const definitionOf = (query: Record<string, string>) => Object.fromEntries(PARTS.flatMap(k => query[k] ? [[k, query[k]]] : [])) as Record<string, string>;
const read = (view: View): Record<string, string> => definitionOf(typeof view.definition === 'object' && view.definition ? Object.fromEntries(Object.entries(view.definition).filter((e): e is [string, string] => typeof e[1] === 'string')) : {});
const equal = (a: Record<string, string>, b: Record<string, string>) => PARTS.every(k => (a[k] ?? '') === (b[k] ?? ''));

export function Views({ query, go }: { query: Record<string, string>; go: (query: Record<string, string>) => void }) {
  const { client, config, t } = useSession(), toasts = useToasts(), queries = useQueryClient(), list = useCall('config', 'viewList', { target: 'parts', body: {} }), [edit, setEdit] = useState<View | 'new' | null>(null), { run, error } = useAction();
  const views = list.data ?? [], current = views.find(v => String(v.id) === query['ansicht']), now = definitionOf(query), changed = !!current && !equal(read(current), now), refresh = () => queries.invalidateQueries({ queryKey: ['config', 'viewList'] });
  const save = (v: View) => run(async () => { await client.call('viewSave', { body: { id: v.id, version: v.version, name: v.name, target: 'parts', definition: now, shared: v.shared, ...(v.areaId && { areaId: v.areaId }) } }); await refresh(); toasts.show({ text: t('views.saved', { name: v.name }) }); });
  const remove = (v: View) => run(async () => { await client.call('viewDelete', { id: v.id, body: {} }); await refresh(); toasts.show({ text: t('views.deleted', { name: v.name }), undo: async () => { await client.call('viewSave', { body: { name: v.name, target: 'parts', definition: v.definition, shared: v.shared, ...(v.areaId && { areaId: v.areaId }) } }); await refresh(); } }); });
  return <><Popover end label={t('views.title')} button={f => <Button icon="save" {...f.trigger}><span className="cut viewname">{current ? current.name : t('views.title')}</span>{changed && <Badge>{t('views.changed')}</Badge>}</Button>}>{close => <div className="viewlist"><h2>{t('views.title')}</h2>
    {!views.length ? <p className="dim">{t('views.none')}</p> : <ul>{views.map(v => { const mine = v.ownerId === config.me.id; return <li key={v.id} className="row"><button type="button" className="entry grow" aria-pressed={v === current} onClick={() => { close(); go({ ...read(v), ansicht: String(v.id) }); }}><span className="cut grow">{v.name}</span>{v.shared !== 'private' && <small className="dim">{t(mine ? 'views.sharedByMe' : 'views.shared')}</small>}</button>{mine && <><IconButton small icon="edit" name={t('views.edit', { name: v.name })} onClick={() => { close(); setEdit(v); }} /><IconButton small icon="trash" name={t('views.delete', { name: v.name })} onClick={() => { void remove(v); }} /></>}</li>; })}</ul>}
    <Trouble error={error} /><div className="row">{changed && current.ownerId === config.me.id && <Button small kind="main" onClick={() => { close(); void save(current); }}>{t('views.update')}</Button>}<Button small icon="plus" onClick={() => { close(); setEdit('new'); }}>{t('views.add')}</Button></div></div>}</Popover>
    {edit && <ViewDialog view={edit === 'new' ? null : edit} definition={edit === 'new' ? now : read(edit)} close={() => setEdit(null)} done={async v => { await refresh(); toasts.show({ text: t('views.saved', { name: v.name }) }); if (edit === 'new') go({ ...query, ansicht: String(v.id) }); }} />}</>;
}
function ViewDialog({ view, definition, close, done }: { view: View | null; definition: Record<string, string>; close: () => void; done: (v: View) => Promise<void> }) {
  const session = useSession(), { client, label, t } = session, areas = editAreas(session), [name, setName] = useState(view?.name ?? ''), [shared, setShared] = useState<View['shared']>(view?.shared ?? 'private'), [areaId, setArea] = useState<number | null>(view?.areaId ?? areas[0]?.id ?? null), { busy, error, run } = useAction(), wrong = problemOf(error)?.fields?.find(f => f.path === 'name');
  const save = () => run(async () => { const v = await client.call('viewSave', { body: { ...(view && { id: view.id, version: view.version }), name: name.trim(), target: 'parts', definition, shared, ...(shared === 'area' && areaId !== null && { areaId }) } }); close(); await done(v); });
  return <Dialog open onClose={close} size="small" keep title={view ? t('views.edit', { name: view.name }) : t('views.add')} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="main" busy={busy} disabled={!name.trim()} onClick={() => { void save(); }}>{t('views.save')}</Button></>}>
    <form className="form" onSubmit={e => { e.preventDefault(); if (name.trim()) void save(); }}><Field label={t('views.name')} required error={wrong && label(wrong.message)}><TextInput value={name} maxLength={100} onChange={setName} /></Field>
      {areas.length > 0 && <Segments label={t('views.for')} value={shared} onChange={setShared} options={[{ value: 'private', label: t('views.private') }, { value: 'area', label: t('views.area') }, { value: 'all', label: t('views.all') }]} />}
      {shared === 'area' && <Field label={t('field.area')} required><Select options={areas.map(a => ({ value: a.id, label: label(a.name) }))} value={areaId} clearable={false} onChange={setArea} /></Field>}<p className="dim">{t('views.hint')}</p>{!wrong && <Trouble error={error} />}</form></Dialog>;
}
