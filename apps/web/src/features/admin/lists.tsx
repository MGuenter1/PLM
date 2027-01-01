// Wertelisten: Einträge pflegen, sperren, einfärben und aus Excel einlesen
import { useMemo, useRef, useState } from 'react';
import { Button, Checkbox, Dialog, Empty, Field, Icon, IconButton, matchOptions, Menu, Notice, Select, Split, Table, TextInput, useToasts, type Column } from '@plm/ui';
import { Link, useSession, useTitle } from '../../session.tsx';
import { markOf } from './attribute.tsx';
import { applyItems, readItems } from './items.ts';
import { addItems, addList, dropItem, moveItem, setItem, setList, type Item, type List } from './model.ts';
import { LabelFields, MarkBadge, NameDialog } from './parts.tsx';
import { readSheet, readText, SheetError } from './sheet.ts';
import { useDraft, useWords } from './words.ts';

const COLORS = ['#007a44', '#0a5cff', '#ffb400', '#c81a14', '#7a4de0', '#0f9fa8', '#a5a9b0', '#0b0c0e'];
export function ListsPage({ listKey, itemKey }: { listKey: string | undefined; itemKey: string | undefined }) {
  const { label, locale, router } = useSession(), w = useWords(), draft = useDraft(), { store, snapshot } = draft, [text, setText] = useState(''), [adding, setAdding] = useState(false);
  const lists = useMemo(() => [...snapshot.lists].sort((a, b) => label(a.label).localeCompare(label(b.label), locale)), [snapshot, label, locale]), list = lists.find(l => l.key === listKey) ?? lists.find(l => l.active) ?? lists[0], found = new Set(matchOptions(lists.map(l => ({ value: l.key, label: label(l.label) })), text).map(o => o.value));
  useTitle(list ? label(list.label) : w('nav.lists'));
  const left = <div className="column"><div className="top"><div><h2>{w('nav.lists')}</h2><p className="dim">{w('lists.count', { n: lists.filter(l => l.active).length })}</p></div><TextInput small type="search" label={w('lists.find')} placeholder={w('lists.find')} value={text} onChange={setText} /></div>
    <ul className="classes scroll grow">{lists.filter(l => found.has(l.key)).map(l => <li key={l.key}><Link to={['verwaltung', 'listen', l.key]} className={l.active ? '' : 'retired'} aria-current={l === list ? 'true' : undefined} style={{ paddingLeft: 16 }}><span className="grow cut">{label(l.label)}</span><MarkBadge mark={markOf(draft, 'list', l.key)} /><span className="dim num">{l.items.filter(i => i.active).length}</span></Link></li>)}</ul>
    {store && <div className="foot"><Button icon="plus" onClick={() => setAdding(true)}>{w('list.new')}</Button></div>}</div>;
  const item = list?.items.find(i => i.key === itemKey);
  return <><Split id="listen" left={{ label: w('nav.lists'), size: 290, max: 460, content: left }} {...(list && { right: { label: w(item ? 'item.edit' : 'list.edit'), size: 380, min: 320, max: 600, content: item ? <ItemPanel key={item.key} list={list} item={item} /> : <ListPanel key={list.key} list={list} /> } })}>
    {list ? <Items key={list.key} list={list} active={item?.key} /> : <Empty icon="columns" title={w('lists.none')} />}
  </Split>{adding && <NameDialog title={w('list.new')} label={w('name')} action={w('create')} close={() => setAdding(false)} save={name => { let key = ''; store!.edit(s => { const made = addList(s, name); key = made.key; return made.snapshot; }); router.go({ path: ['verwaltung', 'listen', key], query: {} }); }} />}</>;
}

function Items({ list, active }: { list: List; active: string | undefined }) {
  const { label, router } = useSession(), w = useWords(), { store, live } = useDraft(), [text, setText] = useState(''), [name, setName] = useState(''), [reading, setReading] = useState(false), was = useMemo(() => new Map(live.lists.find(l => l.key === list.key)?.items.map(i => [i.key, JSON.stringify(i)])), [live, list.key]);
  const rows = useMemo(() => { const sorted = [...list.items].sort((a, b) => a.sort - b.sort); if (!text.trim()) return sorted; const hits = new Set(matchOptions(sorted.map(i => ({ value: i.key, label: i.label.de, hint: `${i.label.en ?? ''} ${i.key}` })), text).map(o => o.value)); return sorted.filter(i => hits.has(i.key)); }, [list, text]), names = useMemo(() => new Map(list.items.map(i => [i.key, label(i.label)])), [list, label]);
  const columns = useMemo((): Column<Item>[] => [
    { key: 'name', title: w('item.name'), width: 180, grow: 2, render: i => <span className={`row ${i.active ? '' : 'retired'}`}>{i.color && <i className="swatch" style={{ background: i.color }} />}<strong className="cut">{i.label.de}</strong><MarkBadge mark={!was.has(i.key) ? 'new' : !i.active ? 'off' : was.get(i.key) !== JSON.stringify(i) ? 'changed' : undefined} /></span> },
    { key: 'en', title: w('nameEn'), width: 140, grow: 2, render: i => <span className="cut">{i.label.en}</span> }, { key: 'key', title: w('attribute.keyLabel'), width: 120, grow: 1, render: i => <span className="dim cut">{i.key}</span> },
    { key: 'parent', title: w('item.parent'), width: 110, grow: 1, render: i => <span className="cut">{i.parentKey && names.get(i.parentKey)}</span> },
  ], [w, was, names]), at = rows.findIndex(i => i.key === active);
  const add = () => { if (name.trim()) { store!.edit(s => setList(s, list.key, l => addItems(l, [name]))); setName(''); } };
  return <div className="column"><div className="top"><div className="grow"><h1>{label(list.label)}</h1><p className="dim">{w('list.entries', { n: list.items.filter(i => i.active).length })}</p></div><div className="row"><Link className="button" to={['verwaltung', 'listen', list.key]} aria-current={active ? undefined : 'true'}>{w('list.settings')}</Link>{store && <Button icon="upload" onClick={() => setReading(true)}>{w('read.open')}</Button>}</div></div>
    <div className="inset row">{store && <form className="row grow" onSubmit={e => { e.preventDefault(); add(); }}><TextInput label={w('item.new')} placeholder={w('item.new')} value={name} maxLength={200} onChange={setName} /><Button icon="plus" disabled={!name.trim()} onClick={add}>{w('add')}</Button><button type="submit" hidden /></form>}{list.items.length > 15 && <TextInput type="search" label={w('item.find')} placeholder={w('item.find')} value={text} onChange={setText} />}</div>
    {rows.length ? <Table label={label(list.label)} count={rows.length} row={i => rows[i]} rowKey={i => rows[i]?.key} columns={columns} {...(at >= 0 && { active: at })} onOpen={i => { if (rows[i]) router.go({ path: ['verwaltung', 'listen', list.key, rows[i].key], query: {} }); }} clickOpens /> : <Empty icon="columns" title={w(text ? 'attributes.none' : 'list.empty')}>{!text && <p>{w('list.emptyHint')}</p>}</Empty>}
    {reading && <ReadDialog list={list} close={() => setReading(false)} />}</div>;
}

function ListPanel({ list }: { list: List }) {
  const { label } = useSession(), w = useWords(), toasts = useToasts(), draft = useDraft(), { store, snapshot, live } = draft, users = snapshot.attributes.filter(a => a.listKey === list.key && a.state === 'active'), isLive = live.lists.some(l => l.key === list.key), readOnly = !store || !list.active;
  const off = () => { const undo = store!.edit(s => isLive ? setList(s, list.key, l => ({ ...l, active: false })) : { ...s, lists: s.lists.filter(l => l.key !== list.key) }); toasts.show({ text: w(isLive ? 'list.retired' : 'list.deleted', { name: label(list.label) }), undo }); };
  return <div className="panel"><div className="panelhead"><div className="grow"><h2>{label(list.label)} <MarkBadge mark={markOf(draft, 'list', list.key)} /></h2><p className="dim">{w('attribute.key', { key: list.key })}</p></div>{store && <Menu end items={[list.active ? { key: 'off', label: w(isLive ? 'list.retire' : 'list.delete'), icon: 'trash', danger: true, disabled: users.length > 0, run: off } : { key: 'on', label: w('attribute.restore'), icon: 'check', run: () => store.edit(s => setList(s, list.key, l => ({ ...l, active: true }))) }]} />}</div>
    {!list.active && <Notice kind="calm">{w('list.isRetired')}</Notice>}
    <LabelFields value={list.label} readOnly={readOnly} onChange={v => store?.edit(s => setList(s, list.key, l => ({ ...l, label: v })))} />
    <section className="stack"><h3>{w('list.usedBy')}</h3>{users.length ? <ul className="links">{users.map(a => <li key={a.key}><Link to={['verwaltung', 'attribute', a.key]}>{label(a.label)}</Link></li>)}</ul> : <p className="dim">{w('list.unused')}</p>}</section></div>;
}

function ItemPanel({ list, item }: { list: List; item: Item }) {
  const { label, router } = useSession(), w = useWords(), toasts = useToasts(), { store, live } = useDraft(), before = live.lists.find(l => l.key === list.key), isLive = !!before?.items.some(i => i.key === item.key), readOnly = !store || !item.active, edit = (change: (l: List) => List) => { store?.edit(s => setList(s, list.key, change)); }, set = (patch: { [K in keyof Item]?: Item[K] | undefined }) => edit(l => setItem(l, item.key, patch));
  const sorted = [...list.items].sort((a, b) => a.sort - b.sort), at = sorted.findIndex(i => i.key === item.key), children = new Set([item.key]);
  for (let n = 0; n !== children.size;) { n = children.size; for (const i of list.items) if (i.parentKey !== undefined && children.has(i.parentKey)) children.add(i.key); }
  const off = () => { const undo = store!.edit(s => setList(s, list.key, l => dropItem(l, before, item.key))); toasts.show({ text: w(isLive ? 'item.retired' : 'item.deleted', { name: label(item.label) }), undo }); if (!isLive) router.go({ path: ['verwaltung', 'listen', list.key], query: {} }); };
  return <div className="panel"><div className="panelhead"><div className="grow"><h2>{label(item.label)}</h2><p className="dim">{w('attribute.key', { key: item.key })}</p></div>{store && <><IconButton icon="up" name={w('attribute.up')} disabled={at <= 0} onClick={() => edit(l => moveItem(l, item.key, -1))} /><IconButton icon="down" name={w('attribute.down')} disabled={at >= sorted.length - 1} onClick={() => edit(l => moveItem(l, item.key, 1))} /></>}</div>
    {!item.active && <Notice kind="calm">{w('item.isRetired')}</Notice>}
    <LabelFields name={w('item.name')} value={item.label} readOnly={readOnly} onChange={v => set({ label: v })} />
    <Field label={w('item.parent')} hint={w('item.parentHint')} readOnly={readOnly}><Select clearable options={sorted.filter(i => i.active && !children.has(i.key)).map(i => ({ value: i.key, label: label(i.label) }))} value={item.parentKey ?? null} onChange={v => set({ parentKey: v ?? undefined })} /></Field>
    <section className="stack"><span className="fieldlabel">{w('item.color')}</span><div className="colors" role="group" aria-label={w('item.color')}><button type="button" className="colorpick nocolor" aria-pressed={!item.color} disabled={readOnly} aria-label={w('item.noColor')} onClick={() => set({ color: undefined })}><Icon name="close" /></button>{COLORS.map((c, i) => <button key={c} type="button" className="colorpick" style={{ background: c }} aria-pressed={item.color === c} disabled={readOnly} aria-label={w('item.colorNr', { n: i + 1 })} onClick={() => set({ color: c })}>{item.color === c && <Icon name="check" />}</button>)}<input type="color" aria-label={w('item.otherColor')} disabled={readOnly} value={item.color ?? '#a5a9b0'} onChange={e => set({ color: e.target.value })} /></div></section>
    {store && <div>{item.active ? <Button icon="trash" onClick={off}>{w(isLive ? 'item.retire' : 'item.delete')}</Button> : <Button icon="check" onClick={() => set({ active: true })}>{w('item.restore')}</Button>}{isLive && item.active && <p className="fieldhint">{w('item.retireHint')}</p>}</div>}</div>;
}

const SHOWN = 200;
function ReadDialog({ list, close }: { list: List; close: () => void }) {
  const { label } = useSession(), w = useWords(), toasts = useToasts(), { store } = useDraft(), [cells, setCells] = useState<string[][]>([]), [name, setName] = useState(''), [wrong, setWrong] = useState(''), [complete, setComplete] = useState(false), file = useRef<HTMLInputElement>(null);
  const rows = useMemo(() => readItems(cells, list), [cells, list]), n = (state: string) => rows.filter(r => r.state === state).length, good = new Set(rows.filter(r => r.state !== 'twice' && r.state !== 'empty').map(r => r.item.key)), missing = complete && good.size ? list.items.filter(i => i.active && !good.has(i.key)) : [], total = n('new') + n('changed') + missing.length, skipped = n('twice') + n('empty');
  const take = async (f: File | undefined) => { if (!f) return; setWrong(''); try { setCells(await readSheet(f)); setName(f.name); } catch (e) { setCells([]); setWrong(w(e instanceof SheetError && e.message === 'large' ? 'read.large' : e instanceof SheetError && e.message === 'old' ? 'read.old' : 'read.failed')); } };
  const apply = () => { const undo = store!.edit(s => setList(s, list.key, l => applyItems(l, readItems(cells, l), complete))); toasts.show({ text: w('read.done', { n: total, name: label(list.label) }), undo }); close(); };
  return <Dialog open keep={rows.length > 0} size="wide" onClose={close} title={w('read.title', { name: label(list.label) })} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!total} onClick={apply}>{w('read.apply', { n: total })}</Button></>}>
    <div className="stack"><p className="dim">{w('read.hint')}</p>
      <div className="row readfrom" onDragOver={e => e.preventDefault()} onDrop={e => { e.preventDefault(); void take(e.dataTransfer.files[0]); }}><Button icon="file" onClick={() => file.current?.click()}>{w('read.file')}</Button><span className="dim cut">{name || w('read.orPaste')}</span><input ref={file} type="file" hidden accept=".xlsx,.csv,.txt,.tsv" onChange={e => { void take(e.target.files?.[0]); e.target.value = ''; }} /></div>
      <textarea className="field pastefield" rows={rows.length ? 2 : 6} aria-label={w('read.field')} placeholder={w('read.field')} onChange={e => { setName(''); setWrong(''); setCells(e.target.value.trim() ? readText(e.target.value) : []); }} />
      {wrong && <Notice kind="bad">{wrong}</Notice>}
      {rows.length > 0 && <><p role="status"><strong>{w('read.result', { new: n('new'), changed: n('changed'), same: n('same') })}</strong>{missing.length > 0 && ` ${w('read.missing', { n: missing.length })}`}</p>{skipped > 0 && <Notice>{w('read.skipped', { n: skipped })}</Notice>}<Checkbox checked={complete} onChange={setComplete}>{w('read.complete')}</Checkbox>
        <div className="scroll dialogtable" role="region" tabIndex={0} aria-label={w('read.preview')}><table><thead><tr><th scope="col">{w('read.row')}</th><th scope="col">{w('item.name')}</th><th scope="col">{w('nameEn')}</th><th scope="col">{w('attribute.keyLabel')}</th><th scope="col">{w('read.state')}</th></tr></thead><tbody>{rows.slice(0, SHOWN).map(r => <tr key={r.row} className={r.state === 'twice' || r.state === 'empty' ? 'skippedrow' : ''}><td className="num">{r.row}</td><td>{r.was && r.was.label.de !== r.item.label.de && <s className="dim">{r.was.label.de}</s>} {r.item.label.de}</td><td>{r.item.label.en}</td><td className="dim">{r.item.key}</td><td>{w(`read.${r.state}`)}</td></tr>)}</tbody></table></div>{rows.length > SHOWN && <p className="dim">{w('read.cut', { n: SHOWN })}</p>}</>}
    </div></Dialog>;
}
