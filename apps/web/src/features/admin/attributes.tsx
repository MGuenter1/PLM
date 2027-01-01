// Alle Attribute auf einen Blick, auch stillgelegte und solche ohne Klasse
import { useMemo, useState } from 'react';
import type { AttributeDef } from '@plm/contracts';
import { Button, Empty, Icon, matchOptions, Segments, Split, Table, TextInput, type Column, type Sort } from '@plm/ui';
import { useSession, useTitle } from '../../session.tsx';
import { AttributePanel, markOf } from './attribute.tsx';
import { NewAttribute, useTypeText } from './classes.tsx';
import { classesWith } from './model.ts';
import { MarkBadge } from './parts.tsx';
import { useDraft, useWords } from './words.ts';

export function AttributesPage({ attributeKey }: { attributeKey: string | undefined }) {
  const { label, locale, router } = useSession(), w = useWords(), draft = useDraft(), { store, snapshot, look } = draft, typeText = useTypeText(), [text, setText] = useState(''), [show, setShow] = useState<'active' | 'unused' | 'retired'>('active'), [sort, setSort] = useState<Sort | null>({ key: 'name', dir: 'asc' }), [adding, setAdding] = useState(false);
  useTitle(w('nav.attributes'));
  const shown = attributeKey && look.defs.has(attributeKey) ? attributeKey : undefined, open = (key?: string) => router.go({ path: ['verwaltung', 'attribute', ...(key ? [key] : [])], query: {} });
  const users = useMemo(() => new Map(snapshot.attributes.map(a => [a.key, classesWith(snapshot, a.key).map(c => label(c.label)).join(', ')])), [snapshot, label]), groups = useMemo(() => new Map(snapshot.groups.map(g => [g.key, label(g.label)])), [snapshot, label]);
  const rows = useMemo(() => {
    const some = snapshot.attributes.filter(a => show === 'retired' ? a.state === 'retired' : a.state !== 'retired' && (show === 'active' || !users.get(a.key))), hits = new Set(matchOptions(some.map(a => ({ value: a.key, label: label(a.label), hint: `${a.key} ${users.get(a.key) ?? ''}` })), text).map(o => o.value));
    const by = (a: AttributeDef) => sort?.key === 'type' ? typeText(a) : sort?.key === 'group' ? groups.get(a.groupKey ?? '') ?? '' : sort?.key === 'key' ? a.key : label(a.label), list = some.filter(a => hits.has(a.key));
    return sort ? list.sort((a, b) => by(a).localeCompare(by(b), locale) * (sort.dir === 'asc' ? 1 : -1)) : list.sort((a, b) => a.sort - b.sort);
  }, [snapshot, show, users, text, sort, label, locale, typeText, groups]);
  const columns = useMemo((): Column<AttributeDef>[] => [
    { key: 'name', title: w('class.attribute'), width: 180, grow: 2, render: a => <span className="row"><strong className="cut">{label(a.label)}</strong><MarkBadge mark={markOf(draft, 'attribute', a.key)} /></span> }, { key: 'key', title: w('attribute.keyLabel'), width: 130, grow: 1, render: a => <span className="dim cut">{a.key}</span> },
    { key: 'type', title: w('attribute.type'), width: 130, grow: 1, render: a => <span className="cut">{typeText(a)}</span> }, { key: 'group', title: w('attribute.group'), width: 120, grow: 1, render: a => <span className="cut">{groups.get(a.groupKey ?? '')}</span> },
    { key: 'classes', title: w('attribute.classes'), width: 160, grow: 3, sortable: false, render: a => users.get(a.key) ? <span className="cut">{users.get(a.key)}</span> : <span className="dim">{w('attribute.noClass')}</span> }, { key: 'filter', title: w('attribute.filterShort'), width: 60, sortable: false, render: a => a.filterable ? <span><Icon name="check" /><span className="hide">{w('yes')}</span></span> : null },
  ], [w, label, draft, typeText, groups, users]), at = rows.findIndex(a => a.key === shown);
  return <><Split id="attribute" {...(shown && { right: { label: w('attribute.edit'), size: 420, min: 340, max: 640, content: <AttributePanel key={shown} attributeKey={shown} gone={() => open()} /> } })}>
    <div className="column"><div className="top"><div className="grow"><h1>{w('nav.attributes')}</h1><p className="dim">{w('attributes.count', { n: rows.length })}</p></div>{store && <Button kind="main" icon="plus" onClick={() => setAdding(true)}>{w('attribute.add')}</Button>}</div>
      <div className="inset row"><TextInput type="search" label={w('attributes.find')} placeholder={w('attributes.find')} value={text} onChange={setText} /><Segments label={w('attributes.show')} value={show} options={[{ value: 'active', label: w('attributes.active') }, { value: 'unused', label: w('attributes.unused') }, { value: 'retired', label: w('attributes.retired') }]} onChange={setShow} /></div>
      {rows.length ? <Table label={w('nav.attributes')} count={rows.length} row={i => rows[i]} rowKey={i => rows[i]?.key} columns={columns} sort={sort} onSort={setSort} {...(at >= 0 && { active: at })} onOpen={i => { if (rows[i]) open(rows[i].key); }} clickOpens /> : <Empty icon="find" title={w('attributes.none')} />}</div>
  </Split>{adding && <NewAttribute cls={undefined} close={() => setAdding(false)} done={open} />}</>;
}
