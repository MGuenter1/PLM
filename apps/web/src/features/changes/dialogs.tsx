// Dialoge rund um Änderungen: anlegen, bearbeiten, Teile aufnehmen, einreichen, entscheiden
import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Attrs, AttrValue, Input, PartRow } from '@plm/contracts';
import { AttributeField, Button, Checkbox, DateInput, Dialog, Field, Loading, LongText, Notice, Segments, Select, TextInput, useToasts } from '@plm/ui';
import { showCount, showDay } from '../../format.ts';
import { problemOf, useCall, useSession } from '../../session.tsx';
import { Trouble, useAction } from '../parts/actions.tsx';
import { useReferences } from '../parts/references.ts';
import { changeAreas, changePlace, type Change } from './common.tsx';

type Body = Input<'changePatch'>['body'];
interface Draft { title: string; description: string; reasonKey: string | null; areaId: number | null; ownerId: number | null; dueOn: string | null; effectiveOn: string | null; attrs: Record<string, AttrValue | null> }
const MAX_PARTS = 500;

function useFields(start: Draft) {
  const session = useSession(), { config, label, t } = session, references = useReferences(), people = useCall('config', 'people', { body: {} }).data ?? [], [draft, setDraft] = useState(start), set = (next: Partial<Draft>) => setDraft(old => ({ ...old, ...next }));
  const reasons = config.lists.find(l => l.key === 'aenderungsgrund')?.items.filter(v => v.active) ?? [], defs = config.attributes.filter(a => a.state === 'active' && a.scope.includes('change') && a.dataType !== 'computed');
  const fields = (error: unknown) => {
    const errors = problemOf(error)?.fields ?? [], of = (path: string) => { const e = errors.find(f => f.path === path); return e && label(e.message); };
    return <><Field label={t('changes.title')} required error={of('title')}><TextInput value={draft.title} maxLength={200} onChange={title => set({ title })} /></Field>
      <Field label={t('changes.description')} error={of('description')}><LongText value={draft.description} maxLength={10_000} onChange={description => set({ description })} /></Field>
      <div className="pair"><Field label={t('changes.reason')} error={of('reasonKey')}><Select options={reasons.map(v => ({ value: v.key, label: label(v.label) }))} value={draft.reasonKey} onChange={reasonKey => set({ reasonKey })} /></Field>
        <Field label={t('changes.owner')} error={of('ownerId')}><Select<number> options={people.filter(p => p.active).map(p => ({ value: p.id, label: p.name }))} value={draft.ownerId} clearable={false} onChange={ownerId => set({ ownerId })} /></Field>
        <Field label={t('changes.due')} error={of('dueOn')}><DateInput value={draft.dueOn} onChange={dueOn => set({ dueOn })} /></Field>
        <Field label={t('changes.effective')} hint={t('changes.effectiveHint')} error={of('effectiveOn')}><DateInput value={draft.effectiveOn} onChange={effectiveOn => set({ effectiveOn })} /></Field>
        <Field label={t('parts.area')} error={of('areaId')}><Select<number> options={changeAreas(session).map(a => ({ value: a.id, label: label(a.name) }))} value={draft.areaId} clearable={false} onChange={areaId => set({ areaId })} /></Field>
        {defs.map(def => <AttributeField key={def.key} config={config} def={def} value={draft.attrs[def.key] ?? null} references={references} error={of(def.key)} onChange={v => set({ attrs: { ...draft.attrs, [def.key]: v } })} />)}</div></>;
  };
  /** Nur was sich geändert hat, damit niemand fremde Eingaben überschreibt */
  const body = (from?: Draft): Omit<Body, 'version'> => {
    const out: Omit<Body, 'version'> = {}, differs = (key: keyof Draft) => !from || from[key] !== draft[key];
    if (differs('title')) out.title = draft.title; if (differs('description') && (from || draft.description)) out.description = draft.description; if (differs('reasonKey') && (from || draft.reasonKey)) out.reasonKey = draft.reasonKey;
    if (differs('areaId') && draft.areaId !== null) out.areaId = draft.areaId; if (differs('ownerId') && draft.ownerId !== null) out.ownerId = draft.ownerId;
    if (differs('dueOn') && (from || draft.dueOn)) out.dueOn = draft.dueOn; if (differs('effectiveOn') && (from || draft.effectiveOn)) out.effectiveOn = draft.effectiveOn;
    const changed = Object.entries(draft.attrs).filter(([k, v]) => JSON.stringify(v) !== JSON.stringify(from?.attrs[k] ?? null));
    if (changed.length) out.set = Object.fromEntries(changed);
    return out;
  };
  return { draft, fields, body, dirty: JSON.stringify(draft) !== JSON.stringify(start) };
}

export function NewChange({ close }: { close: () => void }) {
  const session = useSession(), { client, config, router, t } = session, queries = useQueryClient(), { busy, error, run } = useAction(), areas = changeAreas(session);
  const form = useFields({ title: '', description: '', reasonKey: null, areaId: areas[0]?.id ?? null, ownerId: config.me.id, dueOn: null, effectiveOn: null, attrs: {} });
  const go = () => run(async () => { const made = await client.call('changeCreate', { body: form.body() }); void queries.invalidateQueries({ queryKey: ['part', 'changeList'] }); router.go(changePlace(made.id)); });
  return <Dialog open onClose={close} keep={form.dirty} title={t('changes.new')} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="main" busy={busy} disabled={!form.draft.title.trim()} onClick={() => { void go(); }}>{t('action.create')}</Button></>}><div className="form">{form.fields(error)}<Trouble error={error} /></div></Dialog>;
}
const draftOf = (c: Change): Draft => ({ title: c.title, description: c.description, reasonKey: c.reasonKey ?? null, areaId: c.areaId, ownerId: c.ownerId, dueOn: c.dueOn ?? null, effectiveOn: c.effectiveOn ?? null, attrs: c.attrs as Attrs });
export function EditChange({ change, close, take }: { change: Change; close: () => void; take: (next: Change) => void }) {
  const { client, t } = useSession(), [start] = useState(() => draftOf(change)), form = useFields(start), { busy, error, run } = useAction();
  const go = () => run(async () => { take(await client.call('changePatch', { id: change.id, body: { ...form.body(start), version: change.version } })); close(); });
  return <Dialog open onClose={close} keep={form.dirty} title={t('changes.edit', { number: change.number })} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="main" busy={busy} disabled={!form.dirty || !form.draft.title.trim()} onClick={() => { void go(); }}>{t('action.apply')}</Button></>}><div className="form">{form.fields(error)}<Trouble error={error} /></div></Dialog>;
}

/** Nimmt ausgewählte Bauteile in eine Änderung auf, neu oder vorhanden. Zeigt vorher, was mit ihnen geschieht. */
export default function AddToChange({ load, close, done }: { load: () => Promise<PartRow[]>; close: () => void; done: () => void }) {
  const session = useSession(), { client, locale, router, t } = session, queries = useQueryClient(), toasts = useToasts(), { busy, error, run } = useAction(), loading = useAction(), [rows, setRows] = useState<PartRow[] | null>(null), [kind, setKind] = useState<'old' | 'new'>(), [target, setTarget] = useState<number | null>(null), [title, setTitle] = useState('');
  const areas = new Set(changeAreas(session).map(a => a.id)), drafts = useCall('part', 'changeList', { state: 'draft', limit: 100, body: {} }), options = (drafts.data ?? []).filter(c => areas.has(c.areaId)), mode = kind ?? (options.length ? 'old' : 'new');
  useEffect(() => { void loading.run(async () => { setRows(await load()); }); }, []);
  const n = (v: number) => showCount(v, locale), count = (...states: string[]) => rows?.filter(r => states.includes(r.state)).length ?? 0, review = count('in_review'), good = rows?.filter(r => r.state !== 'in_review') ?? [], revise = good.length - count('in_work');
  const go = () => run(async () => {
    const addParts = good.map(r => ({ partId: r.id, action: 'revise' as const })), made = mode === 'old' ? await client.call('changePatch', { id: target!, body: { addParts } }) : await client.call('changeCreate', { body: { title: title.trim(), addParts } });
    void queries.invalidateQueries({ queryKey: ['part'] }); close(); done(); router.go(changePlace(made.id));
    toasts.show({ text: t('changes.added', { n: n(good.length), number: made.number }) });
  });
  return <Dialog open onClose={close} title={t('changes.addTo')} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="main" busy={busy} disabled={!good.length || good.length > MAX_PARTS || (mode === 'old' ? target === null : !title.trim())} onClick={() => { void go(); }}>{t('changes.add')}</Button></>}><div className="form">
    {options.length > 0 && <Segments label={t('changes.addTo')} value={mode} onChange={setKind} options={[{ value: 'old', label: t('changes.existing') }, { value: 'new', label: t('changes.new') }]} />}
    {mode === 'old' ? <Field label={t('changes.one')} required><Select<number> options={options.map(c => ({ value: c.id, label: c.title, hint: c.number }))} value={target} onChange={setTarget} /></Field> : <Field label={t('changes.title')} required><TextInput value={title} maxLength={200} onChange={setTitle} /></Field>}
    {rows ? <ul className="plan">{count('in_work') > 0 && <li>{t('changes.planWork', { n: n(count('in_work')) })}</li>}{revise > 0 && <li>{t('changes.planRevise', { n: n(revise) })}</li>}{review > 0 && <li>{t('changes.planReview', { n: n(review) })}</li>}</ul> : loading.error ? null : <Loading>{t('loading')}</Loading>}
    {good.length > MAX_PARTS && <Notice>{t('changes.tooMany', { n: n(MAX_PARTS) })}</Notice>}<Trouble error={loading.error ?? error} /></div></Dialog>;
}

export type Step = 'submit' | 'approve' | 'return' | 'reject' | 'cancel';
const TO = { submit: 'in_review', approve: 'approved', return: 'draft', reject: 'rejected', cancel: 'cancelled' } as const;
export function StepDialog({ change, step, close, take }: { change: Change; step: Step; close: () => void; take: (next: Change) => void }) {
  const { client, config, locale, t } = useSession(), toasts = useToasts(), queries = useQueryClient(), references = useReferences(), { busy, error, run } = useAction(), [comment, setComment] = useState(''), [who, setWho] = useState<{ id: number; name: string } | null>(null), [sure, setSure] = useState(false);
  const needed = step === 'return' || step === 'reject', fresh = change.items.filter(i => i.toRevisionId !== undefined).length, gone = change.items.filter(i => i.action === 'withdraw').length, ending = change.items.filter(i => i.action === 'replace').length, n = (v: number) => showCount(v, locale);
  const go = () => run(async () => {
    const next = await client.call('changeTransition', { id: change.id, body: { version: change.version, to: TO[step], ...(comment.trim() && { comment: comment.trim() }), ...(who && { assigneeId: who.id }) } }).catch(e => { if (problemOf(e)?.code === 'conflict') void queries.invalidateQueries({ queryKey: ['part'] }); throw e; });
    take(next); toasts.show({ text: t(`changes.done.${step}`, { number: change.number }) }); close();
  });
  return <Dialog open onClose={close} keep={!!comment} title={`${t(`changes.step.${step}`)}: ${change.number}`} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind={step === 'reject' || step === 'cancel' ? 'danger' : 'main'} busy={busy} disabled={(needed && !comment.trim()) || (step === 'approve' && !sure)} onClick={() => { void go(); }}>{t(`changes.step.${step}`)}</Button></>}><div className="form">
    <p>{t(`changes.hint.${step}`)}</p>
    {step === 'approve' && <ul className="plan">{fresh > 0 && <li>{t('changes.planRelease', { n: n(fresh) })}</li>}{gone > 0 && <li>{t('changes.planWithdraw', { n: n(gone) })}</li>}{ending > 0 && <li>{t('changes.planEnd', { n: n(ending) })}</li>}{change.effectiveOn && <li>{t('changes.planFrom', { day: showDay(change.effectiveOn, locale) })}</li>}</ul>}
    {step === 'submit' && <Field label={t('changes.assignee')} hint={t('changes.assigneeHint')}><Select<number> load={(text, signal) => references.find('user', text, signal)} value={who?.id ?? null} shown={who?.name} onChange={(v, o) => setWho(v === null ? null : { id: v, name: o?.label ?? '' })} /></Field>}
    <Field label={t('action.comment')} required={needed}><LongText value={comment} maxLength={2000} onChange={setComment} /></Field>
    {step === 'approve' && <div className="sign"><Checkbox checked={sure} onChange={setSure}>{t('changes.sign', { name: config.me.displayName })}</Checkbox><p className="dim">{t('changes.signHint')}</p></div>}
    <Trouble error={error} /></div></Dialog>;
}
