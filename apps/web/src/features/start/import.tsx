// 3D-Datei als Design-BOM einlesen: erst der Bericht, dann die Übernahme. Einzelne Zeilen entscheidet man auf der Seite zum Einlesen.
import { useEffect, useState } from 'react';
import type { Output } from '@plm/contracts';
import { Button, Icon, Meter, Notice } from '@plm/ui';
import { showCount } from '../../format.ts';
import { Link, problemOf, useCall, useSession } from '../../session.tsx';

export const READABLE = /\.(step|stp|iges|igs|glb|stl|3mf)$/i;
export function ImportCard({ fileId, areaId }: { fileId: number; areaId: number }) {
  const { client, label, locale, t } = useSession(), [job, setJob] = useState<number | null>(null), [failed, setFailed] = useState(''), [busy, setBusy] = useState(false), [done, setDone] = useState<Output<'importConfirm'> | null>(null);
  const fail = (error: unknown) => { const p = problemOf(error); setFailed(p ? label(p.message) : t('error.title')); };
  // Das Einlesen ändert noch nichts, es legt nur einen Vorschlag an. Deshalb darf es von selbst beginnen.
  useEffect(() => { let here = true; client.call('importStart', { body: { fileId, areaId, createParts: 'propose' } }).then(j => { if (here) setJob(j.id); }, e => { if (here) fail(e); }); return () => { here = false; }; }, [fileId, areaId]);
  const state = useCall('job', 'jobGet', { id: job ?? 0, body: {} }, { enabled: job !== null, refetchInterval: q => q.state.data?.state === 'done' || q.state.data?.state === 'failed' ? false : 500 }).data;
  const report = useCall('job', 'importReport', { id: job ?? 0, body: {} }, { enabled: state?.state === 'done' && !done }).data, shown = done ?? report;
  const confirm = async () => { setBusy(true); try { setDone(await client.call('importConfirm', { id: job!, body: { decisions: [] } })); } catch (e) { fail(e); } finally { setBusy(false); } };
  if (failed || state?.state === 'failed') return <Notice kind="bad">{failed || (state?.error ? label(state.error) : t('error.title'))}</Notice>;
  if (!shown) return <Meter share={state?.progress ?? 0} label={t('import.running')} />;
  const n = (v: number) => showCount(v, locale);
  return <div className="read">
    <p>{t('import.found', { added: n(shown.added), kept: n(shown.kept), uncertain: n(shown.uncertain), removed: n(shown.removed) })}</p>
    {shown.notes.map((x, i) => <p key={i} className="dim">{label(x)}</p>)}
    {done ? <p className="row"><Icon name="check" />{t('import.done')}</p> : <div className="row"><Button kind="main" disabled={busy} onClick={() => { void confirm(); }}>{t('import.confirm')}</Button><Link className="button" to={['struktur', 'import', String(job)]}>{t('import.each')}</Link><span className="dim">{t('import.nothing')}</span></div>}
  </div>;
}
