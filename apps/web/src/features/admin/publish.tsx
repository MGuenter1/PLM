// Probelauf und Veröffentlichen: erst zeigen, was geschieht, dann in Kraft setzen
import { useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ConfigCheck, Problem } from '@plm/contracts';
import { Button, Checkbox, Dialog, Field, Icon, Loading, LongText, Notice, useToasts } from '@plm/ui';
import { showCount, showValue } from '../../format.ts';
import { Link, problemOf, useSession } from '../../session.tsx';
import { PartLink } from '../parts/values.tsx';
import { ChangeList } from './changes.tsx';
import { renamedClasses } from './model.ts';
import { useDraft, useWords } from './words.ts';

type Finding = ConfigCheck['findings'][number];
export function PublishDialog({ close }: { close: () => void }) {
  const { client, label, locale } = useSession(), w = useWords(), toasts = useToasts(), queries = useQueryClient(), draft = useDraft(), { snapshot, live, changes } = draft, store = draft.store!;
  const [result, setResult] = useState<{ check: ConfigCheck; version: number } | null>(null), [problem, setProblem] = useState<Problem | 'unknown' | null>(null), [note, setNote] = useState(''), [understood, setUnderstood] = useState(false), [busy, setBusy] = useState(false), [round, setRound] = useState(0), started = useRef(-1);
  useEffect(() => {
    if (started.current === round) return;
    started.current = round;
    void (async () => {
      setResult(null); setProblem(null); setUnderstood(false);
      try { if (!await store.flush()) { setProblem(store.get().problem ?? 'unknown'); return; } const { version } = store.get(); setResult({ check: await client.call('draftCheck', { body: {} }), version }); } catch (e) { setProblem(problemOf(e) ?? 'unknown'); }
    })();
  }, [client, store, round]);
  const check = result?.check, errors = check?.findings.filter(f => f.severity === 'error') ?? [], warnings = check?.findings.filter(f => f.severity === 'warning') ?? [], risky = warnings.filter(f => f.count > 0), renamed = renamedClasses(live, snapshot), blocked = !check?.ok || errors.length > 0, ready = !!result && !blocked && (!risky.length || understood);
  const publish = async () => {
    if (!result) return;
    setBusy(true); setProblem(null);
    try {
      await client.call('draftPublish', { body: { version: result.version, note: note.trim() } });
      const fresh = await client.call('configGet', { body: {} });
      queries.setQueryData(['config'], fresh);
      await store.reload(fresh);
      void queries.invalidateQueries({ queryKey: ['config'] }); void queries.invalidateQueries({ queryKey: ['part'] });
      toasts.show({ text: w('publish.done', { n: fresh.release }) });
      close();
    } catch (e) { const p = problemOf(e); setProblem(p ?? 'unknown'); setBusy(false); if (p?.code === 'conflict') setRound(round + 1); }
  };
  return <Dialog open size="wide" keep={!!note} onClose={close} title={w('publish.title')} footer={<><Button onClick={close}>{w('publish.back')}</Button><Button kind={risky.length ? 'danger' : 'main'} busy={busy} disabled={!ready} onClick={() => void publish()}>{w(risky.length ? 'publish.anyway' : 'publish.go')}</Button></>}>
    <div className="stack">
      {problem && <Notice kind="bad" action={<Button small onClick={() => setRound(round + 1)}>{w('draft.retry')}</Button>}>{problem === 'unknown' ? w('failed') : label(problem.message)}</Notice>}
      {!check && !problem && <Loading>{w('publish.running')}</Loading>}
      {check && <p role="status" className={`verdict ${errors.length ? 'stop' : risky.length ? 'care' : 'fine'}`}><Icon name={errors.length || risky.length ? 'warn' : 'check'} /><span><strong>{w(errors.length ? 'publish.stop' : risky.length ? 'publish.care' : 'publish.fine')}</strong><br />{check.checked ? w('publish.checked', { n: showCount(check.checked, locale) }) : w('publish.untouched')}</span></p>}
      {errors.length > 0 && <section><h3>{w('publish.errors')}</h3><ul className="findings">{errors.map((f, i) => <FindingCard key={i} finding={f} go={close} />)}</ul></section>}
      {(warnings.length > 0 || (check && renamed.length > 0)) && <section><h3>{w('publish.warnings')}</h3><ul className="findings">{[...warnings].sort((a, b) => b.count - a.count).map((f, i) => <FindingCard key={i} finding={f} go={close} />)}{renamed.length > 0 && <li className="finding"><div className="grow"><p>{w('publish.renamed', { names: renamed.map(c => label(c.label)).join(', ') })}</p></div></li>}</ul></section>}
      {check && !blocked && <>{risky.length > 0 && <div className="confirmbox"><Checkbox checked={understood} onChange={setUnderstood}>{w('publish.understood')}</Checkbox></div>}<Field label={w('publish.note')} hint={w('publish.noteHint')}><LongText value={note} maxLength={500} onChange={setNote} /></Field></>}
      <section><h3>{w('publish.changes', { n: changes.length })}</h3><ChangeList go={close} /></section>
    </div>
  </Dialog>;
}

function FindingCard({ finding: f, go }: { finding: Finding; go: () => void }) {
  const { config, label, locale } = useSession(), w = useWords(), { look, live, snapshot } = useDraft(), [open, setOpen] = useState(false), was = live.attributes.find(a => a.key === f.attributeKey), now = look.defs.get(f.attributeKey ?? '');
  const to = f.attributeKey ? f.classKey ? ['klassen', f.classKey, f.attributeKey] : ['attribute', f.attributeKey] : f.classKey ? ['klassen', f.classKey] : undefined, show = (def: typeof now, v: NonNullable<Finding['values']>[number]['from']) => def ? showValue({ ...config, ...(def === now && snapshot) }, def, v, locale) : String(v);
  return <li className={`finding ${f.severity}`}>
    {f.count > 0 && <strong className="big">{showCount(f.count, locale)}<small>{w(f.count === 1 ? 'publish.part' : 'publish.parts')}</small></strong>}
    <div className="grow stack"><p>{label(f.message)}</p>
      {f.values && f.values.length > 0 && <table><thead><tr><th scope="col">{w('publish.before')}</th><th scope="col">{w('publish.after')}</th><th scope="col" className="right">{w('publish.count')}</th></tr></thead><tbody>{f.values.slice(0, open ? 50 : 5).map((v, i) => <tr key={i}><td>{show(was, v.from)}</td><td>{v.to === null ? <span className="lost">{w('publish.stays')}</span> : show(now, v.to)}</td><td className="num right">{showCount(v.count, locale)}</td></tr>)}</tbody></table>}
      {f.samplePartIds.length > 0 && <p><span className="dim">{w('publish.samples')}</span> {f.samplePartIds.slice(0, open ? 20 : 3).map((id, i) => <span key={id}>{i > 0 && ', '}<PartLink id={id} /></span>)}</p>}
      <div className="row">{((f.values?.length ?? 0) > 5 || f.samplePartIds.length > 3) && <Button small kind="plain" onClick={() => setOpen(!open)}>{w(open ? 'publish.less' : 'publish.more')}</Button>}{to && <Link to={['verwaltung', ...to]} onClick={go}>{w('publish.jump')}</Link>}</div>
    </div></li>;
}
