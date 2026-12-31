// Aus der Beschreibung eines Attributs wird die passende Eingabe. Datenblatt, Anlegen, Massenänderung und Verwaltung benutzen denselben Baustein.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { AttributeDef, AttrValue, Config, PartClass } from '@plm/contracts';
import { lookup } from '@plm/core/attributes';
import { displayValue } from '@plm/core/naming';
import { Field } from './field.tsx';
import { Computed, DateInput, LinkInput, LongText, NumberInput, RangeInput, TextInput, YesNo, type RangeValue } from './inputs.tsx';
import { writeNumber } from './number.ts';
import { MultiSelect, Select, type Option } from './select.tsx';
import { useLocale } from './texts.ts';

type Lists = Pick<Config, 'lists' | 'attributes' | 'classes' | 'units' | 'groups'> & Parameters<typeof lookup>[0];
/** Sucht Teile, Modelle oder Personen für Verweise. Die Seite übergibt das, damit dieser Baustein keine Route kennt. */
export interface References { find(target: 'part' | 'design' | 'user', text: string, signal: AbortSignal): Promise<Option<number>[]>; name(target: 'part' | 'design' | 'user', id: number): Promise<string | undefined> }
export interface AttributeFieldProps {
  config: Lists; def: AttributeDef; /** Regel der Klasse: Pflicht, erlaubte Werte, Grenzen */ rule?: PartClass['attributes'][number] | undefined;
  value: AttrValue | null; onChange: (value: AttrValue | null) => void; references?: References | undefined;
  error?: string | undefined; required?: boolean | undefined; missing?: boolean | undefined; readOnly?: boolean | undefined; side?: boolean | undefined; quiet?: boolean | undefined; /** Wert der vorigen Revision, wenn er anders war */ was?: string | undefined;
}

export function AttributeField({ config, def, rule, value, onChange, references, error, required, missing, readOnly, side, quiet, was }: AttributeFieldProps) {
  const locale = useLocale(), label = (l: { de: string; en?: string | undefined } | undefined) => l ? (locale === 'en' && l.en) || l.de : '', unit = def.unit && def.unit !== '1' ? def.unit : undefined;
  const list = def.listKey ? lookup(config).lists.get(def.listKey) : undefined, allowed = rule?.allowed;
  const options = useMemo((): Option[] => {
    const chosen = new Set(Array.isArray(value) ? value : typeof value === 'string' ? [value] : []), all = [...list?.values() ?? []].sort((a, b) => a.sort - b.sort), parents = new Map(all.map(i => [i.key, i]));
    // Stillgelegte Werte bleiben nur sichtbar, wo sie schon gewählt sind
    const items = all.filter(i => (i.active && (!allowed?.length || allowed.includes(i.key))) || chosen.has(i.key)).map(i => ({ value: i.key, label: label(i.label), ...(i.color && { color: i.color }), ...(i.parentKey && { group: label(parents.get(i.parentKey)?.label) }) }));
    return items.sort((a, b) => ('group' in a ? a.group! : '').localeCompare('group' in b ? b.group! : '', locale));
  }, [list, allowed, value, locale]);
  const low = rule?.minValue ?? def.minValue, high = rule?.maxValue ?? def.maxValue, bounds = low !== undefined && high !== undefined ? `${writeNumber(low, locale)} – ${writeNumber(high, locale)}` : low !== undefined ? `≥ ${writeNumber(low, locale)}` : high !== undefined ? `≤ ${writeNumber(high, locale)}` : '';
  const input = () => {
    switch (def.dataType) {
      case 'text': return <TextInput value={typeof value === 'string' ? value : ''} maxLength={def.maxLength} onChange={v => onChange(v || null)} />;
      case 'longtext': return <LongText value={typeof value === 'string' ? value : ''} maxLength={def.maxLength} onChange={v => onChange(v || null)} />;
      case 'number': case 'integer': return <NumberInput value={typeof value === 'number' ? value : null} integer={def.dataType === 'integer'} unit={unit} placeholder={bounds} onChange={onChange} />;
      case 'boolean': return <YesNo value={typeof value === 'boolean' ? value : null} onChange={onChange} />;
      case 'date': return <DateInput value={typeof value === 'string' ? value : null} onChange={onChange} />;
      case 'list': return <Select options={options} value={typeof value === 'string' ? value : null} onChange={onChange} />;
      case 'multilist': return <MultiSelect options={options} value={Array.isArray(value) ? value : []} onChange={v => onChange(v.length ? v : null)} />;
      case 'link': return <LinkInput value={typeof value === 'string' ? value : ''} onChange={v => onChange(v || null)} />;
      case 'range': return <RangeInput unit={unit} value={typeof value === 'object' && value !== null && !Array.isArray(value) ? value as RangeValue : null} onChange={onChange} />;
      case 'reference': return <ReferenceInput target={def.refTarget ?? 'part'} references={references} value={typeof value === 'number' ? value : null} onChange={onChange} />;
      case 'computed': return <Computed unit={unit} value={value === null ? null : displayValue(config, def, value, locale)} />;
    }
  };
  return <Field label={label(def.label)} hint={!quiet && def.help ? label(def.help) : undefined} error={error} required={required ?? false} missing={missing && value === null} readOnly={readOnly} side={side} quiet={quiet} was={was}>{input()}</Field>;
}

const nobody: References = { find: async () => [], name: async () => undefined };
function ReferenceInput({ target, references = nobody, value, onChange }: { target: 'part' | 'design' | 'user'; references: References | undefined; value: number | null; onChange: (value: number | null) => void }) {
  const [names, setNames] = useState<ReadonlyMap<number, string>>(new Map()), known = value === null ? '' : names.get(value), load = useCallback((text: string, signal: AbortSignal) => references.find(target, text, signal), [references, target]);
  useEffect(() => {
    if (value === null || known !== undefined) return;
    let on = true;
    void references.name(target, value).then(n => { if (on) setNames(old => new Map(old).set(value, n ?? `#${value}`)); }, () => {});
    return () => { on = false; };
  }, [references, target, value, known]);
  return <Select<number> load={load} value={value} shown={known ?? '…'} onChange={(v, o) => { if (o) setNames(old => new Map(old).set(o.value, o.hint ? `${o.hint} ${o.label}` : o.label)); onChange(v); }} />;
}
