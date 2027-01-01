// Ausgeben als Datei oder zum Kopieren. Der Auftrag läuft im Hintergrund, der Dialog wartet darauf.
import { useEffect, useRef, useState } from 'react';
import type { ExportResult, StartExport } from '@plm/contracts';
import { Button, Dialog, Meter, Notice, Segments } from '@plm/ui';
import { showCount, showSize } from '../../format.ts';
import { problemOf, useCall, useSession } from '../../session.tsx';
import { Trouble, useAction } from '../parts/actions.tsx';
import { forClipboard } from './copy.ts';
import './io.css';
import { copyFrom, useWords } from './words.ts';

type Format = StartExport['format'] | 'copy';
export default function ExportDialog({ kind, name = '', chosen, what, close }: { kind: StartExport['kind']; /** Name der Baugruppe */ name?: string; /** So viele Teile sind gewählt, sonst gilt die ganze Liste */ chosen?: number | undefined; what: Omit<StartExport, 'format'>; close: () => void }) {
  const levels = kind === 'ebom' && !what.totals, { client, label, locale, preview } = useSession(), w = useWords(), [format, setFormat] = useState<Format>(preview ? 'copy' : 'xlsx'), [deep, setDeep] = useState<'one' | 'all'>(what.multiLevel === false ? 'one' : 'all'), [job, setJob] = useState<number | null>(null), [text, setText] = useState<string | null>(null), [said, setSaid] = useState(''), field = useRef<HTMLTextAreaElement>(null), { busy, error, run } = useAction();
  const state = useCall('job', 'jobGet', { id: job ?? 0, body: {} }, { enabled: job !== null, refetchInterval: q => q.state.data?.state === 'done' || q.state.data?.state === 'failed' ? false : 300 }), done = job !== null && state.data?.state === 'done' ? state.data.result as ExportResult : undefined, failed = state.data?.state === 'failed', running = busy || (job !== null && !done && !failed && !state.error);
  const again = () => { setJob(null); setText(null); setSaid(''); };
  const start = () => run(async () => { again(); setJob((await client.call('exportStart', { body: { ...what, format: format === 'copy' ? 'csv' : format, ...(levels && { multiLevel: deep === 'all' }) } })).id); });
  const address = done && `${client.fileUrl(done.sha256)}${preview ? '' : `?name=${encodeURIComponent(done.name)}`}`, ready = done && address ? done.fileId : 0;
  useEffect(() => {
    if (!ready || !done || !address) return;
    if (format !== 'copy') { const a = document.createElement('a'); a.href = address; a.download = done.name; a.click(); return; }
    let here = true;
    fetch(address).then(async r => { if (!r.ok) throw new Error(String(r.status)); const csv = await r.text(); if (here) setText(forClipboard(csv, locale === 'de' ? ';' : ',')); }).catch(() => { if (here) setSaid(w('failed')); });
    return () => { here = false; };
  }, [ready]);
  const hint = kind !== 'parts' ? '' : chosen === undefined ? w('export.hintView') : w('export.hintRows', { n: showCount(chosen, locale) }), rows = done ? showCount(done.rows, locale) : '';
  const copy = async () => { setSaid(w(await copyFrom(field.current!) ? 'export.copied' : 'export.notCopied', { rows })); };
  const pick = (f: Format) => { setFormat(f); again(); };
  return <Dialog open onClose={close} title={w(what.totals ? 'export.totals' : `export.${kind}`, { name })} footer={<><Button onClick={close}>{w(done ? 'close' : 'cancel')}</Button>{text !== null ? <Button kind="main" icon="copy" onClick={() => { void copy(); }}>{w('export.copyAll')}</Button> : done && format !== 'copy' ? <a className="button main" href={address} download={done.name}>{w('export.download')}</a> : <Button kind="main" icon="download" busy={running} onClick={() => { void start(); }}>{w('export.run')}</Button>}</>}>
    <div className="form">{hint && <p className="dim">{hint}</p>}
      {preview ? <Notice kind="calm">{w('export.preview')}</Notice> : <Segments label={w('export.format')} value={format} onChange={pick} disabled={running} options={(['xlsx', 'csv', 'pdf', 'copy'] as const).map(value => ({ value, label: w(`export.${value}`) }))} />}
      {levels && <Segments label={w('export.levels')} value={deep} onChange={v => { setDeep(v); again(); }} disabled={running} options={[{ value: 'one', label: w('export.one') }, { value: 'all', label: w('export.all') }]} />}
      {running && <Meter share={state.data?.progress ?? 0} label={w('export.running')} />}
      {done && format !== 'copy' && <Notice kind="good">{w('export.ready', { name: done.name, rows, size: showSize(done.size, locale) })}</Notice>}
      {text !== null && <><p role="status">{said || w('export.copyReady', { rows })}</p><textarea ref={field} className="field copyfield" readOnly rows={10} aria-label={w('export.table')} value={text} /></>}
      {text === null && said && <Notice kind="bad">{said}</Notice>}
      {failed && <Notice kind="bad">{label(state.data?.error) || w('failed')}</Notice>}<Trouble error={error ?? (problemOf(state.error) ? state.error : null)} />
    </div></Dialog>;
}
