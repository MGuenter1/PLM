// Mengenübersicht: jedes Teil einmal, über alle Ebenen summiert, mit Masse
import { Suspense, useMemo, useState } from 'react';
import type { TotalsRow } from '@plm/contracts';
import { displayValue } from '@plm/core/naming';
import { Button, Dialog, Notice, Table, type Column } from '@plm/ui';
import { useCall, useSession } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { ComingExport } from './export.ts';
import { useWords } from './words.ts';
import { useWorkspace } from './workspace.ts';

export function TotalsDialog({ close }: { close: () => void }) {
  const { config, locale, t } = useSession(), w = useWords(), { detail, rule } = useWorkspace(), found = useCall('part', 'ebomTotals', { id: detail.revision.id, rule, body: {} }), rows = found.data?.rows ?? [], [exporting, setExporting] = useState(false), n = (v: number) => displayValue(config, undefined, Number(v.toPrecision(6)), locale);
  const columns = useMemo((): Column<TotalsRow>[] => [
    { key: 'number', title: t('parts.number'), width: 70, render: r => <span className="num dim">{r.part.number}</span> }, { key: 'name', title: t('parts.name'), width: 200, grow: 1, render: r => <span className="cut strong">{r.part.hidden ? t('parts.hidden') : r.part.name}</span> },
    { key: 'quantity', title: t('tree.quantity'), width: 130, end: true, render: r => `${n(r.quantity)} ${r.unit}${r.asRequired ? ` + ${w('ebom.asRequired')}` : ''}` }, { key: 'mass', title: w('totals.mass'), width: 110, end: true, render: r => r.mass === undefined ? <span className="dim">{t('sheet.missingValue')}</span> : `${r.massEstimated ? '≈ ' : ''}${n(r.mass)} kg` },
  ], [t, w, config, locale]);
  if (exporting) return <Suspense fallback={null}><ComingExport kind="ebom" name={detail.revision.name} what={{ kind: 'ebom', revisionId: detail.revision.id, rule, totals: true }} close={() => setExporting(false)} /></Suspense>;
  return <Dialog open size="wide" onClose={close} title={w('totals.title')} footer={<><Button onClick={close}>{t('close')}</Button><Button icon="download" disabled={!rows.length} onClick={() => setExporting(true)}>{w('totals.export')}</Button></>}>{!found.data ? <Waiting error={found.error} retry={found.refetch} /> : <>
    <p className="row">{found.data.massKg !== null && <strong>{w('totals.sum', { n: `${found.data.massEstimated || found.data.massMissing ? '≈ ' : ''}${n(found.data.massKg)}` })}</strong>}<span className="dim">{w('totals.parts', { n: rows.length })}</span></p>
    {found.data.massMissing > 0 && <Notice>{w('totals.missing', { n: found.data.massMissing })}</Notice>}
    <div className="dialogtable"><Table label={w('totals.title')} count={rows.length} row={i => rows[i]} columns={columns} /></div></>}</Dialog>;
}
