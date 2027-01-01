// Vergleich mit einer anderen Revision oder Baseline: dieselben Farben in der Liste und im 3D-Modell
import { Suspense, useMemo, useState } from 'react';
import type { CompareItem, CompareRow, Output } from '@plm/contracts';
import { displayValue } from '@plm/core/naming';
import { Button, DateInput, Empty, Field, Select, Switch, Table, type Column } from '@plm/ui';
import { ComingExport } from './export.ts';
import { useCall, usePlace, useSession } from '../../session.tsx';
import { showDay } from '../../format.ts';
import { Waiting } from '../problem.tsx';
import { useWords } from './words.ts';
import { useWorkspace } from './workspace.ts';

/** „rev:12“, „baseline:3“ oder „date:2026-12-01“ */
export interface Other { revisionId: number; rule: string; designRevisionId: number | undefined; name: string }
export function useOther(text: string | undefined, detail: Output<'partGet'> | undefined): { other: Other | undefined; options: { value: string; label: string; group: string }[] } {
  const w = useWords(), { locale, t } = useSession(), part = detail?.part, [kind, number] = (text ?? '').split(':'), lines = useCall('part', 'baselineList', { id: part?.id ?? 0, body: {} }, { enabled: part !== undefined });
  const day = kind === 'date' ? number : undefined, released = day ? (part?.revisions ?? []).filter(r => r.releasedAt && r.releasedAt.slice(0, 10) <= day).sort((a, b) => b.seq - a.seq)[0] : undefined;
  const baseline = kind === 'baseline' ? lines.data?.find(b => b.id === Number(number)) : undefined, revision = kind === 'rev' ? Number(number) : day ? released?.id : baseline?.rootRevisionId, found = useCall('part', 'partGet', { id: part?.id ?? 0, ...(revision && { revision }), body: {} }, { enabled: part !== undefined && !!revision });
  return useMemo(() => {
    const options = [...(part?.revisions ?? []).filter(r => r.id !== detail?.revision.id).reverse().map(r => ({ value: `rev:${r.id}`, label: t('sheet.revision', { code: r.code }), group: t('sheet.revisions') })), ...(lines.data ?? []).map(b => ({ value: `baseline:${b.id}`, label: b.name, group: w('compare.baselines') }))], r = found.data?.revision;
    return { options, other: r && r.id === revision ? { revisionId: r.id, rule: day ? `date:${day}` : baseline ? `baseline:${baseline.id}` : r.state === 'released' || r.state === 'superseded' ? 'as_released' : 'latest', designRevisionId: r.designs.find(d => d.role === 'primary')?.designRevisionId, name: day ? showDay(day, locale) : options.find(o => o.value === text)?.label ?? '' } : undefined };
  }, [part, detail, lines.data, found.data, baseline, day, locale, revision, text, t, w]);
}

export function ComparePane({ text, other, options }: { text: string | undefined } & ReturnType<typeof useOther>) {
  const { config, locale, router, t } = useSession(), { query, path } = usePlace(router), w = useWords(), { detail, rule, selection, select, scene } = useWorkspace(), multiLevel = query['ebenen'] !== '1', [exporting, setExporting] = useState(false);
  const found = useCall('part', 'bomCompare', { body: { left: { kind: 'ebom', revisionId: other?.revisionId ?? 1, rule: other?.rule ?? 'latest' }, right: { kind: 'ebom', revisionId: detail.revision.id, rule }, multiLevel } }, { enabled: other !== undefined }), rows = useMemo(() => (found.data?.rows ?? []).filter(r => r.change !== 'same'), [found.data]);
  const go = (next: Record<string, string>) => router.go({ path, query: { ...query, ...next } }, true), side = (r: CompareRow) => (r.right ?? r.left)!, n = (i: CompareItem | undefined) => !i ? '–' : i.quantity === null ? w('ebom.asRequired') : displayValue(config, undefined, i.quantity, locale);
  const columns = useMemo((): Column<CompareRow>[] => [
    { key: 'name', title: w('align.what'), width: 190, grow: 1, render: r => <span className={`two tone ${r.change}`}><span className="cut strong">{side(r).part?.hidden ? t('parts.hidden') : side(r).part?.name ?? side(r).name}</span><small className="dim cut">{w(`compare.${r.change as 'added' | 'removed' | 'changed' | 'moved'}`)} · {side(r).inName}</small></span> },
    { key: 'count', title: w('compare.before'), width: 130, end: true, render: r => <span className="two"><span className="strong">{r.left?.quantity === r.right?.quantity && r.left && r.right ? n(r.right) : `${n(r.left)} → ${n(r.right)}`}</span><small className="dim cut">{r.fields.slice(0, 2).map(f => f === 'revision' ? `${r.left?.part?.revision ?? '?'} → ${r.right?.part?.revision ?? '?'}` : f in FIELDS ? w(FIELDS[f as keyof typeof FIELDS]) : f).join(', ')}</small></span> },
  ], [w, t, config, locale]);
  return <div className="sidepane">
    <div className="paneltools formgrid"><Select label={w('compare.with')} placeholder={w('compare.choose')} options={options} value={text?.startsWith('date:') ? null : text ?? null} onChange={v => go({ mit: v ?? '' })} /><Field side label={w('compare.date')}><DateInput max={new Date().toISOString().slice(0, 10)} value={text?.startsWith('date:') ? text.slice(5) : null} onChange={d => go({ mit: d ? `date:${d}` : '' })} /></Field><Switch checked={multiLevel} onChange={on => go({ ebenen: on ? '' : '1' })}>{w('compare.levels')}</Switch>{other && rows.length > 0 && <Button small icon="download" onClick={() => setExporting(true)}>{w('io.exportCompare')}</Button>}</div>
    {text?.startsWith('date:') && !other && detail.part.id && !detail.part.revisions.some(r => r.releasedAt && r.releasedAt.slice(0, 10) <= text.slice(5)) ? <Empty icon="compare" title={w('compare.noRelease')} /> : !text || (!options.length && !text.startsWith('date:')) ? <Empty icon="compare" title={w(options.length ? 'compare.choose' : 'compare.nothing')} /> : !other || !found.data ? <Waiting error={found.error} retry={found.refetch} /> : rows.length === 0 ? <Empty icon="check" title={w('compare.same')} />
      : <Table label={w('tab.vergleich')} count={rows.length} row={i => rows[i]} rowKey={i => i} rowHeight={58} columns={columns} active={selection.compare ?? -1} onActive={i => {
        // Entfallenes gibt es im gezeigten Modell nicht mehr, dort bleibt dann nur die Farbe aus dem Vergleich
        const r = rows[i]!.right, nodes = r && scene ? scene.nodes.partId.flatMap((p, x) => p === r.part?.id && p !== undefined ? [x] : []) : [];
        select({ ebom: -1, scene: nodes, compare: i });
      }} />}
    {exporting && other && <Suspense fallback={null}><ComingExport kind="compare" what={{ kind: 'compare', multiLevel, compare: { left: { kind: 'ebom', revisionId: other.revisionId, rule: other.rule }, right: { kind: 'ebom', revisionId: detail.revision.id, rule } } }} close={() => setExporting(false)} /></Suspense>}
    <p className="strip">{w('compare.legend')}</p>
  </div>;
}
const FIELDS = { part: 'field.part', revision: 'field.revision', quantity: 'field.quantity', unit: 'field.unit', findNo: 'field.findNo', substitutes: 'field.substitutes', placement: 'field.placement' } as const;
