// Zeilen aus Excel einfügen: erst die Vorschau, dann alles in einem Schritt
import { useMemo, useState } from 'react';
import { displayValue } from '@plm/core/naming';
import { Button, Dialog, Loading, Notice } from '@plm/ui';
import { useCall, useSession } from '../../session.tsx';
import { readPasted } from './lines.ts';
import { useWords } from './words.ts';
import { useLines } from './ebom.tsx';
import { useWorkspace, type Assembly } from './workspace.ts';

const LIMIT = 500;
export function PasteDialog({ assembly, text: given, close }: { assembly: Assembly; text: string; close: () => void }) {
  const { config, locale, t } = useSession(), w = useWords(), { edits } = useWorkspace(), [text, setText] = useState(given), all = useMemo(() => readPasted(text), [text]), rows = all.slice(0, LIMIT), lines = useLines(assembly, 'latest');
  const numbers = useMemo(() => [...new Set(rows.map(r => r.number).filter(Boolean))].sort(), [rows]);
  const found = useCall('part', 'partsQuery', { body: { filters: [{ key: '$number', op: 'in', values: numbers }], sort: [], columns: [], facets: [], offset: 0, limit: LIMIT } }, { enabled: numbers.length > 0 }), parts = useMemo(() => new Map(found.data?.rows.map(r => [r.number, r])), [found.data]);
  const units = useMemo(() => new Map(config.units.flatMap(u => [u.code, u.label.de, u.label.en ?? u.code].map(x => [x.toLowerCase(), u] as const))), [config]), waiting = numbers.length > 0 && !found.data;
  const taken = new Set(lines.data?.lines.map(l => l.findNo));
  const checked = rows.map((r, i) => {
    const part = parts.get(r.number), unit = r.unit ? units.get(r.unit.toLowerCase()) : undefined, count = (unit ?? (r.unit ? undefined : config.units.find(u => u.code === 'Stk')))?.dimension === 'count';
    const wrong = waiting ? '' : !part ? w('paste.noPart') : part.usage === 'blocked' ? w('paste.blocked') : part.id === assembly.partId ? w('paste.itself') : r.bad ? w(`paste.${r.bad}`) : r.unit && !unit ? w('paste.unit', { unit: r.unit }) : count && r.quantity !== null && !Number.isInteger(r.quantity) ? w('paste.pieces') : r.findNo !== undefined && (taken.has(r.findNo) || rows.findIndex(x => x.findNo === r.findNo) !== i) ? w('paste.taken', { pos: r.findNo }) : '';
    return { ...r, part, unit: unit?.code, wrong };
  }), good = checked.filter(r => r.part && !r.wrong), bad = checked.length - good.length;
  const save = async () => {
    if (await edits.ebom(w('paste.done', { n: good.length }), [{ revisionId: assembly.revisionId, version: lines.data!.version, ops: good.map(r => ({ op: 'add' as const, partId: r.part!.id, ...(r.asRequired ? { asRequired: true } : { quantity: r.quantity! }), ...(r.unit && { unit: r.unit }), ...(r.findNo && { findNo: r.findNo }) })) }])) close();
  };
  return <Dialog open keep size="wide" onClose={close} title={w('paste.title', { name: assembly.name })} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!good.length || bad > 0 || waiting || !lines.data} busy={edits.busy} onClick={() => void save()}>{w('paste.apply', { n: good.length })}</Button></>}>
    <p className="dim">{w('paste.hint')}</p>
    <textarea className="field pastefield" rows={rows.length ? 3 : 8} aria-label={w('paste.field')} value={text} onChange={e => setText(e.target.value)} />
    {all.length > LIMIT && <Notice>{w('paste.limit', { n: LIMIT })}</Notice>}{bad > 0 && !waiting && <Notice>{w('paste.bad', { n: bad })}</Notice>}
    {waiting ? <Loading>{t('loading')}</Loading> : checked.length > 0 && <div className="scroll"><table><thead><tr><th>{w('paste.row')}</th><th>{t('parts.number')}</th><th>{t('parts.name')}</th><th>{t('tree.quantity')}</th><th>{w('paste.check')}</th></tr></thead><tbody>{checked.map(r => <tr key={r.row}><td className="num">{r.row}</td><td className="num">{r.number}</td><td>{r.part?.name}</td><td className="num">{r.asRequired ? w('ebom.asRequired') : r.quantity === null ? '' : displayValue(config, undefined, r.quantity, locale)} {r.unit ?? ''}</td><td>{r.wrong ? <strong className="bad">{r.wrong}</strong> : w('paste.ok')}</td></tr>)}</tbody></table></div>}
  </Dialog>;
}
