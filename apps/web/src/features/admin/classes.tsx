// Klassenbaum, Attribute der Klasse und rechts, was gerade bearbeitet wird
import { useCallback, useMemo, useState } from 'react';
import type { AttributeDef, Config, PartClass } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { buildName, nameRuleOf } from '@plm/core/naming';
import { Button, Dialog, Empty, Field, Icon, Menu, Notice, Select, Split, Switch, Table, TextInput, useToasts, type Column, type MenuItem } from '@plm/ui';
import { showCount } from '../../format.ts';
import { Link, useCall, useSession, useTitle } from '../../session.tsx';
import { AttributePanel, markOf } from './attribute.tsx';
import { FormPreview } from './form.tsx';
import { addClass, addToClass, branch, classTree, dropClass, freeKey, newAttribute, setClass, TYPES, type DataType, type Rule } from './model.ts';
import { LabelFields, MarkBadge, NameDialog } from './parts.tsx';
import { Insert, useAttributeOptions } from './rules.tsx';
import { readTemplate, writeTemplate } from './template.ts';
import { useDraft, useWords } from './words.ts';

/** „Liste, 14 Werte“ oder „Zahl in mm“ */
export function useTypeText(): (def: AttributeDef) => string {
  const { t } = useSession(), w = useWords(), { look } = useDraft();
  return useCallback(def => { const name = t(`type.${def.dataType}`); return def.listKey ? w('list.typeCount', { type: name, n: [...look.lists.get(def.listKey)?.values() ?? []].filter(i => i.active).length }) : def.unit && def.unit !== '1' ? w('type.in', { type: name, unit: def.unit }) : name; }, [t, w, look]);
}

export function ClassesPage({ classKey: wanted, attributeKey }: { classKey: string | undefined; attributeKey: string | undefined }) {
  const { label, locale, router } = useSession(), w = useWords(), toasts = useToasts(), draft = useDraft(), { store, snapshot, look } = draft, [dialog, setDialog] = useState<'class' | 'attribute' | 'form' | null>(null), [all, setAll] = useState(false);
  const tree = useMemo(() => classTree(snapshot.classes), [snapshot.classes]), classKey = wanted && look.classes.has(wanted) ? wanted : tree[0]?.cls.key, cls = classKey ? look.classes.get(classKey) : undefined;
  useTitle(cls ? label(cls.label) : w('nav.classes'));
  const counts = useCall('part', 'partsQuery', { body: { filters: [], sort: [], columns: [], facets: ['$class'], offset: 0, limit: 0 } }).data?.facets['$class'], numbers = useMemo(() => {
    const own = new Map(counts?.kind === 'values' ? counts.items.map(i => [String(i.value), i.count]) : []);
    return new Map(snapshot.classes.map(c => [c.key, [...branch(snapshot, c.key)].reduce((n, k) => n + (own.get(k) ?? 0), 0)]));
  }, [counts, snapshot]);
  const open = (key: string, attribute?: string) => router.go({ path: ['verwaltung', 'klassen', key, ...(attribute ? [attribute] : [])], query: {} }), shown = attributeKey && look.defs.has(attributeKey) && cls?.attributes.some(r => r.attributeKey === attributeKey) ? attributeKey : undefined;
  const wrong = new Set(draft.findings.filter(f => f.severity === 'error').flatMap(f => f.classKey ?? [])), off = snapshot.classes.filter(c => !c.active).length;
  const left = <div className="column"><div className="top"><div><h2>{w('classes.title')}</h2><p className="dim">{w('classes.count', { classes: snapshot.classes.length - off, attributes: snapshot.attributes.filter(a => a.state === 'active').length })}</p></div></div>
    <ul className="classes scroll grow">{tree.filter(({ cls: c }) => c.active || all || c.key === classKey).map(({ cls: c, level }) => <li key={c.key}><Link to={['verwaltung', 'klassen', c.key]} aria-current={c.key === classKey ? 'true' : undefined} className={c.active ? '' : 'retired'} style={{ paddingLeft: 16 + level * 18 }}><Icon name={wrong.has(c.key) ? 'warn' : 'folder'} /><span className="grow cut">{label(c.label)}</span><MarkBadge mark={markOf(draft, 'class', c.key)} /><span className="dim num">{counts ? showCount(numbers.get(c.key) ?? 0, locale) : ''}</span></Link></li>)}</ul>
    {(store || off > 0) && <div className="foot">{store && <Button icon="plus" onClick={() => setDialog('class')}>{w('classes.add')}</Button>}{off > 0 && <Button small kind="plain" onClick={() => setAll(!all)}>{w(all ? 'classes.hideRetired' : 'classes.showRetired', { n: off })}</Button>}</div>}</div>;
  if (!cls) return <Empty icon="folder" title={w('classes.none')} />;
  const template = nameRuleOf(snapshot, cls.key);
  return <><Split id="klassen" left={{ label: w('classes.title'), size: 290, max: 460, content: left }} right={{ label: w(shown ? 'attribute.edit' : 'class.edit'), size: 420, min: 340, max: 640, content: shown ? <AttributePanel key={shown} attributeKey={shown} classKey={cls.key} gone={() => open(cls.key)} /> : <ClassPanel key={cls.key} cls={cls} count={numbers.get(cls.key) ?? 0} /> }}>
    <div className="column"><div className="top"><div className="grow"><h1>{label(cls.label)}</h1><p className="dim cut" title={template && (readTemplate(template) ?? template)}>{template ? w('class.naming', { rule: readTemplate(template) ?? template }) : w('class.noNaming')}</p></div>
      <div className="row"><Button onClick={() => open(cls.key)} aria-pressed={!shown}>{w('class.settings')}</Button><Button icon="eye" onClick={() => setDialog('form')}>{w('class.form')}</Button>{store && <Button kind="main" icon="plus" onClick={() => setDialog('attribute')}>{w('attribute.add')}</Button>}</div></div>
      {!store && <div className="inset"><Notice kind="calm">{w('readonly')}</Notice></div>}
      <ClassAttributes cls={cls} active={shown} open={k => open(cls.key, k)} /></div>
  </Split>
    {dialog === 'class' && <NewClass parent={cls.active ? cls.key : undefined} close={() => setDialog(null)} done={key => open(key)} />}
    {dialog === 'attribute' && <NewAttribute cls={cls} close={() => setDialog(null)} done={key => { open(cls.key, key); toasts.show({ text: w('attribute.added', { class: label(cls.label) }) }); }} />}
    {dialog === 'form' && <Dialog open onClose={() => setDialog(null)} title={w('class.formTitle', { name: label(cls.label) })}><p className="dim">{w('preview.hint')}</p><FormPreview classKey={cls.key} /></Dialog>}
  </>;
}

type Row = { head: string } | { def: AttributeDef; rule: Rule };
function ClassAttributes({ cls, active, open }: { cls: PartClass; active: string | undefined; open: (key: string) => void }) {
  const { label } = useSession(), w = useWords(), draft = useDraft(), { snapshot, look, live } = draft, typeText = useTypeText();
  const rows = useMemo((): Row[] => {
    const entries = entriesOf(snapshot, cls.key), from = Map.groupBy(entries, e => e.rule.inheritedFrom ?? ''), order: string[] = [];
    for (let at: string | undefined = cls.key, n = 0; at !== undefined && n++ < 30; at = look.classes.get(at)?.parentKey) order.push(at === cls.key ? '' : at);
    return order.flatMap(k => { const list = from.get(k); return list ? [{ head: k ? w('class.from', { name: label(look.classes.get(k)?.label) }) : w('class.own') }, ...list] : []; });
  }, [snapshot, cls.key, look, label, w]);
  const wasRules = useMemo(() => new Map(live.classes.find(c => c.key === cls.key)?.attributes.map(r => [r.attributeKey, JSON.stringify(r)])), [live, cls.key]);
  const columns = useMemo((): Column<Row>[] => [
    { key: 'name', title: w('class.attribute'), width: 200, grow: 3, render: r => 'head' in r ? <strong>{r.head}</strong> : <span className="row"><strong className="cut">{label(r.def.label)}</strong><MarkBadge mark={!wasRules.has(r.def.key) ? 'new' : markOf(draft, 'attribute', r.def.key) ?? (!r.rule.inheritedFrom && wasRules.get(r.def.key) !== JSON.stringify(r.rule) ? 'changed' : undefined)} /></span> },
    { key: 'type', title: w('attribute.type'), width: 130, grow: 2, render: r => 'head' in r ? null : <span className="cut">{typeText(r.def)}</span> },
    { key: 'required', title: w('rule.required'), width: 110, grow: 1, render: r => 'head' in r ? null : r.rule.requiredFrom ? w(`required.${r.rule.requiredFrom as 'released'}`) : <span className="dim">{w('required.never')}</span> },
    { key: 'condition', title: w('condition.short'), width: 90, render: r => 'def' in r && r.def.visibleIf ? <span className="dim">{w('condition.yes')}</span> : null },
    { key: 'filter', title: w('attribute.filterShort'), width: 60, render: r => 'def' in r && r.def.filterable ? <span><Icon name="check" /><span className="hide">{w('yes')}</span></span> : null },
  ], [w, label, typeText, draft, wasRules]);
  if (!rows.length) return <Empty icon="columns" title={w('class.empty')}><p>{w('class.emptyHint')}</p></Empty>;
  const at = rows.findIndex(r => 'def' in r && r.def.key === active), go = (i: number) => { const r = rows[i]; if (r && 'def' in r && r.def.key !== active) open(r.def.key); };
  return <Table label={w('class.attributesOf', { name: label(cls.label) })} count={rows.length} row={i => rows[i]} rowKey={i => { const r = rows[i]; return r && ('head' in r ? `: ${r.head}` : r.def.key); }} columns={columns} rowHeight={42} {...(at >= 0 && { active: at })} onOpen={go} clickOpens rowClass={r => 'head' in r ? 'grouphead' : ''} />;
}

function NewClass({ parent, close, done }: { parent: string | undefined; close: () => void; done: (key: string) => void }) {
  const { label } = useSession(), w = useWords(), { store, snapshot } = useDraft(), [under, setUnder] = useState(parent ?? null);
  return <NameDialog title={w('classes.add')} label={w('name')} action={w('create')} close={close} save={name => { let key = ''; store!.edit(s => { const made = addClass(s, name, under ?? undefined); key = made.key; return made.snapshot; }); done(key); }}>
    <Field label={w('class.parent')} hint={w('class.parentHint')}><Select clearable options={classTree(snapshot.classes).filter(x => x.cls.active).map(({ cls, level }) => ({ value: cls.key, label: `${'\u2002'.repeat(level)}${label(cls.label)}` }))} value={under} onChange={setUnder} /></Field>
  </NameDialog>;
}

/** Erst nach Vorhandenem suchen, dann neu anlegen: dasselbe Attribut in zwei Klassen soll auch dasselbe sein */
export function NewAttribute({ cls, close, done }: { cls: PartClass | undefined; close: () => void; done: (key: string) => void }) {
  const { label, t } = useSession(), w = useWords(), { store, snapshot, look } = useDraft(), typeText = useTypeText(), [name, setName] = useState(''), [type, setType] = useState<DataType>('text'), [key, setKey] = useState<string | null>(null);
  const has = new Set(cls?.attributes.map(r => r.attributeKey)), taken = snapshot.attributes.map(a => a.key), auto = freeKey(name || 'neu', taken), finalKey = key ?? auto, text = name.trim().toLowerCase();
  const known = text ? snapshot.attributes.filter(a => a.state === 'active' && [a.label.de, a.label.en ?? '', a.key].some(x => x.toLowerCase().includes(text))).slice(0, 5) : [], same = known.find(a => a.label.de.toLowerCase() === text), badKey = !/^[a-z][a-z0-9_]{1,62}$/.test(finalKey) ? w('key.wrong') : taken.includes(finalKey) ? w('key.taken') : undefined;
  const create = () => { if (!name.trim() || badKey) return; store!.edit(s => { const next = { ...s, attributes: [...s.attributes, newAttribute(s, name, type, finalKey)] }; return cls ? addToClass(next, cls.key, finalKey) : next; }); close(); done(finalKey); };
  const take = (k: string) => { if (cls) store!.edit(s => addToClass(s, cls.key, k)); close(); done(k); };
  return <Dialog open onClose={close} title={cls ? w('attribute.addTo', { name: label(cls.label) }) : w('attribute.add')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!name.trim() || !!badKey} onClick={create}>{w('attribute.create')}</Button></>}>
    <form className="stack" onSubmit={e => { e.preventDefault(); create(); }}>
      <Field label={w('name')} required><TextInput value={name} maxLength={120} onChange={setName} /></Field>
      {known.length > 0 && <section className="stack known" aria-label={w('attribute.known')}><h3>{w('attribute.known')}</h3><ul className="links">{known.map(a => <li key={a.key} className="row"><span className="grow cut"><strong>{label(a.label)}</strong> <span className="dim">{typeText(a)}</span></span>{has.has(a.key) ? <span className="dim">{w('attribute.alreadyHere')}</span> : <Button small onClick={() => take(a.key)}>{w(cls ? 'attribute.take' : 'open')}</Button>}</li>)}</ul>{same && <Notice>{w('attribute.sameName')}</Notice>}</section>}
      <Field label={w('attribute.type')} required><Select options={TYPES.map(x => ({ value: x, label: t(`type.${x}`), hint: w(`type.${x}`) }))} value={type} onChange={v => { if (v) setType(v as DataType); }} /></Field>
      <Field label={w('attribute.keyLabel')} hint={w('attribute.keyHint')} error={name.trim() || key !== null ? badKey : undefined}><TextInput value={name.trim() || key !== null ? finalKey : ''} maxLength={63} onChange={v => setKey(v.toLowerCase())} /></Field>
      <button type="submit" hidden />
    </form>
    {look.defs.size > 0 && !cls && <p className="dim">{w('attribute.withoutClass')}</p>}
  </Dialog>;
}

function ClassPanel({ cls, count }: { cls: PartClass; count: number }) {
  const { label, locale, router, config: active } = useSession(), w = useWords(), toasts = useToasts(), draft = useDraft(), { store, snapshot, live, findings } = draft, readOnly = !store || !cls.active, set = (patch: { [K in keyof PartClass]?: PartClass[K] | undefined }) => { store?.edit(s => setClass(s, cls.key, patch)); };
  const own = findings.filter(f => f.classKey === cls.key && !f.attributeKey), below = branch(snapshot, cls.key), was = live.classes.some(c => c.key === cls.key), openBelow = snapshot.classes.some(c => c.parentKey === cls.key && c.active), used = snapshot.classes.some(c => c.parentKey === cls.key);
  const drop = () => { const undo = store!.edit(s => dropClass(s, live, cls.key)); toasts.show({ text: w(was ? 'class.retired' : 'class.deleted', { name: label(cls.label) }), undo }); if (!was) router.go({ path: ['verwaltung', 'klassen', ...(cls.parentKey ? [cls.parentKey] : [])], query: {} }); };
  const menu: MenuItem[] = cls.active ? [{ key: 'off', label: w(was ? 'class.retire' : 'class.delete'), icon: 'trash', danger: true, disabled: was ? openBelow : used, run: drop }] : [{ key: 'on', label: w('attribute.restore'), icon: 'check', run: () => set({ active: true }) }];
  return <div className="panel">
    <div className="panelhead"><div className="grow"><h2>{label(cls.label)} <MarkBadge mark={markOf(draft, 'class', cls.key)} /></h2><p className="dim">{w('attribute.key', { key: cls.key })}, {w('class.parts', { n: showCount(count, locale) })}</p></div>{store && <Menu end items={menu} />}</div>
    {!cls.active && <Notice kind="calm">{w('class.isRetired')}</Notice>}{own.map((f, i) => <Notice key={i} kind={f.severity === 'error' ? 'bad' : undefined}>{label(f.message)}</Notice>)}
    <LabelFields value={cls.label} readOnly={readOnly} onChange={v => set({ label: v })} />
    <Field label={w('class.parent')} readOnly={readOnly}><Select clearable options={classTree(snapshot.classes).filter(x => (x.cls.active && !below.has(x.cls.key)) || x.cls.key === cls.parentKey).map(x => ({ value: x.cls.key, label: `${'\u2002'.repeat(x.level)}${label(x.cls.label)}` }))} value={cls.parentKey ?? null} onChange={v => set({ parentKey: v ?? undefined })} /></Field>
    <NameRule cls={cls} readOnly={readOnly} config={{ ...active, ...snapshot }} onChange={nameRule => set({ nameRule })} />
    <Field label={w('class.kind')} hint={w('class.kindHint')} readOnly={readOnly}><Select clearable={false} options={(['component', 'assembly', 'standard', 'raw', 'consumable', 'software'] as const).map(k => ({ value: k, label: w(`kind.${k}`) }))} value={cls.kind} onChange={v => { if (v) set({ kind: v as PartClass['kind'] }); }} /></Field>
    <Switch checked={cls.selectable} disabled={readOnly} onChange={selectable => set({ selectable })}>{w('class.selectable')}</Switch>
    <div className="pair"><Field label={w('class.numbers')} readOnly={readOnly}><Select clearable={false} options={snapshot.numberSchemes.filter(n => !['design', 'change'].includes(n.key)).map(n => ({ value: n.key, label: label(n.label), hint: n.pattern }))} value={cls.numberScheme} onChange={v => { if (v) set({ numberScheme: v }); }} /></Field>
      <Field label={w('class.revisions')} readOnly={readOnly}><Select clearable={false} options={snapshot.revisionSchemes.map(r => ({ value: r.key, label: label(r.label) }))} value={cls.revisionScheme} onChange={v => { if (v) set({ revisionScheme: v }); }} /></Field></div>
    <Field label={w('class.unit')} readOnly={readOnly}><Select clearable options={snapshot.units.map(u => ({ value: u.code, label: u.code, hint: label(u.label) }))} value={cls.defaultUnit ?? null} onChange={v => set({ defaultUnit: v ?? undefined })} /></Field>
  </div>;
}

/** Benennung als Text mit Platzhaltern, mit einem Beispiel aus einem vorhandenen Teil */
function NameRule({ cls, config, readOnly, onChange }: { cls: PartClass; config: Config; readOnly: boolean; onChange: (rule: string | undefined) => void }) {
  const { locale } = useSession(), w = useWords(), rule = cls.nameRule ?? '', [text, setText] = useState(() => rule ? readTemplate(rule) : ''), [formula, setFormula] = useState(text === null), keys = entriesOf(config, cls.key).map(e => e.def.key), options = [{ value: 'klasse', label: w('class.itself'), hint: 'klasse' }, ...useAttributeOptions(keys)];
  const sample = useCall('part', 'partsQuery', { body: { filters: [{ key: '$class', op: 'in', values: [cls.key] }], sort: [{ key: '$updated_at', dir: 'desc' }], columns: keys.slice(0, 60), facets: [], offset: 0, limit: 1 } }, { enabled: keys.length > 0, placeholderData: old => old }).data?.rows[0];
  const write = (v: string) => { setText(v); const next = writeTemplate(v); if (next !== null) onChange(next || undefined); }, parent = cls.parentKey ? nameRuleOf(config, cls.parentKey) : undefined, open = text !== null && writeTemplate(text) === null;
  return <section className="stack">
    {formula ? <Field label={w('class.nameFormula')} hint={w('class.nameFormulaHint')} readOnly={readOnly}><TextInput value={rule} onChange={v => onChange(v || undefined)} /></Field>
      : <Field label={w('class.nameRule')} hint={w('class.nameHint')} readOnly={readOnly} error={open ? w('class.nameOpen') : undefined}><TextInput value={text ?? ''} placeholder={parent ? w('class.nameParent', { rule: readTemplate(parent) ?? parent }) : w('class.nameNone')} onChange={write} /></Field>}
    {!readOnly && !formula && <Insert options={options} onPick={k => write(`${text ?? ''}{${k}}`)} />}
    {!readOnly && (formula ? readTemplate(rule) !== null : false) && <div><Button small kind="plain" onClick={() => { setText(readTemplate(rule)); setFormula(false); }}>{w('class.asTemplate')}</Button></div>}
    {sample && (rule || parent) && <p className="example"><span className="dim">{w('class.example', { number: sample.number })}</span> <strong>{buildName(config, cls.key, sample.attrs, locale)}</strong></p>}
    {cls.nameRule !== undefined && <p className="fieldhint">{w('class.namesStay')}</p>}
  </section>;
}
