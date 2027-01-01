// Nummernkreise, Revisionszeichen, Einheiten und Gruppen. Sie ändern sich selten und stehen deshalb zusammen.
import { useState, type ReactNode } from 'react';
import { checkPattern, formatNumber, revisionCode, type Snapshot } from '@plm/core/config-draft';
import { Button, Dialog, Field, IconButton, Notice, NumberInput, Select, TextInput, useToasts } from '@plm/ui';
import { showCount } from '../../format.ts';
import { useSession, useTitle } from '../../session.tsx';
import { freeKey } from './model.ts';
import { dimensionName, LabelFields, NameDialog } from './parts.tsx';
import { useDraft, useWords } from './words.ts';

type Kind = 'numberSchemes' | 'revisionSchemes' | 'groups';
export function NumbersPage() {
  const { label, locale } = useSession(), w = useWords(), toasts = useToasts(), { store, snapshot, live, findings } = useDraft(), [dialog, setDialog] = useState<Kind | 'units' | null>(null), readOnly = !store;
  useTitle(w('nav.numbers'));
  const set = <K extends Kind>(kind: K, key: string, patch: Partial<Snapshot[K][number]>) => { store?.edit(s => ({ ...s, [kind]: s[kind].map(x => x.key === key ? { ...x, ...patch } : x) })); };
  const drop = (kind: Kind | 'units', key: string, name: string) => { const undo = store!.edit(s => ({ ...s, [kind]: (s[kind] as { key?: string; code?: string }[]).filter(x => (x.key ?? x.code) !== key) })); toasts.show({ text: w('number.removed', { name }), undo }); };
  const isNew = (kind: Kind | 'units', key: string) => !(live[kind] as { key?: string; code?: string }[]).some(x => (x.key ?? x.code) === key), now = new Date();
  const groupUsed = (key: string) => snapshot.attributes.some(a => a.groupKey === key);
  const create = (name: string) => store!.edit(s => {
    if (dialog === 'numberSchemes') return { ...s, numberSchemes: [...s.numberSchemes, { key: freeKey(name, s.numberSchemes.map(x => x.key)), label: { de: name }, pattern: '{seq:6}', nextValue: 1 }] };
    if (dialog === 'revisionSchemes') return { ...s, revisionSchemes: [...s.revisionSchemes, { key: freeKey(name, s.revisionSchemes.map(x => x.key)), label: { de: name }, alphabet: 'ABCDEFGHJKLMNPRTUVWY' }] };
    return { ...s, groups: [...s.groups, { key: freeKey(name, s.groups.map(x => x.key)), label: { de: name }, sort: s.groups.reduce((n, g) => Math.max(n, g.sort), 0) + 10 }] };
  });
  const head = (title: string, hint: string, add: string, kind: Kind | 'units'): ReactNode => <div className="sectionhead"><div className="grow"><h2>{title}</h2><p className="dim">{hint}</p></div>{store && <Button icon="plus" onClick={() => setDialog(kind)}>{add}</Button>}</div>;
  const remove = (kind: Kind | 'units', key: string, name: string) => <IconButton icon="trash" name={w('number.remove', { name })} onClick={() => drop(kind, key, name)} />;
  const general = findings.filter(f => !f.attributeKey && !f.classKey);
  return <div className="page scroll" role="region" tabIndex={0} aria-label={w('nav.numbers')}><div className="top"><div className="grow"><h1>{w('nav.numbers')}</h1></div></div>
    <div className="sheets">{general.map((f, i) => <Notice key={i} kind={f.severity === 'error' ? 'bad' : undefined}>{label(f.message)}</Notice>)}
      <section>{head(w('number.title'), w('number.hint'), w('number.add'), 'numberSchemes')}<ul className="cards">{snapshot.numberSchemes.map(n => { const wrong = checkPattern(n.pattern), fresh = isNew('numberSchemes', n.key); return <li key={n.key} className="stack">
        <LabelFields value={n.label} readOnly={readOnly} onChange={v => set('numberSchemes', n.key, { label: v })} />
        <Field label={w('number.pattern')} hint={w('number.patternHint')} readOnly={readOnly} error={wrong ? label(wrong) : undefined}><TextInput value={n.pattern} maxLength={60} onChange={pattern => set('numberSchemes', n.key, { pattern })} /></Field>
        <div className="row"><p className="example grow"><span className="dim">{w('number.next')}</span> <strong>{wrong ? '–' : `${formatNumber(n.pattern, n.nextValue, now)}, ${formatNumber(n.pattern, n.nextValue + 1, now)}`}</strong></p>{store && fresh && remove('numberSchemes', n.key, label(n.label))}</div></li>; })}</ul></section>
      <section>{head(w('revision.title'), w('revision.hint'), w('revision.add'), 'revisionSchemes')}<ul className="cards">{snapshot.revisionSchemes.map(r => { const count = new Set(r.alphabet).size; return <li key={r.key} className="stack">
        <LabelFields value={r.label} readOnly={readOnly} onChange={v => set('revisionSchemes', r.key, { label: v })} />
        <Field label={w('revision.signs')} readOnly={readOnly} error={count < 2 || count !== [...r.alphabet].length ? w('revision.wrong') : undefined}><TextInput value={r.alphabet} maxLength={60} onChange={alphabet => set('revisionSchemes', r.key, { alphabet })} /></Field>
        <div className="row"><p className="example grow"><span className="dim">{w('revision.order')}</span> <strong>{[1, 2, 3, count, count + 1].map(i => revisionCode(r.alphabet, i)).join(', ')}</strong></p>{store && isNew('revisionSchemes', r.key) && remove('revisionSchemes', r.key, label(r.label))}</div></li>; })}</ul></section>
      <section>{head(w('group.title'), w('group.hint'), w('group.add'), 'groups')}<ul className="cards">{[...snapshot.groups].sort((a, b) => a.sort - b.sort).map((g, i, all) => <li key={g.key} className="stack"><LabelFields value={g.label} readOnly={readOnly} onChange={v => set('groups', g.key, { label: v })} /><div className="row"><span className="dim grow">{w('group.count', { n: showCount(snapshot.attributes.filter(a => a.groupKey === g.key).length, locale) })}</span>{store && <><IconButton icon="up" name={w('number.up', { name: label(g.label) })} disabled={!i} onClick={() => store.edit(s => swap(s, g.key, all[i - 1]!.key))} /><IconButton icon="down" name={w('number.down', { name: label(g.label) })} disabled={i === all.length - 1} onClick={() => store.edit(s => swap(s, g.key, all[i + 1]!.key))} />{!groupUsed(g.key) && remove('groups', g.key, label(g.label))}</>}</div></li>)}</ul></section>
      <section>{head(w('units.title'), w('units.hint'), w('units.add'), 'units')}<div className="tablebox scroll" role="region" tabIndex={0} aria-label={w('units.title')}><table><thead><tr><th scope="col">{w('units.code')}</th><th scope="col">{w('name')}</th><th scope="col">{w('units.size')}</th><th scope="col">{w('units.meaning')}</th><th><span className="hide">{w('units.actions')}</span></th></tr></thead><tbody>{[...snapshot.units].sort((a, b) => a.dimension.localeCompare(b.dimension) || a.factor - b.factor).map(u => { const base = snapshot.units.find(b => b.dimension === u.dimension && b.factor === 1 && !b.shift); return <tr key={u.code}><td><strong>{u.code}</strong></td><td>{label(u.label)}</td><td>{dimensionName(u.dimension, w)}</td><td className="dim">{base && base !== u ? `1 ${u.code} = ${(u.factor + u.shift).toLocaleString(locale, { maximumSignificantDigits: 8 })} ${base.code}` : w('units.base')}</td><td>{store && isNew('units', u.code) && remove('units', u.code, u.code)}</td></tr>; })}</tbody></table></div></section>
    </div>
    {dialog === 'units' ? <NewUnit close={() => setDialog(null)} /> : dialog && <NameDialog title={w(dialog === 'numberSchemes' ? 'number.add' : dialog === 'revisionSchemes' ? 'revision.add' : 'group.add')} label={w('name')} action={w('create')} close={() => setDialog(null)} save={create} />}</div>;
}
const swap = (s: Snapshot, a: string, b: string): Snapshot => { const order = [...s.groups].sort((x, y) => x.sort - y.sort).map(g => g.key), i = order.indexOf(a), j = order.indexOf(b); [order[i], order[j]] = [order[j]!, order[i]!]; return { ...s, groups: s.groups.map(g => ({ ...g, sort: (order.indexOf(g.key) + 1) * 10 })) }; };

function NewUnit({ close }: { close: () => void }) {
  const { label } = useSession(), w = useWords(), { store, snapshot } = useDraft(), [code, setCode] = useState(''), [name, setName] = useState(''), [like, setLike] = useState<string | null>(null), [factor, setFactor] = useState<number | null>(null), base = snapshot.units.find(u => u.code === like), taken = snapshot.units.some(u => u.code === code.trim()), ok = code.trim() && name.trim() && base && factor && factor > 0 && !taken;
  const save = () => { if (!ok) return; store!.edit(s => ({ ...s, units: [...s.units, { code: code.trim(), label: { de: name.trim() }, dimension: base.dimension, factor: factor * base.factor, shift: 0 }] })); close(); };
  return <Dialog open size="small" onClose={close} title={w('units.add')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!ok} onClick={save}>{w('create')}</Button></>}><form className="stack" onSubmit={e => { e.preventDefault(); save(); }}>
    <div className="pair"><Field label={w('units.code')} required error={taken ? w('units.taken') : undefined}><TextInput value={code} maxLength={20} onChange={setCode} /></Field><Field label={w('name')} required><TextInput value={name} maxLength={120} onChange={setName} /></Field></div>
    <Field label={w('units.like')} hint={w('units.likeHint')} required><Select options={snapshot.units.filter(u => !u.shift && u.code !== '1').map(u => ({ value: u.code, label: u.code, hint: label(u.label), group: dimensionName(u.dimension, w) }))} value={like} onChange={setLike} /></Field>
    {base && <Field label={w('units.factor', { code: code.trim() || '?' })} required><NumberInput unit={base.code} value={factor} onChange={setFactor} /></Field>}<button type="submit" hidden /></form></Dialog>;
}
