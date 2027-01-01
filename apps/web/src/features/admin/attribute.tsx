// Ein Attribut bearbeiten: Art, Werte, Pflicht, Bedingung, und darunter die Vorschau im Formular
import { useState } from 'react';
import type { AttributeDef, Config } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { AttributeField, Button, Chip, Field, LongText, Menu, MultiSelect, Notice, NumberInput, Segments, Select, Switch, TextInput, useToasts, type MenuItem } from '@plm/ui';
import { Link, useSession } from '../../session.tsx';
import { useReferences } from '../parts/references.ts';
import { FormPreview } from './form.tsx';
import { addItems, addList, addToClass, canBeUnique, classesWith, dropAttribute, isListed, isNumeric, moveRule, ownRules, removeFromClass, resetAttribute, setAttribute, setList, setRule, setType, TYPES, type DataType, type Rule } from './model.ts';
import { LabelFields, MarkBadge, UnitSelect, type Mark } from './parts.tsx';
import { ConditionEditor, FormulaInput } from './rules.tsx';
import { useDraft, useWords } from './words.ts';
import type { Snapshot } from '@plm/core/config-draft';

export function markOf(draft: ReturnType<typeof useDraft>, kind: 'attribute' | 'class' | 'list', key: string): Mark | undefined { const c = draft.changes.find(x => x.kind === kind && x.key === key); return c && (c.action === 'added' ? 'new' : c.action === 'retired' ? 'off' : 'changed'); }

export function AttributePanel({ attributeKey, classKey, gone }: { attributeKey: string; classKey?: string; /** das Attribut gehört nicht mehr hierher */ gone: () => void }) {
  const { config: active, label, t } = useSession(), w = useWords(), toasts = useToasts(), references = useReferences(), draft = useDraft(), { store, snapshot, live, look, findings } = draft, [adding, setAdding] = useState('');
  const def = look.defs.get(attributeKey)!, cls = classKey ? look.classes.get(classKey) : undefined, rule = cls?.attributes.find(r => r.attributeKey === attributeKey), off = !store, retired = def.state === 'retired', readOnly = off || retired;
  const edit = (change: (s: Snapshot) => Snapshot) => { store?.edit(change); }, set = (patch: { [K in keyof AttributeDef]?: AttributeDef[K] | undefined }) => edit(s => setAttribute(s, attributeKey, patch)), setR = (patch: { [K in keyof Rule]?: Rule[K] | undefined }) => edit(s => setRule(s, classKey!, attributeKey, patch));
  const told = (text: string, change: (s: Snapshot) => Snapshot) => { const undo = store!.edit(change); toasts.show({ text, undo }); };
  const was = live.attributes.find(a => a.key === attributeKey), list = snapshot.lists.find(l => l.key === def.listKey), items = list?.items.filter(i => i.active).sort((a, b) => a.sort - b.sort) ?? [], own = findings.filter(f => f.attributeKey === attributeKey && (!f.classKey || !classKey || f.classKey === classKey)), config: Config = { ...active, ...snapshot }, name = label(def.label);
  const readable = cls ? entriesOf(snapshot, cls.key).map(e => e.def.key).filter(k => k !== attributeKey) : snapshot.attributes.filter(a => a.key !== attributeKey).map(a => a.key);
  const users = classesWith(snapshot, attributeKey), inherited = rule?.inheritedFrom ? look.classes.get(rule.inheritedFrom) : undefined, mark = markOf(draft, 'attribute', attributeKey);
  const addValues = () => { const parts = adding.split(/[;\n\t]+/).map(x => x.trim()).filter(Boolean); if (!parts.length || !list) return; edit(s => setList(s, list.key, l => addItems(l, parts))); setAdding(''); };
  const scope = (next: AttributeDef['scope']) => { const added = next.find(s => !def.scope.includes(s)), kept = added === 'part' ? next.filter(s => s !== 'revision') : added === 'revision' ? next.filter(s => s !== 'part') : next; if (kept.length) edit(s => { const out = setAttribute(s, attributeKey, { scope: kept }), d = out.attributes.find(a => a.key === attributeKey)!; return d.isUnique && !canBeUnique(d) ? setAttribute(out, attributeKey, { isUnique: false }) : out; }); };
  const overrides = !!cls && !!rule && !rule.inheritedFrom && !!cls.parentKey && !!look.classes.get(cls.parentKey)?.attributes.some(r => r.attributeKey === attributeKey), position = cls ? ownRules(cls).findIndex(r => r.attributeKey === attributeKey) : -1;
  const menu: (MenuItem | null)[] = [
    ...(cls && rule && !rule.inheritedFrom ? [{ key: 'up', label: w('attribute.up'), icon: 'up' as const, disabled: position <= 0, run: () => edit(s => moveRule(s, cls.key, attributeKey, -1)) }, { key: 'down', label: w('attribute.down'), icon: 'down' as const, disabled: position >= ownRules(cls).length - 1, run: () => edit(s => moveRule(s, cls.key, attributeKey, 1)) },
      { key: 'out', label: w(overrides ? 'attribute.inheritAgain' : 'attribute.remove', { name: label(cls.label) }), icon: 'minus' as const, run: () => { told(w('attribute.removed', { name, class: label(cls.label) }), s => removeFromClass(s, cls.key, attributeKey)); if (!overrides) gone(); } }, null] : []),
    ...(was && mark ? [{ key: 'reset', label: w('attribute.reset'), icon: 'undo' as const, run: () => told(w('attribute.resetDone', { name }), s => resetAttribute(s, live, attributeKey)) }] : []),
    retired ? { key: 'on', label: w('attribute.restore'), icon: 'check' as const, run: () => set({ state: 'active' }) } : { key: 'off', label: w(was ? 'attribute.retire' : 'attribute.delete'), icon: 'trash' as const, danger: true, run: () => { told(w(was ? 'attribute.retired' : 'attribute.deleted', { name }), s => dropAttribute(s, live, attributeKey)); if (!was) gone(); } },
  ];
  const filter = !def.filterable ? 'off' : def.facet ? 'facet' : 'search', numeric = isNumeric(def.dataType), ruleOff = readOnly || !rule;
  return <div className="panel" key={attributeKey}>
    <div className="panelhead"><div className="grow"><h2>{name} <MarkBadge mark={mark} /></h2><p className="dim">{w('attribute.key', { key: def.key })}</p></div>{!off && <Menu end items={menu} />}</div>
    {retired && <Notice kind="calm">{w('attribute.isRetired')}</Notice>}
    {own.map((f, i) => <Notice key={i} kind={f.severity === 'error' ? 'bad' : undefined}>{label(f.message)}</Notice>)}
    {!off && was && was.dataType !== def.dataType && <Notice>{w('attribute.typeChanged', { type: t(`type.${was.dataType}`) })}</Notice>}
    <LabelFields value={def.label} readOnly={readOnly} onChange={v => set({ label: v })} />
    <Field label={w('attribute.type')} readOnly={readOnly} required><Select options={TYPES.map(x => ({ value: x, label: t(`type.${x}`), hint: w(`type.${x}`) }))} value={def.dataType} onChange={v => { if (v) edit(s => setType(s, attributeKey, v as DataType)); }} /></Field>
    {isListed(def.dataType) && <>
      <Field label={w('attribute.list')} readOnly={readOnly} required><Select options={snapshot.lists.filter(l => l.active || l.key === def.listKey).map(l => ({ value: l.key, label: label(l.label), hint: w('list.count', { n: l.items.filter(i => i.active).length }) }))} value={def.listKey ?? null} onChange={v => edit(s => setAttribute(s, attributeKey, { listKey: v ?? undefined }))} /></Field>
      {!readOnly && !list && <div><Button small icon="plus" onClick={() => { edit(s => { const made = addList(s, def.label.de || def.key); return setAttribute(made.snapshot, attributeKey, { listKey: made.key }); }); }}>{w('attribute.newList', { name })}</Button></div>}
      {list && <section className="stack" aria-label={w('attribute.values')}><div className="row"><span className="fieldlabel grow">{w('attribute.values')} · {items.length}</span><Link to={['verwaltung', 'listen', list.key]}>{w('attribute.openList')}</Link></div>
        <div className="valuechips">{items.slice(0, 12).map(i => <Chip key={i.key}>{i.color && <i className="swatch" style={{ background: i.color }} />}{label(i.label)}</Chip>)}{items.length > 12 && <span className="dim">{w('attribute.more', { n: items.length - 12 })}</span>}</div>
        {!readOnly && <form className="row" onSubmit={e => { e.preventDefault(); addValues(); }}><TextInput label={w('attribute.addValue')} placeholder={w('attribute.addValueHint')} value={adding} onChange={setAdding} /><Button icon="plus" disabled={!adding.trim()} onClick={addValues}>{w('add')}</Button><button type="submit" hidden /></form>}
        {snapshot.attributes.filter(a => a.listKey === list.key && a.key !== attributeKey && a.state === 'active').length > 0 && <p className="fieldhint">{w('attribute.listShared', { names: snapshot.attributes.filter(a => a.listKey === list.key && a.key !== attributeKey && a.state === 'active').map(a => label(a.label)).join(', ') })}</p>}</section>}
    </>}
    {(numeric || def.dataType === 'computed') && <div className="pair"><Field label={w('attribute.unit')} readOnly={readOnly}><UnitSelect value={def.unit} onChange={unit => set({ unit })} /></Field>{def.dataType !== 'integer' && <Field label={w('attribute.decimals')} readOnly={readOnly}><NumberInput integer value={def.decimals ?? null} onChange={v => { if (v === null || (v >= 0 && v <= 10)) set({ decimals: v ?? undefined }); }} /></Field>}</div>}
    {numeric && <div className="pair"><Field label={w('attribute.min')} readOnly={readOnly}><NumberInput unit={def.unit} value={def.minValue ?? null} onChange={v => set({ minValue: v ?? undefined })} /></Field><Field label={w('attribute.max')} readOnly={readOnly}><NumberInput unit={def.unit} value={def.maxValue ?? null} onChange={v => set({ maxValue: v ?? undefined })} /></Field></div>}
    {def.dataType === 'reference' && <Field label={w('attribute.target')} readOnly={readOnly}><Segments label={w('attribute.target')} disabled={readOnly} value={def.refTarget} options={(['part', 'design', 'user'] as const).map(v => ({ value: v, label: w(`target.${v}`) }))} onChange={refTarget => set({ refTarget })} /></Field>}
    {def.dataType === 'computed' && <FormulaInput label={w('attribute.formula')} hint={w('attribute.formulaHint')} value={def.formula ?? ''} keys={readable} readOnly={readOnly} onChange={formula => set({ formula })} />}

    {cls && rule && inherited && <div className="inherit"><p>{w('rule.inherited', { name: label(inherited.label) })}</p>{!readOnly && <Button small onClick={() => edit(s => addToClass(s, cls.key, attributeKey))}>{w('rule.override')}</Button>}</div>}
    {cls && rule && <fieldset className="rules" disabled={!!inherited}><legend>{w('rule.title', { name: label(cls.label) })}</legend>
      {def.dataType !== 'computed' && <Field label={w('rule.required')} readOnly={ruleOff || !!inherited}><Select clearable={false} options={[{ value: '', label: w('required.never') }, ...(['in_work', 'in_review', 'released'] as const).map(v => ({ value: v, label: w(`required.${v}`) }))]} value={rule.requiredFrom ?? ''} onChange={v => setR({ requiredFrom: (v || undefined) as Rule['requiredFrom'] })} /></Field>}
      {isListed(def.dataType) && items.length > 0 && <Field label={w('rule.allowed')} readOnly={ruleOff || !!inherited}><MultiSelect placeholder={w('rule.allowedAll')} options={items.map(i => ({ value: i.key, label: label(i.label) }))} value={rule.allowed ?? []} onChange={v => setR({ allowed: v.length ? v : undefined })} /></Field>}
      {numeric && <div className="pair"><Field label={w('rule.min')} readOnly={ruleOff || !!inherited}><NumberInput unit={def.unit} value={rule.minValue ?? null} onChange={v => setR({ minValue: v ?? undefined })} /></Field><Field label={w('rule.max')} readOnly={ruleOff || !!inherited}><NumberInput unit={def.unit} value={rule.maxValue ?? null} onChange={v => setR({ maxValue: v ?? undefined })} /></Field></div>}
      {def.dataType !== 'computed' && !def.isUnique && <AttributeField key={`${def.dataType} ${def.listKey}`} config={config} references={references} def={{ ...def, label: { de: w('rule.default'), en: w('rule.default') }, help: undefined } as never} rule={{ ...rule, attributeKey }} readOnly={ruleOff || !!inherited} value={rule.defaultValue ?? null} onChange={v => setR({ defaultValue: v ?? undefined })} />}
    </fieldset>}

    <ConditionEditor key={`bedingung ${attributeKey}`} value={def.visibleIf} keys={readable} readOnly={readOnly} onChange={visibleIf => set({ visibleIf })} />
    <Field label={w('attribute.filter')} readOnly={readOnly}><Segments label={w('attribute.filter')} disabled={readOnly} value={filter} options={[{ value: 'facet', label: w('filter.facet') }, { value: 'search', label: w('filter.search') }, { value: 'off', label: w('filter.off') }]} onChange={v => set({ filterable: v !== 'off', facet: v === 'facet' })} /></Field>
    <Switch checked={def.editableAfterRelease} disabled={readOnly} onChange={editableAfterRelease => set({ editableAfterRelease })}>{w('attribute.afterRelease')}</Switch>

    <section className="tryout"><h3>{w('preview.title')}</h3><FormPreview key={`vorschau ${attributeKey}`} classKey={classKey ?? users[0]?.key} attributeKey={attributeKey} /><p className="fieldhint">{w('preview.hint')}</p></section>

    <details className="moresettings"><summary>{w('attribute.moreSettings')}</summary><div className="stack">
      {canBeUnique({ ...def, scope: ['part'] }) && <Switch checked={def.isUnique} disabled={readOnly || !canBeUnique(def)} onChange={isUnique => set({ isUnique })}>{w('attribute.unique')}</Switch>}
      <Field label={w('attribute.scope')} hint={w('attribute.scopeHint')} readOnly={readOnly}><MultiSelect options={(['revision', 'part', 'ebom_line', 'design', 'change'] as const).map(v => ({ value: v, label: w(`scope.${v}`) }))} value={def.scope} onChange={scope} /></Field>
      <Field label={w('attribute.group')} readOnly={readOnly}><Select clearable options={snapshot.groups.map(g => ({ value: g.key, label: label(g.label) }))} value={def.groupKey ?? null} onChange={v => set({ groupKey: v ?? undefined })} /></Field>
      <div className="pair"><Field label={w('attribute.help')} readOnly={readOnly}><LongText value={def.help?.de ?? ''} maxLength={500} onChange={v => set({ help: v || def.help?.en ? { ...def.help, de: v } : undefined })} /></Field><Field label={w('attribute.helpEn')} readOnly={readOnly}><LongText value={def.help?.en ?? ''} maxLength={500} onChange={v => set({ help: v || def.help?.de ? { de: def.help?.de ?? '', ...(v && { en: v }) } : undefined })} /></Field></div>
      {(def.dataType === 'text' || def.dataType === 'longtext') && <div className="pair"><Field label={w('attribute.maxLength')} readOnly={readOnly}><NumberInput integer value={def.maxLength ?? null} onChange={v => set({ maxLength: v ?? undefined })} /></Field><Field label={w('attribute.pattern')} hint={w('attribute.patternHint')} readOnly={readOnly}><TextInput value={def.pattern ?? ''} maxLength={500} onChange={v => set({ pattern: v || undefined })} /></Field></div>}
      {def.dataType === 'date' && <Field label={w('attribute.remind')} readOnly={readOnly}><NumberInput integer unit={w('attribute.days')} value={def.remindDays ?? null} onChange={v => { if (v === null || v >= 0) set({ remindDays: v ?? undefined }); }} /></Field>}
      {def.dataType !== 'computed' && <Field label={w('attribute.origin')} hint={def.origin === 'manual' ? undefined : w('attribute.originHint')} readOnly={readOnly}><Segments label={w('attribute.origin')} disabled={readOnly} value={def.origin} options={(['manual', 'cad', 'erp'] as const).map(v => ({ value: v, label: w(`origin.${v}`) }))} onChange={origin => set({ origin })} /></Field>}
      {(['readRoles', 'writeRoles'] as const).map(k => <Field key={k} label={w(`attribute.${k}`)} readOnly={readOnly}><MultiSelect placeholder={w('attribute.allRoles')} options={active.roles.map(r => ({ value: r.key, label: label(r.label) }))} value={def[k] ?? []} onChange={v => set({ [k]: v.length ? v : undefined })} /></Field>)}
      <p className="dim">{users.length ? w('attribute.usedIn', { names: users.map(c => label(c.label)).join(', ') }) : w('attribute.unused')}</p>
    </div></details>
  </div>;
}
