import { useCallback, useState } from 'react';
import type { DesignRow, PartRow } from '@plm/contracts';
import { Select, type Option } from '@plm/ui';
import { useSession } from '../../session.tsx';

interface Props<R> { label: string; placeholder: string; value: R | null; onPick(row: R | null): void; except?: number | undefined }
/** Bauteil suchen, mit Nummer, Benennung oder Norm */
export function PartPicker({ label, placeholder, value, onPick, except }: Props<PartRow>) {
  const { client, t } = useSession(), [rows] = useState(() => new Map<number, PartRow>());
  const load = useCallback(async (text: string, signal: AbortSignal): Promise<Option<number>[]> => {
    const found = text ? await client.call('suggest', { q: text, limit: 20, body: {} }, { signal }) : (await client.call('partsQuery', { body: { filters: [], sort: [{ key: '$updated_at', dir: 'desc' }], columns: [], facets: [], offset: 0, limit: 20 } }, { signal })).rows;
    for (const r of found) rows.set(r.id, r);
    return found.filter(r => !r.hidden).map(r => ({ value: r.id, label: r.name, hint: r.usage === 'active' ? r.number : `${r.number} · ${t(`usage.${r.usage}`)}`, disabled: r.id === except || r.usage === 'blocked' }));
  }, [client, except, rows, t]);
  return <Select<number> label={label} placeholder={placeholder} load={load} value={value?.id ?? null} shown={value ? `${value.number} ${value.name}` : undefined} onChange={id => onPick(id === null ? null : rows.get(id) ?? null)} />;
}
/** 3D-Modell suchen */
export function DesignPicker({ label, placeholder, value, onPick, except }: Props<DesignRow>) {
  const { client } = useSession(), [rows] = useState(() => new Map<number, DesignRow>());
  const load = useCallback(async (text: string, signal: AbortSignal): Promise<Option<number>[]> => {
    const found = (await client.call('designList', { ...(text && { text }), limit: 30, body: {} }, { signal })).rows;
    for (const r of found) rows.set(r.id, r);
    return found.map(r => ({ value: r.id, label: r.name, hint: r.number, disabled: r.id === except }));
  }, [client, except, rows]);
  return <Select<number> label={label} placeholder={placeholder} load={load} value={value?.id ?? null} shown={value ? `${value.number} ${value.name}` : undefined} onChange={id => onPick(id === null ? null : rows.get(id) ?? null)} />;
}
