// 3D-Datei einlesen: hochladen mit Fortschritt, dann Zeile für Zeile entscheiden, was neu ist und was wiedererkannt wurde. Erst „Übernehmen“ ändert etwas.
import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { ImportReport, ImportRow, Input, PartRow } from '@plm/contracts';
import { guessClass } from '@plm/core/naming';
import type { Viewer } from '@plm/core/runtime';
import { Button, Dialog, Empty, Field, Icon, Meter, Notice, Segments, Select, Split, Table, TextInput, useToasts, type Column } from '@plm/ui';
import { showCount } from '../../format.ts';
import { Link, problemOf, useCall, useSession, useTitle } from '../../session.tsx';
import { READABLE } from '../start/import.tsx';
import { Waiting } from '../problem.tsx';
import { PartPicker } from './pickers.tsx';
import { Stage } from './stage.tsx';
import './structure.css';
import { useWords } from './words.ts';

export function UploadDialog({ areaId, target, partId, close }: { areaId: number; /** Modell, dessen neuer Stand das wird */ target?: number; /** Bauteil ohne Modell, zu dem die Datei gehört */ partId?: number; close: () => void }) {
  const { client, label, router } = useSession(), w = useWords(), [share, setShare] = useState<number | null>(null), [failed, setFailed] = useState(''), [over, setOver] = useState(false), here = useRef(true);
  useEffect(() => { here.current = true; return () => { here.current = false; }; }, []);
  const send = async (file: File | undefined) => {
    if (!file) return;
    if (!READABLE.test(file.name)) { setFailed(w('import.unreadable')); return; }
    setFailed(''); setShare(0);
    try {
      const saved = await client.upload(file, file.name, n => { if (here.current) setShare(n); });
      const job = await client.call('importStart', { body: { fileId: saved.id, areaId, createParts: 'propose', ...(target !== undefined && { targetDesignId: target }) } });
      if (here.current) router.go({ path: ['struktur', 'import', String(job.id)], query: partId === undefined ? {} : { teil: String(partId) } });
    } catch (e) { if (here.current) { const p = problemOf(e); setShare(null); setFailed(p ? label(p.message) : w('failed')); } }
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); void send(e.dataTransfer.files[0]); };
  return <Dialog open onClose={close} title={w(target === undefined ? 'design.file' : 'design.newFile')} footer={<Button onClick={close}>{w('cancel')}</Button>}>
    {failed && <Notice kind="bad">{failed}</Notice>}
    {share === null ? <label className={`drop ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}><Icon name="upload" /><b>{w('import.pick')}</b><small className="dim">{w(target === undefined ? 'import.pickHint' : 'import.pickHintNew')}</small><input type="file" className="hide" accept=".step,.stp,.iges,.igs,.glb,.stl,.3mf" onChange={e => { void send(e.target.files?.[0]); e.target.value = ''; }} /></label>
      : <div className="read"><p role="status">{w('import.sending', { n: Math.round(share * 100) })}</p><Meter share={share} label={w('import.sending', { n: Math.round(share * 100) })} /></div>}
  </Dialog>;
}

type Given = Input<'importConfirm'>['body']['decisions'][number];
type Mine = Omit<Partial<Given>, 'rowId'> & { part?: PartRow };
const isPlace = (r: ImportRow) => r.positionUid !== undefined;

export default function ImportPage({ id, partId }: { id: number; partId: number | undefined }) {
  const { client, label, locale, router, t } = useSession(), w = useWords(), queries = useQueryClient(), toasts = useToasts();
  const job = useCall('job', 'jobGet', { id, body: {} }, { refetchInterval: q => ['done', 'failed'].includes(q.state.data?.state ?? '') || q.state.error ? false : 400 }), call = useCall('job', 'importReport', { id, body: {} }, { enabled: job.data?.state === 'done' }), report = call.data;
  const own = useCall('part', 'partGet', { id: partId ?? 0, body: {} }, { enabled: partId !== undefined }).data;
  const scene = useCall('part', 'scene', { id: report?.designRevisionId ?? 0, body: {} }, { enabled: report !== undefined }), [viewer, setViewer] = useState<Viewer | null>(null);
  const [mine, setMine] = useState<ReadonlyMap<string, Mine>>(new Map()), [show, setShow] = useState<'open' | 'news' | 'all' | null>(null), [row, setRow] = useState<string | null>(null), [places, setPlaces] = useState<readonly number[]>([]), [busy, setBusy] = useState(false), [failed, setFailed] = useState<{ text: string; rows: Map<string, string> }>({ text: '', rows: new Map() });
  useTitle(report ? `${w('import.title')} ${report.fileName}` : w('import.title'));
  const rows = report?.rows ?? [], top = rows.find(r => !isPlace(r) && r.path.length === 0) ?? rows.find(r => r.designId === report?.designId && !isPlace(r));
  // Kam die Datei aus der Struktur eines Bauteils, gehört das oberste Modell zu genau diesem Teil
  useEffect(() => { if (own && top && !top.part && !mine.has(top.rowId)) setMine(old => new Map(old).set(top.rowId, { decision: 'link', partId: own.part.id, part: { id: own.part.id, number: own.part.number, name: own.revision.name } as PartRow })); }, [own, top]);
  const undecided = rows.filter(r => r.decision === 'open' && !mine.get(r.rowId)?.decision), fresh = rows.filter(r => r.change !== 'same' || r.decision === 'create' || r.decision === 'open' || mine.has(r.rowId)), filter = show ?? (rows.some(r => r.decision === 'open') ? 'open' : fresh.length ? 'news' : 'all');
  const list = filter === 'open' ? rows.filter(r => r.decision === 'open') : filter === 'news' ? fresh : rows, active = list.findIndex(r => r.rowId === row), chosen = rows.find(r => r.rowId === row);
  const decisionText = (r: ImportRow) => {
    const m = mine.get(r.rowId), d = m?.decision ?? r.decision;
    if (r.change === 'removed') return w('import.gone');
    if (m?.split) return w('import.splitInto', { n: r.members?.length ?? 0 });
    if (d === 'open') return w('import.open');
    if (r.uncertain && m) return w(m.same === false ? 'import.different' : 'import.same');
    if (d === 'create' && !m && r.candidates[0]) return w('import.similar', { name: r.candidates[0].number });
    return d === 'link' ? w('import.link', { name: m?.part?.number ?? r.part?.number ?? '' }) : w(`import.${d}`);
  };
  const columns = useMemo((): Column<ImportRow>[] => [
    { key: 'name', title: w('import.model'), width: 190, grow: 1, render: r => <span className="two"><span className="cut strong">{r.count > 1 && <span className="num">{r.count} × </span>}{r.name || t('parts.hidden')}</span><small className="dim cut">{w(`change.${r.change}`)}{r.path.length > 0 && ` · ${r.path.at(-1)}`}</small></span> },
    { key: 'decision', title: w('import.decision'), width: 150, end: true, render: r => <span className={failed.rows.has(r.rowId) || (r.decision === 'open' && !mine.get(r.rowId)?.decision) ? 'bad cut strong' : 'dim cut'}>{decisionText(r)}</span> },
  ], [w, t, mine, failed]);
  const decide = (r: ImportRow, next: Mine | null) => { setFailed({ text: '', rows: new Map() }); setMine(old => { const out = new Map(old); if (next) out.set(r.rowId, next); else out.delete(r.rowId); return out; }); };
  const at = (r: ImportRow): number[] => { const N = scene.data?.nodes; return !N ? [] : N.parent.flatMap((_, i) => i > 0 && (isPlace(r) ? N.uid[i] === r.positionUid : N.designId[i] === r.designId) ? [i] : []); };
  const pick = (r: ImportRow) => { setRow(r.rowId); setPlaces(at(r)); };
  const pickPlace = ([n]: number[]) => {
    setPlaces(n === undefined ? [] : [n]);
    const N = scene.data?.nodes, r = n === undefined || !N ? undefined : rows.find(r => isPlace(r) && r.positionUid === N.uid[n]) ?? rows.find(r => !isPlace(r) && r.designId === N.designId[n]);
    if (r && !list.includes(r)) setShow('all');
    setRow(r?.rowId ?? null);
  };
  const confirm = async () => {
    setBusy(true); setFailed({ text: '', rows: new Map() });
    const decisions: Given[] = [...mine].map(([rowId, { part: _, ...m }]) => ({ rowId, decision: m.decision ?? 'ignore', ...m }));
    try {
      const done = await client.call('importConfirm', { id, body: { decisions } });
      await queries.invalidateQueries({ queryKey: ['part'] });
      toasts.show({ text: w('import.done', { name: done.fileName }) });
      await onward(done);
    } catch (e) {
      const p = problemOf(e), bad = new Map<string, string>();
      for (const f of p?.fields ?? []) { const n = /^decisions\.(\d+)/.exec(f.path)?.[1]; if (n !== undefined && decisions[Number(n)]) bad.set(decisions[Number(n)]!.rowId, label(f.message)); }
      setFailed({ text: [p ? label(p.message) : w('failed'), ...new Set((p?.fields ?? []).slice(0, 3).map(f => label(f.message)))].join(' '), rows: bad });
      if (bad.size) { setShow('all'); setRow([...bad.keys()][0]!); }
    } finally { setBusy(false); }
  };
  /** Weiter zur Struktur des Teils, dort steht der Abgleich mit der EBOM */
  const onward = async (done: ImportReport) => { const design = await client.call('designGet', { id: done.designId, body: {} }), part = design.parts.find(p => p.role === 'primary') ?? design.parts[0]; if (part) router.go({ path: ['struktur', String(part.partId)], query: { reiter: 'abgleich' } }); else await call.refetch(); };

  if (job.error || call.error) return <Waiting error={job.error ?? call.error} retry={job.error ? job.refetch : call.refetch} />;
  if (job.data?.state === 'failed') return <Empty page icon="warn" title={w('import.failed')}><p>{label(job.data.error)}</p><Link className="button" to={[]}>{w('import.again')}</Link></Empty>;
  if (!report) { const step = job.data?.step as 'read' | undefined, text = w(step && ['read', 'mesh', 'prepare', 'save', 'match'].includes(step) ? `step.${step}` : 'step.wait'); return <div className="importwait"><h1>{w('import.title')}</h1><p role="status">{text}</p><Meter share={job.data?.progress ?? 0} label={w('import.title')} /><p className="dim">{w('import.leave')}</p></div>; }
  const proposed = report.state === 'proposed', n = (v: number) => showCount(v, locale);
  return <Split id="import" left={{ label: w('import.rows'), size: 430, min: 300, max: 760, content: <div className="workside">
    <div className="workhead"><p className="dim cut">{report.fileName}</p><h1>{w('import.title')}</h1><p>{t('import.found', { added: n(report.added), kept: n(report.kept), uncertain: n(report.uncertain), removed: n(report.removed) })}</p>{report.notes.map((x, i) => <p key={i} className="dim">{label(x)}</p>)}
      <Segments label={w('import.show')} value={filter} onChange={setShow} options={[{ value: 'open', label: w('import.showOpen', { n: undecided.length }) }, { value: 'news', label: w('import.showNews', { n: fresh.length }) }, { value: 'all', label: w('import.showAll', { n: rows.length }) }]} /></div>
    <div className="sidepane">{list.length ? <Table label={w('import.rows')} count={list.length} row={i => list[i]} rowKey={i => list[i]!.rowId} rowHeight={52} columns={columns} active={active} onActive={i => pick(list[i]!)} /> : <Empty icon="check" title={w(filter === 'open' ? 'import.noneOpen' : 'import.noneNew')} />}
      {failed.text && <Notice kind="bad">{failed.text}</Notice>}
      <div className="panelfoot">{proposed ? <><span className="dim grow">{undecided.length ? w('import.left', { n: undecided.length }) : t('import.nothing')}</span>{undecided.length > 1 && <Button title={w('import.allSameHint')} onClick={() => setMine(old => { const next = new Map(old); for (const r of undecided) next.set(r.rowId, { decision: 'link' }); return next; })}>{w('import.allSame')}</Button>}<Button kind="main" disabled={undecided.length > 0} busy={busy} onClick={() => void confirm()}>{w('import.confirm')}</Button></>
        : <><span className="grow">{w(report.state === 'confirmed' ? 'import.confirmed' : 'import.replaced')}</span>{report.state === 'confirmed' && <Button kind="main" onClick={() => void onward(report)}>{w('import.toStructure')}</Button>}</>}</div></div></div> }}
    right={{ label: w('import.decision'), size: 330, min: 260, max: 560, content: chosen ? <Decision key={chosen.rowId} row={chosen} mine={mine.get(chosen.rowId)} change={proposed && chosen.change !== 'removed' ? next => decide(chosen, next) : undefined} problem={failed.rows.get(chosen.rowId)} /> : <div className="detail"><h2>{w('import.pickRow')}</h2><p className="dim">{w('import.pickRowHint')}</p></div> }}>
    <Stage scene={scene.data} viewer={viewer} setViewer={setViewer} selected={places} onSelect={pickPlace} note={places.length > 1 ? w('places.marked', { n: n(places.length) }) : undefined} instead={<Waiting error={scene.error} retry={scene.refetch} />} />
  </Split>;
}

function Decision({ row, mine, change, problem }: { row: ImportRow; mine: Mine | undefined; change: ((next: Mine | null) => void) | undefined; problem: string | undefined }) {
  const { client, config, label, t } = useSession(), w = useWords(), place = isPlace(row), same = mine ? mine.same !== false : undefined, decision = mine?.decision ?? (row.decision === 'open' ? undefined : row.decision), part = mine?.part ?? (mine?.same === false ? undefined : row.part);
  const assembly = row.kind === 'assembly', classes = config.classes.filter(c => c.active && c.selectable && (c.kind === 'assembly') === assembly), usual = guessClass(config, row.name, row.kind === 'assembly' ? 'assembly' : 'part'), area = config.areas.find(a => config.me.grants.some(g => (g.areaId === null || g.areaId === a.id) && g.permissions.includes('part.edit')))?.id;
  const put = (next: Mine) => change?.({ ...mine, ...next }), split = mine?.split === true, linked = !!row.part && !split && !(row.uncertain && mine?.same === false);
  return <div className="detail"><div><p className="dim">{w(`change.${row.change}`)}{row.path.length > 0 && ` · ${row.path.join(' / ')}`}</p><h2>{row.name || t('parts.hidden')}</h2>{row.previous && <p className="dim">{w('import.before', { name: row.previous })}</p>}</div>
    {row.thumbnail && client.fileUrl(row.thumbnail) && <div className="picture"><img src={client.fileUrl(row.thumbnail)} alt="" /></div>}
    {row.note && <Notice kind="calm">{label(row.note)}</Notice>}{problem && <Notice kind="bad">{problem}</Notice>}
    {row.change === 'removed' ? <p>{w('import.goneHint')}</p> : <>
      {row.uncertain && <div className="proposal"><p className="strong">{w(place ? 'import.askPlace' : 'import.askModel', { name: row.previous ?? row.part?.name ?? row.name })}</p><p className="dim">{w(`method.${row.method}`)} {w('import.sure', { n: Math.round(row.confidence * 100) })}</p>
        <Segments label={w('import.decision')} value={same === undefined ? undefined : same ? 'same' : 'different'} disabled={!change} onChange={v => change?.(v === 'same' ? { decision: 'link' } : place ? { decision: 'ignore', same: false } : { decision: 'create', same: false })} options={[{ value: 'same', label: w('import.same') }, { value: 'different', label: w('import.different') }]} /></div>}
      {row.members && <section><h3>{w('import.members')}</h3><p className="dim">{w('import.membersHint', { n: row.members.length })}</p>
        <Segments label={w('import.members')} value={mine?.split ? 'split' : 'one'} disabled={!change} onChange={v => change?.(v === 'split' ? { decision: decision === undefined || decision === 'link' ? 'create' : decision, split: true } : null)} options={[{ value: 'one', label: w('import.one') }, { value: 'split', label: w('import.split') }]} />
        <ul className="lines">{row.members.map((name, i) => <li key={i}>{name}</li>)}</ul></section>}
      {!place && (!row.uncertain || mine) && <section><h3>{w('import.partTitle')}</h3>
        {linked ? <p className="row"><Link to={['bauteile', String(row.part!.id)]}><span className="num">{row.part!.number}</span> {row.part!.name}</Link></p> : null}
        <Segments label={w('import.partTitle')} value={decision} disabled={!change} onChange={d => put({ decision: d, ...(d !== 'link' && { partId: undefined, part: undefined }), ...(d !== 'create' && { create: undefined }) } as Mine)} options={[...(linked ? [] : [{ value: 'create' as const, label: w('import.create') }]), ...(split ? [] : [{ value: 'link' as const, label: w(linked ? 'import.keep' : 'import.linkTo') }]), { value: 'reference', label: w('import.reference') }, ...(linked ? [] : [{ value: 'ignore' as const, label: w('import.ignore') }])]} />
        <p className="dim">{w(`hint.${decision ?? 'ignore'}` as 'hint.link')}</p>
        {decision === 'link' && !linked && change && <><PartPicker label={w('part')} placeholder={w('part.find')} value={part ?? null} onPick={p => put(p ? { decision: 'link', partId: p.id, part: p } : { decision: 'link', partId: undefined, part: undefined } as Mine)} />{row.candidates.length > 0 && <ul className="lines">{row.candidates.map(c => <li key={c.id}><button type="button" className="entry" aria-pressed={c.id === part?.id} onClick={() => put({ decision: 'link', partId: c.id, part: c })}><span className="num dim">{c.number}</span><span className="cut">{c.name}</span></button></li>)}</ul>}</>}
        {decision === 'create' && !linked && !split && change && row.candidates.length > 0 && <Notice><p>{w('import.candidates')}</p><ul className="lines">{row.candidates.map(c => <li key={c.id}><button type="button" className="entry" onClick={() => put({ decision: 'link', partId: c.id, part: c, create: undefined } as Mine)}><span className="num dim">{c.number}</span><span className="cut">{c.name}</span></button></li>)}</ul></Notice>}
        {decision === 'create' && !linked && !split && change && usual && area !== undefined && <div className="formgrid"><Field label={t('parts.name')}><TextInput value={mine?.create?.name ?? row.name} onChange={name => put({ decision: 'create', create: { classKey: usual, areaId: area, attrs: {}, duplicateNote: w('import.note'), ...mine?.create, name } })} /></Field>
          <Field label={t('parts.class')}><Select value={mine?.create?.classKey ?? usual} options={classes.map(c => ({ value: c.key, label: label(c.label) }))} onChange={v => v && put({ decision: 'create', create: { areaId: area, name: row.name, attrs: {}, duplicateNote: w('import.note'), ...mine?.create, classKey: v } })} /></Field></div>}
      </section>}
      {mine && change && <Button kind="plain" onClick={() => change(null)}>{w('import.reset')}</Button>}</>}
  </div>;
}
