// Was sich mit einem Teil und seiner Revision tun lässt: Status wechseln, neue Revision, Klasse, Bereich, Ersetzen, Zusammenführen, Löschen.
import { useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Output, PartRow } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { Button, Checkbox, Dialog, Field, LongText, Menu, Notice, Select, useToasts, type MenuItem } from '@plm/ui';
import { useCommands, type Command } from '../../commands.ts';
import { showCount } from '../../format.ts';
import { Link, problemOf, useSession, type Session } from '../../session.tsx';
import { useSigning } from '../../signature.tsx';
import { attrsOf, editable, type Detail } from './edit.ts';
import { useReferences } from './references.ts';
import { useValueTexts, type Saver } from './saver.tsx';

type Transition = Session['config']['transitions'][number];
type Missing = Detail['revision']['missing'];
type Open = { kind: 'step'; step: Transition } | { kind: 'revision' } | { kind: 'class' } | { kind: 'area' } | { kind: 'replace' } | { kind: 'merge' } | { kind: 'delete' };

/** Verständlicher Fehler in einem Dialog, mit dem, was noch fehlt */
export function Trouble({ error }: { error: unknown }) {
  const { label, t } = useSession(), problem = problemOf(error);
  if (!error) return null;
  const missing = (problem?.current as { missing?: Missing } | undefined)?.missing ?? [];
  return <Notice kind="bad">{problem ? label(problem.message) : t('error.title')}{problem?.fields?.map((f, i) => <div key={i}>{label(f.message)}</div>)}{missing.slice(0, 8).map((m, i) => <div key={i}>{m.partId ? <Link to={['bauteile', String(m.partId)]} query={m.attributeKey ? { feld: m.attributeKey } : {}}>{label(m.message)}</Link> : label(m.message)}</div>)}{missing.length > 8 && <div>{t('parts.more', { n: missing.length - 8 })}</div>}</Notice>;
}
export function AffectedList({ rows }: { rows: PartRow[] }) {
  const { locale, t } = useSession();
  return rows.length ? <><p className="strong">{t('action.affected', { n: showCount(rows.length, locale) })}</p><ul className="links affected">{rows.slice(0, 50).map(r => <li key={r.revisionId}><Link to={['bauteile', String(r.id)]}><span className="num dim">{r.number}</span><span className="cut grow">{r.name}</span><span className="dim">{t('sheet.revision', { code: r.revision })}</span></Link></li>)}</ul></> : <p>{t('action.affectedNone')}</p>;
}

export function Actions({ detail, saver, bundled, extra }: { detail: Detail; saver: Saver; /** gehört zu einer offenen Änderung, dann wird nur dort geprüft und freigegeben */ bundled: boolean; extra?: ReactNode }) {
  const { config, label, router, t } = useSession(), [open, setOpen] = useState<Open | null>(null), { part, revision } = detail, can = editable(config, detail), latest = revision.id === part.latestRevisionId;
  const steps = config.transitions.filter(s => s.from === revision.state && s.permission !== 'system' && part.may.includes(s.permission as 'read') && part.mergedInto === undefined && (!bundled || s.to === 'withdrawn')), forward = steps.filter(s => s.to === 'in_review' || s.to === 'released'), back = steps.filter(s => !forward.includes(s));
  const state = config.states.find(s => s.key === part.revisions.find(r => r.id === part.latestRevisionId)?.state), revise = can.part && !!state && !state.editable && state.key !== 'in_review';
  const items: (MenuItem | null)[] = [
    ...(part.may.includes('part.edit') ? [{ key: 'kopie', label: t('action.copy'), icon: 'copy' as const, run: () => router.go({ path: ['bauteile', 'neu'], query: { kopie: String(revision.id), von: String(part.id) } }) }] : []),
    ...(part.may.includes('ebom.edit') && part.mergedInto === undefined ? [{ key: 'ersetzen', label: t('action.replace'), icon: 'compare' as const, run: () => setOpen({ kind: 'replace' }) }] : []),
    ...(can.part ? [{ key: 'zusammen', label: t('action.merge'), run: () => setOpen({ kind: 'merge' }) }, null, ...(latest && can.revision ? [{ key: 'klasse', label: t('action.class'), run: () => setOpen({ kind: 'class' }) }] : []), { key: 'bereich', label: t('action.area'), run: () => setOpen({ kind: 'area' }) }, null] : []),
    ...back.map((step): MenuItem => ({ key: step.to, label: label(step.label), danger: step.to === 'withdrawn', run: () => setOpen({ kind: 'step', step }) })),
    ...(can.part && part.releasedRevisionId === undefined ? [{ key: 'loeschen', label: t('action.delete'), icon: 'trash' as const, danger: true, run: () => setOpen({ kind: 'delete' }) }] : []),
  ];
  while (items.length && !items.at(-1)) items.pop();
  useCommands(useMemo((): Command[] => [
    ...forward.map(step => ({ key: `step-${step.to}`, label: label(step.label), icon: 'check' as const, run: () => setOpen({ kind: 'step', step }) })),
    ...(revise ? [{ key: 'revise', label: t('action.revise'), icon: 'plus' as const, run: () => setOpen({ kind: 'revision' }) }] : []),
  ], [revision.id, revision.state, bundled, revise, part.may, label, t]));
  const close = () => setOpen(null);
  return <div className="row actions">{extra}
    {revise && <Button icon="plus" onClick={() => setOpen({ kind: 'revision' })}>{t('action.revise')}</Button>}
    {back.filter(s => s.to === 'in_work').map(step => <Button key={step.to} onClick={() => setOpen({ kind: 'step', step })}>{label(step.label)}</Button>)}
    {forward.map(step => <Button key={step.to} kind="main" onClick={() => setOpen({ kind: 'step', step })}>{label(step.label)}</Button>)}
    {items.length > 0 && <Menu end items={items} />}
    {open?.kind === 'step' && <StepDialog {...{ detail, saver, close }} step={open.step} />}
    {open?.kind === 'revision' && <ReviseDialog {...{ detail, saver, close }} />}
    {(open?.kind === 'class' || open?.kind === 'area') && <MoveDialog {...{ detail, saver, close }} what={open.kind} />}
    {(open?.kind === 'replace' || open?.kind === 'merge') && <SwapDialog {...{ detail, close }} merge={open.kind === 'merge'} />}
    {open?.kind === 'delete' && <DeleteDialog {...{ detail, close }} />}
  </div>;
}
interface DialogProps { detail: Detail; saver: Saver; close: () => void }
/** Führt eine Aktion aus und hält Fehler fest, damit der Dialog sie zeigen kann */
export function useAction() {
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(null);
  return { busy, error, run: async (work: () => Promise<void>) => { setBusy(true); setError(null); try { await work(); } catch (e) { setError(e); } finally { setBusy(false); } } };
}

function StepDialog({ detail, step, saver, close }: DialogProps & { step: Transition }) {
  const { client, config, label, look, t } = useSession(), toasts = useToasts(), queries = useQueryClient(), [comment, setComment] = useState(''), [below, setBelow] = useState(false), signing = useSigning(step.signature, false), { busy, error, run } = useAction(), { part, revision } = detail;
  const assembly = look.classes.get(part.classKey)?.kind === 'assembly' && (step.to === 'in_review' || step.to === 'released'), strong = step.to === 'withdrawn';
  const go = () => run(async () => {
    // Die Version, die hier zu sehen ist: hat sich inzwischen etwas geändert, soll man es vor dem Freigeben sehen
    saver.take(await client.call('revisionTransition', { id: revision.id, body: { version: revision.version, to: step.to, ...await signing.proof(), ...(comment.trim() && { comment: comment.trim() }), ...(below && { withChildren: true }) } }).catch(e => { if (problemOf(e)?.code === 'conflict') void queries.invalidateQueries({ queryKey: ['part', 'partGet'] }); throw e; }));
    void queries.invalidateQueries({ queryKey: ['part'] });
    toasts.show({ text: t('action.stepDone', { name: `${part.number} ${revision.code}`, state: label(config.states.find(s => s.key === step.to)?.label) }) }); close();
  });
  return <Dialog open onClose={close} title={`${label(step.label)}: ${part.number} ${revision.code}`} size="small" keep={!!comment} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind={strong ? 'danger' : 'main'} busy={busy} disabled={(step.commentRequired && !comment.trim()) || !signing.ready} onClick={() => { void go(); }}>{label(step.label)}</Button></>}>
    <div className="form">{strong && <p>{t(revision.state === 'in_work' ? 'action.discardHint' : 'action.withdrawHint')}</p>}{step.secondPerson && <p className="dim">{t('action.secondPerson')}</p>}
      <Field label={t('action.comment')} required={step.commentRequired}><LongText value={comment} maxLength={2000} onChange={setComment} /></Field>
      {assembly && <Checkbox checked={below} onChange={setBelow}>{t('action.withChildren')}</Checkbox>}{signing.box}<Trouble error={error} /></div>
  </Dialog>;
}

function ReviseDialog({ detail, saver, close }: DialogProps) {
  const { client, router, t } = useSession(), toasts = useToasts(), queries = useQueryClient(), [reason, setReason] = useState(''), { busy, error, run } = useAction(), { part } = detail, from = detail.revision;
  const go = () => run(async () => {
    const made = await client.call('revisionCreate', { id: part.id, body: { fromRevisionId: from.id, reason: reason.trim() } });
    void queries.invalidateQueries({ queryKey: ['part'] }); saver.take(made); close(); router.go({ path: ['bauteile', String(part.id)], query: {} });
    toasts.show({ text: t('action.revised', { code: made.revision.code }) });
  });
  return <Dialog open onClose={close} title={t('action.revise')} size="small" keep={!!reason} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="main" busy={busy} disabled={!reason.trim()} onClick={() => { void go(); }}>{t('action.create')}</Button></>}>
    <div className="form"><p>{t('action.reviseHint', { code: from.code })}</p><Field label={t('field.reason')} required><LongText value={reason} maxLength={2000} onChange={setReason} /></Field><Trouble error={error} /></div>
  </Dialog>;
}

/** Klasse oder Bereich wechseln. Beides zeigt vorher, was wegfällt oder wer das Teil danach sieht. */
function MoveDialog({ detail, saver, close, what }: DialogProps & { what: 'class' | 'area' }) {
  const { config, label, look, t } = useSession(), texts = useValueTexts(), { part } = detail, key = what === 'class' ? '$class' : '$area', now = what === 'class' ? part.classKey : part.areaId, [next, setNext] = useState<string | number>(now), [busy, setBusy] = useState(false);
  const options = what === 'class' ? config.classes.filter(c => c.active && c.selectable).map(c => ({ value: c.key as string | number, label: label(c.label) })) : config.areas.filter(a => a.active && config.me.grants.some(g => (g.areaId === null || g.areaId === a.id) && g.permissions.includes('part.edit'))).map(a => ({ value: a.id as string | number, label: label(a.name) }));
  const has = new Set(entriesOf(config, String(next)).map(e => e.def.key)), lost = what === 'class' && next !== now ? Object.keys(attrsOf(detail)).filter(k => look.defs.get(k)?.origin === 'manual' && !has.has(k)) : [];
  const area = what === 'area' ? config.areas.find(a => a.id === next) : undefined;
  return <Dialog open onClose={close} title={t(what === 'class' ? 'action.class' : 'action.area')} size="small" footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="main" busy={busy} disabled={next === now} onClick={() => { setBusy(true); void saver.save(key, next, now).then(r => { setBusy(false); if (r !== 'invalid') close(); }); }}>{t('action.apply')}</Button></>}>
    <div className="form"><Field label={texts.title(key)} error={saver.errors[key]}><Select<string | number> options={options} value={next} clearable={false} shown={texts.value(key, now)} onChange={v => { if (v !== null) { saver.clearError(key); setNext(v); } }} /></Field>
      {lost.length > 0 && <Notice>{t('action.classLost', { names: lost.map(texts.title).join(', ') })}</Notice>}{what === 'class' && next !== now && !lost.length && <p className="dim">{t('action.classKeep')}</p>}{area?.restricted && next !== now && <Notice>{t('action.areaRestricted')}</Notice>}</div>
  </Dialog>;
}

/** In Baugruppen ersetzen oder doppelt Angelegtes zusammenführen, beides mit Vorschau */
export function SwapDialog({ detail, merge, close, done }: { detail: { part: { id: number; number: string } }; merge: boolean; close: () => void; done?: () => void }) {
  const { client, router, t } = useSession(), references = useReferences(), toasts = useToasts(), queries = useQueryClient(), { part } = detail, { busy, error, run } = useAction();
  const [other, setOther] = useState<number | null>(null), [name, setName] = useState(''), [plan, setPlan] = useState<Output<'partReplace'> | null>(null);
  const call = (dryRun: boolean, id: number) => merge ? client.call('partMerge', { id: part.id, body: { intoPartId: id, dryRun } }) : client.call('partReplace', { id: part.id, body: { withPartId: id, dryRun } });
  const choose = (id: number | null, text = '') => { setOther(id); setName(text); setPlan(null); if (id !== null) void run(async () => { setPlan(await call(true, id)); }); };
  const go = () => run(async () => {
    const out = await call(false, other!);
    void queries.invalidateQueries({ queryKey: ['part'] }); close(); done?.();
    toasts.show({ text: merge ? t('action.merged', { a: part.number, b: name }) : t('action.replaced', { a: part.number, b: name, n: out.affected.length }) });
    if (merge) router.go({ path: ['bauteile', String(other)], query: {} });
    else if ('changeId' in out && out.changeId) router.go({ path: ['aenderungen', String(out.changeId)], query: {} });   // dort geht es weiter: prüfen und freigeben
  });
  return <Dialog open onClose={close} title={t(merge ? 'action.mergeTitle' : 'action.replaceTitle', { number: part.number })} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="main" busy={busy} disabled={!plan || (!merge && !plan.affected.length)} onClick={() => { void go(); }}>{t(merge ? 'action.merge' : 'action.replace')}</Button></>}>
    <div className="form"><p>{t(merge ? 'action.mergeHint' : 'action.replaceHint')}</p>
      <Field label={t(merge ? 'action.into' : 'action.with')} required><Select<number> load={(text, signal) => references.find('part', text, signal).then(list => list.filter(o => o.value !== part.id))} value={other} shown={name} onChange={(v, o) => choose(v, o && `${o.hint} ${o.label}`)} /></Field>
      <Trouble error={error} />{plan && <AffectedList rows={plan.affected} />}{plan?.skipped && <Notice><p>{t('action.skipped', { n: plan.skipped.length })}</p><ul className="links">{plan.skipped.slice(0, 50).map(s => <li key={s.part.id}><Link to={['bauteile', String(s.part.id)]}><span className="num dim">{s.part.number}</span><span className="cut grow">{s.part.name}</span><span className="dim">{t(`action.skipped.${s.reason}`)}</span></Link></li>)}</ul></Notice>}<p className="dim">{t('action.hiddenHint')}</p></div>
  </Dialog>;
}

function DeleteDialog({ detail: { part }, close }: { detail: Detail; close: () => void }) {
  const { client, router, t } = useSession(), toasts = useToasts(), queries = useQueryClient(), { busy, error, run } = useAction();
  const go = () => run(async () => { await client.call('partDelete', { id: part.id, body: {} }); close(); router.go({ path: ['bauteile'], query: {} }); void queries.invalidateQueries({ queryKey: ['part', 'partsQuery'] }); toasts.show({ text: t('action.deleted', { number: part.number }) }); });
  return <Dialog open onClose={close} title={t('action.deleteTitle', { number: part.number })} size="small" footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="danger" busy={busy} onClick={() => { void go(); }}>{t('action.delete')}</Button></>}><div className="form"><p>{t('action.deleteHint')}</p><Trouble error={error} /></div></Dialog>;
}
