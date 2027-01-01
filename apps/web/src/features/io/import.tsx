// Bauteile oder eine Stückliste aus Excel oder CSV einlesen. Die Seite zeigt zuerst, was geschehen würde. Geschrieben wird erst mit „Einlesen“, und zwar genau das Gezeigte.
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { AttrValue, TableImport, TableImportReport, TableNote } from '@plm/contracts';
import { ActionBar, Button, Checkbox, Field, Icon, Loading, Meter, Notice, Select, useToasts } from '@plm/ui';
import { showCount, showSize } from '../../format.ts';
import { editAreas, Link, useCall, useSession, useTitle } from '../../session.tsx';
import { Trouble } from '../parts/actions.tsx';
import { lastChoice } from '../parts/last.ts';
import { useValueTexts } from '../parts/saver.tsx';
import { Waiting } from '../problem.tsx';
import './io.css';
import { useWords } from './words.ts';

type Options = Pick<TableImport, 'mapping' | 'classKey' | 'areaId' | 'skipErrors' | 'clearEmpty' | 'removeMissing'>;
interface Sent { id: number; name: string; size: number }

/** Mit `partId` geht es um die Stückliste dieses Bauteils, sonst um Bauteile */
export default function TablePage({ partId, revision }: { partId?: number | undefined; revision?: number | undefined }) {
  const detail = useCall('part', 'partGet', { id: partId ?? 0, ...(revision && { revision }), body: {} }, { enabled: partId !== undefined });
  if (partId === undefined) return <Page />;
  if (!detail.data) return <Waiting error={detail.error} retry={detail.refetch} />;
  return <Page into={{ partId, revisionId: detail.data.revision.id, name: `${detail.data.part.number} ${detail.data.revision.name}` }} />;
}

function Page({ into }: { into?: { partId: number; revisionId: number; name: string } }) {
  const session = useSession(), { client, config, label, locale } = session, w = useWords(), toasts = useToasts(), queries = useQueryClient(), ebom = into !== undefined, areas = editAreas(session);
  const [file, setFile] = useState<Sent | null>(null), [share, setShare] = useState<number | null>(null), [over, setOver] = useState(false), [options, setOptions] = useState<Options>(() => { const home = areas.find(a => a.id === lastChoice().areaId) ?? areas[0]; return ebom || !home ? {} : { areaId: home.id }; }), [report, setReport] = useState<TableImportReport | null>(null), [done, setDone] = useState<TableImportReport | null>(null), [busy, setBusy] = useState<'check' | 'run' | null>(null), [error, setError] = useState<unknown>(null), turn = useRef(0);
  useTitle(w(ebom ? 'import.ebom' : 'import.parts'));
  useEffect(() => () => { turn.current = -1; }, []);

  const input = (f: Sent, o: Options): Omit<TableImport, 'dryRun'> => ({ fileId: f.id, target: ebom ? 'ebom' : 'parts', ...(into && { revisionId: into.revisionId }), ...o });
  /** Jede Änderung an Zuordnung oder Regeln prüft neu. Es gilt nur die Antwort auf die letzte Frage. */
  const check = async (f: Sent, o: Options) => {
    const mine = ++turn.current;
    setBusy('check'); setError(null);
    try { const r = await client.call('tableImport', { body: { ...input(f, o), dryRun: true } }); if (turn.current === mine) setReport(r); }
    catch (e) { if (turn.current === mine) setError(e); }
    if (turn.current === mine) setBusy(null);
  };
  const change = (next: Partial<Options>) => { const o = { ...options, ...next }; setOptions(o); void check(file!, o); };
  const take = async (picked: File | undefined) => {
    if (!picked) return;
    const mine = ++turn.current;
    setError(null); setReport(null); setDone(null); setFile(null); setShare(0); setBusy(null);
    try {
      const saved = await client.upload(picked, picked.name, n => { if (turn.current === mine) setShare(n); });
      if (turn.current !== mine) return;
      const sent = { id: saved.id, name: picked.name, size: picked.size }, rest = { ...options };
      delete rest.mapping;
      setFile(sent); setShare(null); setOptions(rest);
      await check(sent, rest);
    } catch (e) { if (turn.current === mine) { setShare(null); setError(e); } }
  };
  const run = async () => {
    setBusy('run'); setError(null);
    try {
      const r = await client.call('tableImport', { body: { ...input(file!, options), dryRun: false, token: report!.token } }), token = r.undoToken, back = r.undo;
      const undo = token ? () => client.call('bulkUndo', { body: { token } }) : back?.length ? () => client.call('ebomEditMany', { body: { edits: back } }) : undefined;
      toasts.show({ text: w('import.toast', { name: file!.name }), ...(undo && { undo: async () => { await undo(); setDone(null); setReport(null); setFile(null); await queries.invalidateQueries({ queryKey: ['part'] }); } }) });
      setDone(r); void queries.invalidateQueries({ queryKey: ['part'] });
      document.getElementById('inhalt')?.scrollTo(0, 0);
    } catch (e) { setError(e); }
    setBusy(null);
  };

  const n = (x: number) => showCount(x, locale), pick = (text: string, big: boolean) => <input type="file" className="hide" aria-label={big ? undefined : text} accept=".xlsx,.csv,.txt" onChange={e => { void take(e.target.files?.[0]); e.target.value = ''; }} />;
  const drop = { onDragOver: (e: DragEvent) => { e.preventDefault(); setOver(true); }, onDragLeave: () => setOver(false), onDrop: (e: DragEvent) => { e.preventDefault(); setOver(false); void take(e.dataTransfer.files[0]); } };
  const shown = done ?? report, changes = report ? report.created + report.updated + report.removed : 0, blocked = !!report?.failed && (ebom || !options.skipErrors);
  const left = report?.columns.filter(c => !c.used && c.samples.length > 0) ?? [];
  const classes = useMemo(() => config.classes.filter(c => c.active && c.selectable).map(c => ({ value: c.key, label: label(c.label) })), [config, label]);
  const home = into ? { to: ['struktur', String(into.partId)], text: w('import.toEbom') } : { to: ['bauteile'], text: w('import.toParts') };
  return <div className="iopage" {...drop}>
    <div className="top"><div className="grow"><h1>{w(ebom ? 'import.ebom' : 'import.parts')}</h1><p className="dim">{into ? `${w('import.into', { name: into.name })}. ` : ''}{w('import.hint')}</p></div><Link className="button" to={home.to}>{done ? home.text : w('cancel')}</Link></div>
    <div className="iobody">
      {!file && (share === null ? <div className="read"><label className={`drop ${over ? 'over' : ''}`}><Icon name="upload" /><b>{w('import.pick')}</b><small className="dim">{w('import.pickHint')}</small>{pick(w('import.pick'), true)}</label><p className="dim">{w(ebom ? 'import.tipEbom' : 'import.tipParts')}</p></div>
        : <div className="read"><p role="status">{w('import.sending', { n: Math.round(share * 100) })}</p><Meter share={share} label={w('import.sending', { n: Math.round(share * 100) })} /></div>)}
      {file && <div className={`iofile ${over ? 'over' : ''}`}><Icon name="file" /><strong className="cut">{file.name}</strong><span className="dim">{showSize(file.size, locale)}{shown && `, ${w('import.rows', { n: n(shown.rows) })}`}</span><span className="grow" /><label className="button small filepick">{w(done ? 'import.again' : 'import.other')}{pick(w('import.other'), false)}</label></div>}
      <Trouble error={error} />
      {file && !shown && busy === 'check' && <Loading>{w('import.checking')}</Loading>}
      {done && <Counts title={w('import.done')} report={done} ebom={ebom}>{done.undoToken === undefined && !done.undo?.length && done.created > 0 && <p className="dim">{w('import.noUndo')}</p>}</Counts>}
      {done && done.samples.length > 0 && <Samples report={done} />}
      {report && !done && <>
        <Counts title={w('import.result')} report={report} ebom={ebom} busy={busy === 'check'}>{!changes && !report.failed && <Notice kind="good">{w('import.nothing')}</Notice>}{report.missing > 0 && <p className="dim">{w('import.missing', { n: n(report.missing) })}</p>}</Counts>
        {left.length > 0 && <Notice>{w('import.unused', { names: left.map(c => c.header).join(', ') })}</Notice>}
        {report.errors.length > 0 && <Notes title={w('import.errors')} hint={w(ebom ? 'import.errorsHintEbom' : 'import.errorsHint')} notes={report.errors} />}
        {report.warnings.length > 0 && <Notes title={w('import.warnings')} notes={report.warnings} />}
        {report.samples.length > 0 && <Samples report={report} />}
        <section><h2>{w('import.options')}</h2><div className="iorules">
          {!ebom && <div><Field label={w('import.class')} hint={w('import.defaults')}><Select options={classes} value={options.classKey ?? null} placeholder={w('import.choose')} onChange={v => change({ classKey: v ?? undefined } as Partial<Options>)} /></Field></div>}
          {!ebom && <div><Field label={w('import.area')} hint={w('import.defaults')}><Select options={areas.map(a => ({ value: a.id, label: label(a.name) }))} value={options.areaId ?? null} placeholder={w('import.choose')} onChange={v => change({ areaId: v ?? undefined } as Partial<Options>)} /></Field></div>}
          <div className="stack">{!ebom && <Checkbox checked={!!options.skipErrors} onChange={skipErrors => change({ skipErrors })}>{w('import.skipErrors')}</Checkbox>}<Checkbox checked={!!options.clearEmpty} onChange={clearEmpty => change({ clearEmpty })}>{w('import.clearEmpty')}</Checkbox>{ebom && <Checkbox checked={!!options.removeMissing} onChange={removeMissing => change({ removeMissing })}>{w('import.removeMissing')}</Checkbox>}</div></div></section>
        <Mapping report={report} onChange={mapping => change({ mapping })} />
      </>}
    </div>
    {report && !done && <ActionBar title={blocked ? w('import.blocked', { n: n(report.failed) }) : changes ? w('import.ready', { n: n(changes) }) : w('import.noChange')} hint={busy === 'check' ? w('import.rechecking') : busy === 'run' ? w('import.running') : report.warnings.length ? w('import.look', { n: n(report.warnings.length) }) : undefined}><Button kind="main" busy={busy === 'run'} disabled={!changes || blocked || busy !== null || !!error} onClick={() => { void run(); }}>{w('import.run')}</Button></ActionBar>}
  </div>;
}

function Counts({ title, report: r, ebom, busy, children }: { title: string; report: TableImportReport; ebom: boolean; busy?: boolean; children?: React.ReactNode }) {
  const { locale } = useSession(), w = useWords(), one = (text: string, n: number, tone = '') => <div className={tone}><strong>{showCount(n, locale)}</strong><span>{text}</span></div>;
  return <section aria-label={title}><h2>{title}</h2><div className={`iocounts ${busy ? 'iobusy' : ''}`} role="status">{one(w('import.created'), r.created)}{one(w('import.updated'), r.updated)}{one(w('import.unchanged'), r.unchanged)}{ebom && one(w('import.removed'), r.removed)}{r.failed > 0 && one(w('import.failed'), r.failed, 'bad')}</div>{children}</section>;
}
function Notes({ title, hint, notes }: { title: string; hint?: string; notes: TableNote[] }) {
  const { label, locale } = useSession(), w = useWords(), shown = notes.slice(0, 200);
  return <section><h2>{title}</h2><p className="dim">{[hint, notes.length > shown.length && w('import.firstErrors', { n: shown.length })].filter(Boolean).join(' ')}</p><div className="iobox" role="region" tabIndex={0} aria-label={title}><table><thead><tr><th scope="col">{w('import.row')}</th><th scope="col">{w('import.cell')}</th><th scope="col">{w('import.what')}</th></tr></thead><tbody>{shown.map((e, i) => <tr key={i}><td className="num">{e.row ? showCount(e.row, locale) : w('import.file')}</td><td>{e.column ?? ''}</td><td>{label(e.message)}</td></tr>)}</tbody></table></div></section>;
}
function Mapping({ report, onChange }: { report: TableImportReport; onChange: (mapping: Record<string, string>) => void }) {
  const { label } = useSession(), w = useWords(), now = Object.fromEntries(report.columns.flatMap(c => c.used ? [[c.header, c.used]] : [])), targets = report.targets.map(t => ({ value: t.key, label: label(t.label) }));
  // Jede Angabe gehört zu höchstens einer Spalte: wer sie neu vergibt, nimmt sie der alten weg
  const set = (header: string, key: string | null) => onChange({ ...Object.fromEntries(Object.entries(now).filter(([h, k]) => h !== header && k !== key)), ...(key && { [header]: key }) });
  return <section><h2>{w('import.mapping')}</h2><p className="dim">{w('import.mappingHint')}</p><div className="iobox iomap"><table><thead><tr><th scope="col">{w('import.column')}</th><th scope="col">{w('import.target')}</th><th scope="col">{w('import.samples')}</th></tr></thead><tbody>{report.columns.map(c => <tr key={c.header}><td className="strong">{c.header}</td><td><Select small label={w('import.targetOf', { name: c.header })} placeholder={w('import.skip')} options={targets} value={c.used ?? null} onChange={k => set(c.header, k)} /></td><td className="dim">{c.samples.join(' · ')}</td></tr>)}</tbody></table></div></section>;
}
function Samples({ report }: { report: TableImportReport }) {
  const { look, locale } = useSession(), w = useWords(), values = useValueTexts(), known = (k: string): k is `$${'number' | 'name'}` => ['$number', '$name', '$class', '$area', '$usage', '$unit', '$revision', '$findNo', '$quantity', '$substitutes', '$level'].includes(k);
  const text = (k: string, v: AttrValue | null | undefined) => v === null || v === undefined || v === '' ? w('import.empty') : typeof v === 'number' && k.startsWith('$') && k !== '$area' ? v.toLocaleString(locale === 'de' ? 'de-DE' : 'en-GB') : values.value(k, v), title = (k: string) => known(k) ? w(`value.${k}`) : look.defs.has(k) ? values.title(k) : k;
  return <section><h2>{w('import.samplesTitle')}</h2>{report.samples.length >= 200 && <p className="dim">{w('import.firstSamples', { n: report.samples.length })}</p>}<div className="iobox" role="region" tabIndex={0} aria-label={w('import.samplesTitle')}><table><thead><tr><th scope="col">{w('import.row')}</th><th scope="col">{w('import.number')}</th><th scope="col">{w('import.name')}</th><th scope="col">{w('import.change')}</th></tr></thead><tbody>{report.samples.map((s, i) => <tr key={i}><td className="num">{s.row || ''}</td><td className="num">{s.number || <span className="dim">{w('import.newNumber')}</span>}</td><td>{s.name}</td><td>{s.action !== 'updated' && <strong>{w(`import.${s.action}`)}</strong>}<ul className="iochanges">{[...new Set([...Object.keys(s.before), ...Object.keys(s.after)])].map(k => <li key={k}>{title(k)}: {s.action === 'created' ? text(k, s.after[k]) : s.action === 'removed' ? text(k, s.before[k]) : <><span className="old">{text(k, s.before[k])}</span> → {text(k, s.after[k])}</>}</li>)}</ul></td></tr>)}</tbody></table></div></section>;
}
