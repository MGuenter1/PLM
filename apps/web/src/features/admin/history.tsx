// Veröffentlichte Stände: wer, wann, warum. Zurückholen legt nur einen Entwurf an.
import { useRef, useState } from 'react';
import { compareSnapshots, completeSnapshot, exportConfig, importConfig, mergeConfig, type ConfigFile } from '@plm/core/config-draft';
import { Badge, Button, Dialog, Empty, Notice, Segments, useToasts } from '@plm/ui';
import { showDay } from '../../format.ts';
import { problemOf, useCall, useSession, useTitle } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { useDraft, useWords } from './words.ts';

const time = (iso: string, locale: string) => new Date(iso).toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' });
export function HistoryPage() {
  const { client, config, label, locale, preview } = useSession(), w = useWords(), toasts = useToasts(), { store, live, changes } = useDraft(), releases = useCall('config', 'configReleases', { body: {} }), people = useCall('config', 'people', { body: {} }).data, [file, setFile] = useState<ConfigFile | null>(null), [wrong, setWrong] = useState(''), [busy, setBusy] = useState(0), input = useRef<HTMLInputElement>(null);
  useTitle(w('nav.history'));
  if (!releases.data || !store) return <Waiting error={releases.error} retry={releases.refetch} />;
  const published = releases.data.filter(r => r.state === 'published');
  const restore = async (id: number) => {
    setBusy(id);
    try {
      await store.flush();
      const old = store.get().snapshot, had = changes.length > 0;
      await client.call('configRestore', { id, body: {} });
      await store.reload();
      toasts.show({ text: w(had ? 'history.restoredOver' : 'history.restored', { n: id }), undo: () => { store.edit(() => old); } });
    } catch (e) { toasts.show({ tone: 'bad', text: label(problemOf(e)?.message) || w('failed') }); }
    setBusy(0);
  };
  const save = async () => {
    const text = exportConfig(live, config.release, new Date());
    if (preview) { try { await navigator.clipboard.writeText(text); toasts.show({ text: w('history.copied') }); } catch { toasts.show({ tone: 'bad', text: w('history.noCopy') }); } return; }
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' })), a = Object.assign(document.createElement('a'), { href: url, download: `plm-konfiguration-${config.release}.json` });
    a.click(); setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const read = async (f: File | undefined) => { if (!f) return; setWrong(''); try { setFile(importConfig(await f.text())); } catch (e) { const text = (e as { text?: { de: string; en: string } }).text; setWrong(text ? text[locale] : w('read.failed')); } };
  return <div className="page scroll" role="region" tabIndex={0} aria-label={w('nav.history')}><div className="top"><div className="grow"><h1>{w('nav.history')}</h1><p className="dim">{w('history.hint')}</p></div><div className="row"><Button icon={preview ? 'copy' : 'download'} onClick={() => void save()}>{w(preview ? 'history.copy' : 'history.export')}</Button><Button icon="upload" onClick={() => input.current?.click()}>{w('history.import')}</Button><input ref={input} type="file" hidden accept=".json,application/json" onChange={e => { void read(e.target.files?.[0]); e.target.value = ''; }} /></div></div>
    {wrong && <div className="inset"><Notice kind="bad">{wrong}</Notice></div>}
    {published.length ? <ol className="releases">{published.map(r => <li key={r.id}><div className="grow"><p><strong>{w('history.release', { n: r.id })}</strong> {r.id === config.release && <Badge tone="good">{w('history.current')}</Badge>}</p><p>{r.note || <span className="dim">{w('history.noNote')}</span>}</p><p className="dim">{r.publishedAt && `${showDay(r.publishedAt, locale)}, ${time(r.publishedAt, locale)}`}{r.publishedBy !== undefined && ` · ${people?.find(p => p.id === r.publishedBy)?.name ?? `#${r.publishedBy}`}`}</p></div>{r.id !== config.release && <Button icon="undo" busy={busy === r.id} disabled={busy > 0} onClick={() => void restore(r.id)}>{w('history.restore')}</Button>}</li>)}</ol> : <Empty title={w('history.none')} />}
    {file && <ImportDialog file={file} close={() => setFile(null)} />}</div>;
}

function ImportDialog({ file, close }: { file: ConfigFile; close: () => void }) {
  const { locale } = useSession(), w = useWords(), toasts = useToasts(), { store, snapshot, live } = useDraft(), [way, setWay] = useState<'add' | 'replace'>('add'), next = completeSnapshot(way === 'add' ? mergeConfig(snapshot, file.snapshot) : file.snapshot, live), found = compareSnapshots(snapshot, next), n = (action: string) => found.filter(c => c.action === action).length;
  const take = () => { const undo = store!.edit(s => way === 'add' ? mergeConfig(s, file.snapshot) : file.snapshot); toasts.show({ text: w('import.done'), undo }); close(); };
  return <Dialog open onClose={close} title={w('import.title')} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!found.length} onClick={take}>{w('import.take')}</Button></>}><div className="stack">
    <p>{w('import.from', { n: file.release, date: file.exportedAt ? showDay(file.exportedAt, locale) : '' })}</p>
    <Segments label={w('import.way')} value={way} options={[{ value: 'add', label: w('import.add') }, { value: 'replace', label: w('import.replace') }]} onChange={setWay} /><p className="fieldhint">{w(way === 'add' ? 'import.addHint' : 'import.replaceHint')}</p>
    <p role="status"><strong>{found.length ? w('import.result', { added: n('added'), changed: n('changed'), retired: n('retired') }) : w('import.same')}</strong></p></div></Dialog>;
}
