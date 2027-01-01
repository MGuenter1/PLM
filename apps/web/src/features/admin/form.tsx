// Lebende Vorschau: So sieht das Attribut später im Formular aus, samt Bedingung, Grenzen und Pflicht.
import { useEffect, useMemo, useState } from 'react';
import type { AttrValue, Attrs, Config } from '@plm/contracts';
import { checkValue, entriesOf, isEmpty, isVisible, normalizeAttrs, type Entry } from '@plm/core/attributes';
import { compile, references as readBy } from '@plm/core/config-draft';
import { AttributeField } from '@plm/ui';
import { useSession } from '../../session.tsx';
import { useReferences } from '../parts/references.ts';
import { readCondition } from './condition.ts';
import { useDraft, useWords } from './words.ts';

const needs = (text: string | undefined): string[] => { if (!text) return []; try { return [...readBy(compile(text))]; } catch { return []; } };

/** Ein Wert, mit dem das Attribut zu sehen ist, damit die Vorschau nicht leer beginnt */
function opening(config: Config, entry: Entry): Attrs {
  const out: Attrs = {}, known = entry.def.visibleIf ? readCondition(entry.def.visibleIf) : null, defs = new Map(config.attributes.map(a => [a.key, a]));
  for (const t of (known?.join === 'or' ? known.tests.slice(0, 1) : known?.tests) ?? []) {
    const def = defs.get(t.key), items = config.lists.find(l => l.key === def?.listKey)?.items.filter(i => i.active) ?? [], number = t.values[0];
    const value: AttrValue | undefined = t.op === 'in' ? t.values[0] : t.op === 'empty' ? undefined : typeof number === 'number' ? t.op === '>' ? number + 1 : t.op === '<' ? number - 1 : number
      : items.find(i => !t.values.includes(i.key))?.key ?? (def?.dataType === 'boolean' ? true : def?.dataType === 'text' ? 'x' : def?.dataType === 'date' ? '2027-01-01' : def?.dataType === 'number' || def?.dataType === 'integer' ? 1 : undefined);
    if (value !== undefined) out[t.key] = def?.dataType === 'multilist' && typeof value === 'string' ? [value] : value;
  }
  return out;
}

/** `attributeKey` zeigt dieses Attribut und alle, mit denen es zusammenhängt. Ohne ihn erscheint das ganze Formular der Klasse. */
export function FormPreview({ classKey, attributeKey }: { classKey: string | undefined; attributeKey?: string }) {
  const { config: live, label } = useSession(), w = useWords(), { snapshot, look } = useDraft(), references = useReferences(), config = useMemo((): Config => ({ ...live, ...snapshot }), [live, snapshot]);
  // Ohne Klasse gibt es keine Regeln: dann steht das Attribut für sich
  const entries = useMemo((): Entry[] => classKey && entriesOf(snapshot, classKey).some(e => !attributeKey || e.def.key === attributeKey) ? entriesOf(snapshot, classKey) : snapshot.attributes.map(def => ({ def, rule: { attributeKey: def.key, sort: def.sort } })), [snapshot, classKey, attributeKey]);
  const main = entries.find(e => e.def.key === attributeKey), condition = main?.def.visibleIf, [values, setValues] = useState<Attrs>(() => main ? opening(config, main) : {});
  useEffect(() => { if (main) setValues(old => ({ ...opening(config, main), ...(Object.hasOwn(old, main.def.key) && { [main.def.key]: old[main.def.key]! }) })); }, [condition, attributeKey, main?.def.dataType, main?.def.listKey]);   // eslint: nur bei neuer Bedingung oder Art neu beginnen
  const shown = attributeKey && main ? entries.filter(e => e === main || needs(main.def.visibleIf).concat(needs(main.def.formula)).includes(e.def.key) || needs(e.def.visibleIf).includes(attributeKey)) : entries;
  const usable = useMemo(() => Object.fromEntries(Object.entries(values).filter(([k]) => look.defs.has(k))), [values, look]), attrs = classKey ? normalizeAttrs(snapshot, classKey, usable) : usable, set = (key: string, v: AttrValue | null) => setValues(({ [key]: _, ...rest }) => v === null ? rest : { ...rest, [key]: v });
  const order = (e: Entry) => attributeKey && e !== main && main && needs(main.def.visibleIf).includes(e.def.key) ? 0 : e === main ? 1 : 2;
  return <div className="formpreview">{[...shown].sort((a, b) => order(a) - order(b)).map(({ def, rule }) => {
    if (!isVisible(def, { ...usable, ...attrs })) return def.key === attributeKey ? <p key={def.key} className="dim">{w('preview.hidden', { name: label(def.label) })}</p> : null;
    const value = (def.dataType === 'computed' ? attrs[def.key] : usable[def.key]) ?? null, wrong = value === null || isEmpty(value) || def.dataType === 'computed' ? null : checkValue(snapshot, { def, rule }, value);
    return <AttributeField key={`${def.key} ${def.dataType}`} side config={config} def={def} rule={rule} value={value} references={references} required={rule.requiredFrom === 'in_work'} missing={rule.requiredFrom !== undefined && rule.requiredFrom !== 'in_work'} error={wrong ? label(wrong.message) : undefined} onChange={v => set(def.key, v)} />;
  })}</div>;
}
