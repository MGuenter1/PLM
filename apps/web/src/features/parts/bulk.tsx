// Viele Teile auf einmal ändern: erst zeigen, was sich ändert und was nicht, dann ausführen. Lässt sich im Ganzen zurücknehmen.
import { useEffect, useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AttributeDef, AttrValue, Input, Output } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { AttributeField, Button, Checkbox, Dialog, Field, IconButton, Loading, Segments, Select, TextInput, useToasts } from '@plm/ui';
import { showCount } from '../../format.ts';
import { editAreas, problemOf, useSession } from '../../session.tsx';
import { Trouble } from './actions.tsx';
import type { Value } from './edit.ts';
import { useReferences } from './references.ts';
import { useValueTexts } from './saver.tsx';

type Body = Input<'bulkPreview'>['body'];
interface Row { key: string; value: Value; clear: boolean }
const WHY = ['unchanged', 'locked', 'in_review', 'forbidden', 'invalid'] as const;

export default function BulkDialog({ selection, count, classes, close, done }: { selection: Body['selection']; count: number; /** Klassen in der Auswahl, soweit bekannt */ classes: readonly string[]; close: () => void; done: () => void }) {
  const session = useSession(), { client, config, label, locale, look, t } = session, references = useReferences(), texts = useValueTexts(), toasts = useToasts(), queries = useQueryClient(), n = (v: number) => showCount(v, locale);
  const [rows, setRows] = useState<Row[]>([]), [onReleased, setReleased] = useState<Body['onReleased']>('skip'), [title, setTitle] = useState(''), [plan, setPlan] = useState<Output<'bulkPreview'> | null>(null), [error, setError] = useState<unknown>(null), [loading, setLoading] = useState(false), [busy, setBusy] = useState(false);
  const fields = useMemo(() => {
    const defs: AttributeDef[] = classes.length ? [...new Map(classes.flatMap(c => entriesOf(config, c)).map(e => [e.def.key, e.def])).values()] : config.attributes.filter(d => d.state === 'active' && (d.scope.includes('part') || d.scope.includes('revision'))), groups = new Map(config.groups.map(g => [g.key, label(g.label)]));
    return [{ value: '$usage', label: t('field.usage') }, { value: '$area', label: t('field.area') }, ...defs.filter(d => d.origin === 'manual' && d.dataType !== 'computed' && !d.isUnique).map(d => ({ value: d.key, label: label(d.label), ...(d.groupKey && { hint: groups.get(d.groupKey) ?? '' }) }))];
  }, [classes, config, label, t]);
  const ready = rows.filter(r => r.clear || r.value !== null), key = JSON.stringify([ready, onReleased, selection]);
  const body = (): Body => { const set = Object.fromEntries(ready.filter(r => !r.key.startsWith('$')).map(r => [r.key, r.clear ? null : r.value])), usage = ready.find(r => r.key === '$usage')?.value, area = ready.find(r => r.key === '$area')?.value; return { selection, onReleased, ...(Object.keys(set).length && { set }), ...(usage && { usage: usage as 'active' }), ...(area && { areaId: area as number }), ...(title.trim() && { changeTitle: title.trim() }) }; };
  // Die Vorschau läuft von selbst mit, der Titel ändert an ihr nichts
  useEffect(() => {
    setPlan(null); setError(null);
    if (!ready.length) { setLoading(false); return; }
    let here = true; setLoading(true);
    const wait = setTimeout(() => { client.call('bulkPreview', { body: body() }).then(p => { if (here) setPlan(p); }, e => { if (here) setError(e); }).finally(() => { if (here) setLoading(false); }); }, 350);
    return () => { here = false; clearTimeout(wait); };
  }, [key]);
  const change = (i: number, next: Partial<Row>) => setRows(old => old.map((r, k) => k === i ? { ...r, ...next } : r)), errors = problemOf(error)?.fields ?? [], sum = plan ? plan.direct + plan.newRevisions : 0;
  const run = async () => {
    setBusy(true); setError(null);
    try {
      // Mit Titel eine frische Vorschau, damit er mitgeht. Hat sich inzwischen etwas geändert, soll man es sehen.
      let token = plan!.token;
      if (title.trim()) { const fresh = await client.call('bulkPreview', { body: body() }); if (fresh.direct !== plan!.direct || fresh.newRevisions !== plan!.newRevisions) { setPlan(fresh); return; } token = fresh.token; }
      const out = await client.call('bulkExecute', { body: { token } });
      void queries.invalidateQueries({ queryKey: ['part'] }); close(); done();
      toasts.show({ text: t('bulk.done', { n: n(out.changed + out.newRevisions) }), ...(out.undoToken && { undo: async () => { const back = await client.call('bulkUndo', { body: { token: out.undoToken! } }); void queries.invalidateQueries({ queryKey: ['part'] }); if (back.skipped) toasts.show({ tone: 'bad', text: t('bulk.undoPartly', { n: n(back.skipped) }) }); } }) });
    } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return <Dialog open onClose={close} size="wide" keep={rows.length > 0} title={t('bulk.title', { n: n(count) })} footer={<><Button onClick={close}>{t('cancel')}</Button><Button kind="main" busy={busy} disabled={!plan || !sum} onClick={() => { void run(); }}>{plan ? t('bulk.run', { n: n(sum) }) : t('action.apply')}</Button></>}>
    <div className="form">
      {rows.map((r, i) => { const def = look.defs.get(r.key), wrong = errors.find(f => f.path === r.key || `$${f.path}` === r.key || (f.path === 'areaId' && r.key === '$area')), message = wrong && label(wrong.message);
        return <div key={r.key} className="bulkrow">{def ? <AttributeField config={config} def={def} value={r.clear ? null : r.value as AttrValue | null} readOnly={r.clear} references={references} error={message} onChange={value => change(i, { value })} />
          : <Field label={texts.title(r.key)} error={message}>{r.key === '$usage' ? <Select options={(['active', 'phase_out', 'blocked'] as const).map(u => ({ value: u, label: t(`usage.${u}`) }))} value={r.value as string | null} onChange={value => change(i, { value })} /> : <Select<number> options={editAreas(session).map(a => ({ value: a.id, label: label(a.name) }))} value={r.value as number | null} onChange={value => change(i, { value })} />}</Field>}
          {def && <Checkbox checked={r.clear} onChange={clear => change(i, { clear })}>{t('bulk.clear')}</Checkbox>}<IconButton icon="close" name={t('bulk.drop', { name: texts.title(r.key) })} onClick={() => setRows(old => old.filter((_, k) => k !== i))} /></div>; })}
      <div className="bulkadd"><Select label={t('bulk.add')} placeholder={t(rows.length ? 'bulk.addMore' : 'bulk.add')} options={fields.filter(f => !rows.some(r => r.key === f.value))} value={null} onChange={k => { if (k) setRows(old => [...old, { key: k, value: null, clear: false }]); }} /></div>
      {rows.length > 0 && <Segments label={t('bulk.released')} value={onReleased} options={[{ value: 'skip', label: t('bulk.skip') }, { value: 'new_revision', label: t('bulk.revise') }]} onChange={setReleased} />}
      {onReleased === 'new_revision' && <Field label={t('bulk.changeTitle')} hint={t('bulk.changeHint')}><TextInput value={title} maxLength={200} onChange={setTitle} /></Field>}
      {loading && <Loading>{t('bulk.checking')}</Loading>}{!!error && !rows.some(r => errors.some(f => f.path === r.key)) && <Trouble error={error} />}
      {plan && <section className="bulkplan" aria-live="polite"><ul className="tally"><li><strong>{n(plan.direct)}</strong> {t('bulk.direct')}</li><li><strong>{n(plan.newRevisions)}</strong> {t('bulk.newRevisions')}</li><li><strong>{n(plan.skipped)}</strong> {t('bulk.skipped')}</li></ul>
        {plan.skipped > 0 && <p className="dim">{WHY.filter(w => plan.skippedBy[w]).map(w => `${t(`bulk.why.${w}`)}: ${n(plan.skippedBy[w]!)}`).join(' · ')}</p>}
        {plan.errors.length > 0 && <ul className="badvalues">{plan.errors.slice(0, 5).map(e => <li key={e.partId}>{e.fields.map(f => label(f.message)).join(' ')}</li>)}</ul>}
        {plan.samples.length > 0 && <div className="scroll" tabIndex={0} role="region" aria-label={t('bulk.samples')}><table><thead><tr><th scope="col">{t('search.parts')}</th><th scope="col">{t('admin.attribute')}</th><th scope="col">{t('bulk.before')}</th><th scope="col">{t('bulk.after')}</th></tr></thead><tbody>{plan.samples.flatMap(s => Object.keys(s.after).map((k, i) => <tr key={`${s.part.id}-${k}`}><td>{i === 0 && <><span className="num">{s.part.number}</span> {s.part.name}</>}</td><td>{texts.title(k)}</td><td className="dim">{texts.value(k, s.before[k] ?? null)}</td><td><b>{texts.value(k, s.after[k] ?? null)}</b></td></tr>))}</tbody></table></div>}
        {sum > plan.samples.length && <p className="dim">{t('bulk.sampleHint', { n: plan.samples.length })}</p>}</section>}
    </div>
  </Dialog>;
}
