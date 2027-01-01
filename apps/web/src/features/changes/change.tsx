// Eine Änderung: was sie ändert, was noch fehlt, was darüber betroffen ist und wer entschieden hat
import { useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Input } from '@plm/contracts';
import { Badge, Button, Checkbox, Menu, Notice, Select, State, useToasts, type MenuItem } from '@plm/ui';
import { useCommands, type Command } from '../../commands.ts';
import { showCount, showDay, showValue } from '../../format.ts';
import { Link, problemOf, useCall, useSession, useTitle } from '../../session.tsx';
import { useReferences } from '../parts/references.ts';
import { Waiting } from '../problem.tsx';
import { ChangeState, MissingLink, type Change, type Item } from './common.tsx';
import { EditChange, StepDialog, type Step } from './dialogs.tsx';

type Body = Omit<Input<'changePatch'>['body'], 'version'>;
const ACTIONS = ['revise', 'withdraw', 'replace'] as const, FIRST = 100;
const asked = (action: Item['action']) => action === 'new' ? 'revise' : action;

export function ChangePage({ id }: { id: number }) {
  const { client, config, label, locale, t } = useSession(), queries = useQueryClient(), toasts = useToasts(), input = { id, body: {} }, found = useCall('part', 'changeGet', input), people = useCall('config', 'people', { body: {} }).data, [open, setOpen] = useState<Step | 'edit' | null>(null), [busy, setBusy] = useState(false);
  const c = found.data, edit = c?.state === 'draft' && c.may.includes('change.edit'), decide = c?.state === 'in_review' && c.may.includes('change.approve'), name = (person: number | undefined) => people?.find(p => p.id === person)?.name ?? '…';
  useTitle(c && `${c.number} ${c.title}`);
  useCommands(useMemo((): Command[] => [...(edit ? [{ key: 'submit', label: t('changes.step.submit'), icon: 'check' as const, run: () => setOpen('submit') }, { key: 'edit', label: t('changes.editShort'), icon: 'edit' as const, run: () => setOpen('edit') }] : []), ...(decide && !c?.ownWork ? [{ key: 'approve', label: t('changes.step.approve'), icon: 'check' as const, run: () => setOpen('approve') }] : [])], [edit, decide, c?.ownWork, t]));
  if (!c) return <Waiting error={found.error} retry={found.refetch} />;
  const take = (next: Change) => { queries.setQueryData(['part', 'changeGet', input], next); void queries.invalidateQueries({ queryKey: ['part'] }); };
  const patch = async (body: Body, text?: string, undo?: (now: Change) => Body) => {
    setBusy(true);
    try {
      const next = await client.call('changePatch', { id, body: { ...body, version: c.version } });
      take(next);
      if (text) toasts.show({ text, ...(undo && { undo: async () => { const now = await client.call('changeGet', input); take(await client.call('changePatch', { id, body: { ...undo(now), version: now.version } })); } }) });
    } catch (e) { const p = problemOf(e); toasts.show({ tone: 'bad', text: p ? [label(p.message), ...(p.fields ?? []).map(f => label(f.message))].join(' ') : t('error.title') }); if (p?.code === 'conflict') void queries.invalidateQueries({ queryKey: ['part'] }); } finally { setBusy(false); }
  };
  const gaps = c.items.filter(i => i.missing.length), points = gaps.reduce((sum, i) => sum + i.missing.length, 0), defs = config.attributes.filter(a => Object.hasOwn(c.attrs, a.key)), reason = config.lists.find(l => l.key === 'aenderungsgrund')?.items.find(v => v.key === c.reasonKey);
  const fact = (title: string, value: ReactNode) => value !== undefined && value !== '' && <><dt>{title}</dt><dd>{value}</dd></>;
  return <article className="sheet change">
    <div className="top"><div className="grow"><p className="dim row"><span className="num">{c.number}</span><span>{label(config.areas.find(a => a.id === c.areaId)?.name)}</span><ChangeState state={c.state} /></p><h1>{c.title}</h1></div>
      <div className="row actions">{edit && <><Button icon="edit" onClick={() => setOpen('edit')}>{t('changes.editShort')}</Button><Button kind="main" disabled={!c.items.length || points > 0} onClick={() => setOpen('submit')}>{t('changes.step.submit')}</Button><Menu end items={[{ key: 'cancel', label: t('changes.step.cancel'), danger: true, run: () => setOpen('cancel') }]} /></>}
        {decide && <><Button onClick={() => setOpen('return')}>{t('changes.step.return')}</Button><Button kind="main" disabled={c.ownWork} onClick={() => setOpen('approve')}>{t('changes.step.approve')}</Button><Menu end items={[{ key: 'reject', label: t('changes.step.reject'), danger: true, run: () => setOpen('reject') }]} /></>}</div>
      {decide && c.ownWork && <div className="flow"><Notice kind="calm">{t('changes.ownWork')}</Notice></div>}
      {points > 0 && <div className="flow"><Notice>{points === 1 ? t('sheet.missingOne') : t('sheet.missing', { n: points })}{'. '}{t('changes.gapHint')}</Notice></div>}
      {c.state === 'draft' && !points && c.items.length > 0 && <div className="flow"><Notice kind="good">{t('changes.ready')}</Notice></div>}
      {c.state === 'approved' && c.effectiveOn && <div className="flow"><Notice kind="calm">{t('changes.waits', { day: showDay(c.effectiveOn, locale) })}</Notice></div>}</div>
    <div className="body"><div className="values">
      {c.description && <section className="group"><h2>{t('changes.description')}</h2><p className="said">{c.description}</p></section>}
      <Items {...{ change: c, edit: !!edit, busy, patch }} />
      <Impact {...{ change: c, edit: !!edit, busy, patch }} />
    </div><aside>
      <section><h2>{t('changes.details')}</h2><dl className="facts">{fact(t('changes.reason'), label(reason?.label))}{fact(t('changes.owner'), name(c.ownerId))}{fact(t('changes.due'), c.dueOn && showDay(c.dueOn, locale))}{fact(t('changes.effective'), c.effectiveOn && showDay(c.effectiveOn, locale))}{defs.map(d => <div key={d.key} className="pairrow"><dt>{label(d.label)}</dt><dd>{showValue(config, d, c.attrs[d.key]!, locale)}</dd></div>)}{fact(t('sheet.created'), <>{showDay(c.createdAt, locale)} · {name(c.createdBy)}</>)}{fact(t('changes.closed'), c.closedAt && showDay(c.closedAt, locale))}</dl></section>
      <section className="events"><h2>{t('changes.decisions')}</h2>{!c.approvals.length ? <p className="dim">{t('changes.decisionsNone')}</p> : <ol>{[...c.approvals].reverse().map(a => <li key={a.id}><p><b>{t(a.decision === 'approved' ? 'changes.wasApproved' : a.decision === 'rejected' ? 'changes.wasReturned' : 'changes.pending')}</b></p>{a.comment && <p className="said">„{a.comment}“</p>}<p className="dim">{a.decision ? `${showDay(a.decidedAt!, locale)} · ${name(a.decidedBy)}` : a.assigneeId !== undefined ? t('changes.waitsFor', { name: name(a.assigneeId) }) : t('changes.waitsForAll')}</p></li>)}</ol>}</section>
    </aside></div>
    {open === 'edit' ? <EditChange change={c} take={take} close={() => setOpen(null)} /> : open && <StepDialog change={c} step={open} take={take} close={() => setOpen(null)} />}
  </article>;
}

interface Part { change: Change; edit: boolean; busy: boolean; patch: (body: Body, text?: string, undo?: (now: Change) => Body) => Promise<void> }
function Items({ change, edit, busy, patch }: Part) {
  const { config, label, locale, t } = useSession(), references = useReferences(), [all, setAll] = useState(false), [onlyGaps, setOnly] = useState(false), states = new Map(config.states.map(s => [s.key, label(s.label)])), gaps = change.items.some(i => i.missing.length), list = onlyGaps && gaps ? change.items.filter(i => i.missing.length) : change.items, shown = all ? list : list.slice(0, FIRST);
  const add = (id: number, text: string) => patch({ addParts: [{ partId: id, action: 'revise' }] }, t('changes.addedOne', { name: text }), () => ({ removeParts: [id] }));
  const menu = (i: Item): (MenuItem | null)[] => { const now = asked(i.action); return [...ACTIONS.filter(a => a !== now && (a === 'revise' || i.fromRevisionId !== undefined)).map(a => ({ key: a, label: t(`changes.make.${a}`), disabled: busy, run: () => { void patch({ removeParts: [i.part.id], addParts: [{ partId: i.part.id, action: a }] }); } })), null,
    { key: 'remove', label: t('changes.remove'), icon: 'close', danger: true, disabled: busy, run: () => { void patch({ removeParts: [i.part.id] }, t('changes.removed', { number: i.part.number }), () => ({ addParts: [{ partId: i.part.id, action: now }] })); } }]; };
  return <section className="group"><h2>{t('changes.affected')}<span className="count">{showCount(change.items.length, locale)}</span></h2>
    {gaps && change.items.length > 10 && <Checkbox checked={onlyGaps} onChange={setOnly}>{t('changes.onlyGaps')}</Checkbox>}
    {!change.items.length && <p className="dim">{t(edit ? 'changes.emptyHint' : 'changes.empty')}</p>}
    <ul className="items">{shown.map((i, n) => i.part.hidden ? <li key={n}><div className="item"><span className="dim grow">{t('parts.hidden')}</span><Badge>{t(`changes.action.${i.action}`)}</Badge></div></li> : <li key={n}>
      <div className="item"><Link className="grow cut" to={['bauteile', String(i.part.id)]}><span className="num dim">{i.part.number}</span> <span className="strong">{i.part.name}</span></Link><span className="dim">{t('sheet.revision', { code: i.part.revision })}</span><State state={i.part.state}>{states.get(i.part.state)}</State><Badge>{t(`changes.action.${i.action}`)}</Badge>{i.fromRevisionId !== undefined && i.toRevisionId !== undefined && i.fromRevisionId !== i.toRevisionId && <Link className="button small" aria-label={t('changes.compareName', { number: i.part.number })} to={['bauteile', 'vergleich']} query={{ links: String(i.fromRevisionId), rechts: String(i.toRevisionId), von: String(i.part.id), nach: String(i.part.id) }}>{t('compare.open')}</Link>}{edit && <Menu small end items={menu(i)} />}</div>
      {i.missing.length > 0 && <p className="openpoints gaps">{i.missing.map((m, k) => <MissingLink key={k} item={m} />)}</p>}</li>)}</ul>
    {list.length > FIRST && <Button kind="plain" small onClick={() => setAll(!all)}>{all ? t('parts.less') : t('parts.more', { n: showCount(list.length - FIRST, locale) })}</Button>}
    {edit && <div className="addpart"><Select<number> label={t('changes.addPart')} placeholder={t('changes.addPart')} disabled={busy} load={(text, signal) => references.find('part', text, signal).then(rows => rows.filter(o => !change.items.some(i => i.part.id === o.value)))} value={null} onChange={(v, o) => { if (v !== null) void add(v, `${o?.hint ?? ''} ${o?.label ?? ''}`.trim()); }} /></div>}</section>;
}

/** Welche Baugruppen stecken darüber? Wer will, nimmt sie gleich mit auf. */
function Impact({ change, edit, busy, patch }: Part) {
  const { locale, t } = useSession(), found = useCall('part', 'changeImpact', { id: change.id, body: {} }, { enabled: change.items.length > 0, placeholderData: old => old }), [all, setAll] = useState(false), names = new Map(change.items.map(i => [i.part.id, i.part.number])), rows = found.data?.rows ?? [], shown = all ? rows : rows.slice(0, 20);
  if (!change.items.length) return null;
  return <section className="group"><h2>{t('changes.impact')}{found.data && <span className="count">{showCount(found.data.total, locale)}</span>}</h2><p className="dim">{t('changes.impactHint')}</p>
    {!found.data ? <Waiting error={found.error} retry={found.refetch} /> : !rows.length ? <p>{t('changes.impactNone')}</p> : <ul className="items">{shown.map((r, n) => <li key={n}><div className="item">{r.parent.hidden ? <span className="dim grow">{t('parts.hidden')}</span> : <Link className="grow cut" to={['struktur', String(r.parent.id)]}><span className="num dim">{r.parent.number}</span> <span className="strong">{r.parent.name}</span></Link>}
      <span className="dim cut">{r.level === 1 ? t('changes.direct') : t('changes.level', { n: r.level })}{' · '}{t('changes.via', { numbers: r.via.slice(0, 3).map(v => names.get(v)).filter(Boolean).join(', ') + (r.via.length > 3 ? ' …' : '') })}</span>{r.top && <Badge>{t('changes.top')}</Badge>}
      {r.inChange ? <Badge tone="good">{t('changes.inside')}</Badge> : edit && !r.parent.hidden && <Button small icon="plus" disabled={busy} aria-label={t('changes.takeName', { number: r.parent.number })} onClick={() => { void patch({ addParts: [{ partId: r.parent.id, action: 'revise' }] }, t('changes.addedOne', { name: `${r.parent.number} ${r.parent.name}` }), () => ({ removeParts: [r.parent.id] })); }}>{t('changes.take')}</Button>}</div></li>)}</ul>}
    {rows.length > 20 && <Button kind="plain" small onClick={() => setAll(!all)}>{all ? t('parts.less') : t('parts.more', { n: showCount(rows.length - 20, locale) })}</Button>}
    {all && found.data && found.data.total > rows.length && <p className="dim">{t('side.cut', { n: showCount(rows.length, locale) })}</p>}</section>;
}
