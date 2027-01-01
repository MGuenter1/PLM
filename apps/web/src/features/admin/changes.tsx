// Was der Entwurf gegenüber dem gültigen Stand ändert, in Worten statt in Feldern
import { useMemo, type ReactNode } from 'react';
import type { ConfigChange, Snapshot } from '@plm/core/config-draft';
import { Badge } from '@plm/ui';
import { Link, useSession } from '../../session.tsx';
import { readCondition } from './condition.ts';
import { readTemplate } from './template.ts';
import { useDraft, useWords, type Words } from './words.ts';

const PLACES: Partial<Record<ConfigChange['kind'], string>> = { attribute: 'attribute', class: 'klassen', list: 'listen', numberScheme: 'nummern', revisionScheme: 'nummern', unit: 'nummern', group: 'nummern' };
const FIELDS = ['label', 'help', 'groupKey', 'scope', 'dataType', 'listKey', 'refTarget', 'unit', 'decimals', 'minValue', 'maxValue', 'maxLength', 'pattern', 'isUnique', 'filterable', 'facet', 'editableAfterRelease', 'origin', 'formula', 'visibleIf', 'readRoles', 'writeRoles', 'remindDays', 'state', 'parentKey', 'kind', 'selectable', 'defaultUnit', 'nameRule', 'numberScheme', 'revisionScheme', 'active', 'alphabet', 'sort'] as const;
const fieldName = (key: string, w: Words) => (FIELDS as readonly string[]).includes(key) ? w(`field.${key as (typeof FIELDS)[number]}`) : undefined;

/** Name eines Teils der Konfiguration, auch wenn er nur im alten Stand steht */
export function useNameOf() {
  const { label } = useSession(), { snapshot, live } = useDraft();
  return useMemo(() => {
    const of = (s: Snapshot, kind: ConfigChange['kind'], key: string) => kind === 'unit' ? s.units.find(u => u.code === key)?.code : kind === 'transition' ? undefined : ({ list: s.lists, group: s.groups, attribute: s.attributes, class: s.classes, numberScheme: s.numberSchemes, revisionScheme: s.revisionSchemes, state: s.states })[kind].find(x => x.key === key)?.label;
    return (kind: ConfigChange['kind'], key: string): string => { const found = of(snapshot, kind, key) ?? of(live, kind, key); return typeof found === 'string' ? found : found ? label(found) : key; };
  }, [snapshot, live, label]);
}

export function ChangeList({ go }: { go?: () => void }) {
  const { label, locale, t } = useSession(), w = useWords(), { changes, snapshot } = useDraft(), nameOf = useNameOf();
  const plain = (field: string, v: unknown): string => {
    if (v === null || v === undefined || v === '') return w('change.nothing');
    if (typeof v === 'boolean') return w(v ? 'yes' : 'no');
    if (typeof v === 'number') return v.toLocaleString(locale);
    if (Array.isArray(v)) return v.map(x => plain(field, x)).join(', ');
    if (typeof v === 'object') return 'de' in v ? label(v as { de: string }) : JSON.stringify(v);
    const s = String(v);
    return field === 'dataType' ? t(`type.${s as 'text'}`) : field === 'listKey' ? nameOf('list', s) : field === 'groupKey' ? nameOf('group', s) : field === 'parentKey' ? nameOf('class', s) : field === 'numberScheme' || field === 'revisionScheme' ? nameOf(field, s) : field === 'nameRule' ? readTemplate(s) ?? s
      : field === 'kind' ? w(`kind.${s as 'raw'}`) : field === 'scope' ? w(`scope.${s as 'part'}`) : field === 'origin' && s !== 'computed' ? w(`origin.${s as 'cad'}`) : field === 'refTarget' ? w(`target.${s as 'part'}`) : field === 'state' ? w(s === 'retired' ? 'mark.off' : 'change.inUse')
      : field === 'visibleIf' ? readCondition(s)?.tests.map(x => `${nameOf('attribute', x.key)} ${w(`op.${x.op}`)} ${x.values.map(y => itemName(x.key, String(y))).join(', ')}`).join('; ') ?? s : s;
  };
  const itemName = (attributeKey: string, item: string) => { const list = snapshot.attributes.find(a => a.key === attributeKey)?.listKey, found = snapshot.lists.find(l => l.key === list)?.items.find(i => i.key === item); return found ? label(found.label) : item; };
  const line = (c: ConfigChange, field: string, [from, to]: [unknown, unknown]): ReactNode => {
    const child = /^(items|attributes)\.(.+)$/.exec(field), state = from === null ? 'change.plus' : to === null || (typeof to === 'object' && (to as { active?: boolean }).active === false && (from as { active?: boolean }).active !== false) ? 'change.minus' : 'change.other';
    if (child) { const item = (to ?? from) as { label?: { de: string } }; return w(state, { name: child[1] === 'items' ? label(item.label) : nameOf('attribute', child[2]!) }); }
    const name = fieldName(field, w);
    return name && c.action !== 'added' ? <>{name}: <span className="dim">{plain(field, from)}</span> → <strong>{plain(field, to)}</strong></> : null;
  };
  return <ul className="changes">{changes.map(c => {
    const place = PLACES[c.kind], lines = c.action === 'retired' ? [] : Object.entries(c.fields).flatMap(([f, v]) => { const text = line(c, f, v); return text ? [<li key={f}>{text}</li>] : []; }), name = c.kind === 'transition' ? c.key.split('>').map(k => nameOf('state', k)).join(' → ') : nameOf(c.kind, c.key);
    return <li key={`${c.kind} ${c.key}`}><div className="row"><Badge tone={c.action === 'added' ? 'good' : c.action === 'retired' ? 'warn' : 'info'}>{w(c.action === 'added' ? 'mark.new' : c.action === 'retired' ? 'mark.off' : 'mark.changed')}</Badge><span>{w(`element.${c.kind}`)}</span>{place ? <Link to={['verwaltung', place, ...(place === 'nummern' ? [] : [c.key])]} onClick={go}>{name}</Link> : <strong>{name}</strong>}</div>{lines.length > 0 && <ul>{lines.slice(0, 12)}{lines.length > 12 && <li className="dim">{w('attribute.more', { n: lines.length - 12 })}</li>}</ul>}</li>;
  })}</ul>;
}
