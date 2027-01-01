// Kleine Teile, die mehrere Seiten der Verwaltung benutzen
import { useState, type ReactNode } from 'react';
import type { Label } from '@plm/contracts';
import { Badge, Button, Dialog, Field, Select, TextInput, type Option } from '@plm/ui';
import { useSession } from '../../session.tsx';
import { useDraft, useWords } from './words.ts';

/** Name auf Deutsch und Englisch */
export function LabelFields({ value, onChange, readOnly, name }: { value: Label; onChange: (value: Label) => void; readOnly?: boolean; name?: string }) {
  const w = useWords(), { locale } = useSession();
  const de = <Field key="de" label={name ?? w('name')} readOnly={readOnly} required error={value.de.trim() ? undefined : w('nameMissing')}><TextInput value={value.de} maxLength={120} onChange={v => onChange({ ...value, de: v })} /></Field>;
  const en = <Field key="en" label={w('nameEn')} readOnly={readOnly}><TextInput value={value.en ?? ''} maxLength={120} placeholder={readOnly ? '' : value.de} onChange={v => onChange(v ? { ...value, en: v } : { de: value.de })} /></Field>;
  return <div className="pair">{locale === 'en' ? [en, de] : [de, en]}</div>;
}
export type Mark = 'new' | 'changed' | 'off';
export function MarkBadge({ mark }: { mark: Mark | undefined }) { const w = useWords(); return mark ? <Badge tone={mark === 'new' ? 'good' : mark === 'changed' ? 'info' : 'warn'}>{w(`mark.${mark}`)}</Badge> : null; }

/** Ein Name genügt, alles andere lässt sich danach daneben einstellen */
export function NameDialog({ title, label, hint, action, children, close, save }: { title: string; label: string; hint?: string; action: string; children?: ReactNode; close: () => void; save: (name: string) => void }) {
  const w = useWords(), [name, setName] = useState(''), go = () => { if (name.trim()) { save(name.trim()); close(); } };
  return <Dialog open size="small" onClose={close} title={title} footer={<><Button onClick={close}>{w('cancel')}</Button><Button kind="main" disabled={!name.trim()} onClick={go}>{action}</Button></>}>
    <form className="stack" onSubmit={e => { e.preventDefault(); go(); }}><Field label={label} hint={hint} required><TextInput value={name} maxLength={120} onChange={setName} /></Field>{children}<button type="submit" hidden /></form>
  </Dialog>;
}
/** Alle Einheiten, nach Messgröße gruppiert */
export function UnitSelect({ value, onChange }: { value: string | undefined; onChange: (code: string | undefined) => void }) {
  const { label } = useSession(), { snapshot } = useDraft(), w = useWords(), sizes = new Map<string, string>();
  const options: Option[] = [...snapshot.units].sort((a, b) => a.dimension.localeCompare(b.dimension) || a.factor - b.factor).map(u => ({ value: u.code, label: u.code === '1' ? w('unit.none') : u.code, hint: label(u.label), group: sizes.get(u.dimension) ?? sizes.set(u.dimension, dimensionName(u.dimension, w)).get(u.dimension)! }));
  return <Select options={options} value={value ?? null} clearable onChange={v => onChange(v ?? undefined)} placeholder={w('unit.none')} />;
}
const DIMENSIONS = ['angle', 'area', 'count', 'current', 'density', 'energy', 'force', 'frequency', 'hardness', 'length', 'mass', 'power', 'pressure', 'speed', 'temperature', 'time', 'torque', 'voltage', 'volume'] as const;
export const dimensionName = (key: string, w: ReturnType<typeof useWords>): string => (DIMENSIONS as readonly string[]).includes(key) ? w(`dimension.${key as (typeof DIMENSIONS)[number]}`) : key;
