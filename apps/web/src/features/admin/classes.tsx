// Klassen und Attribute zum Ansehen. Bearbeiten, Probelauf und Veröffentlichen kommen mit AP3 und AP11.
import { useMemo } from 'react';
import type { PartClass } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { Icon, Split } from '@plm/ui';
import { Link, useSession, useTitle } from '../../session.tsx';

export function ClassPage({ classKey }: { classKey: string }) {
  const { config, label, look, t } = useSession(), cls = look.classes.get(classKey)!;
  useTitle(label(cls.label));
  const list = useMemo(() => {
    const children = new Map<string | undefined, PartClass[]>(), out: { cls: PartClass; level: number }[] = [];
    for (const c of [...config.classes].sort((a, b) => a.sort - b.sort)) (children.get(c.parentKey) ?? children.set(c.parentKey, []).get(c.parentKey)!).push(c);
    const walk = (key: string | undefined, level: number) => { for (const c of children.get(key) ?? []) { out.push({ cls: c, level }); walk(c.key, level + 1); } };
    walk(undefined, 0);
    return out;
  }, [config.classes]);
  const states = new Map<string, string>(config.states.map(s => [s.key, label(s.label)])), groups = new Map(config.groups.map(g => [g.key, label(g.label)])), entries = entriesOf(config, classKey), units = new Map(config.units.map(u => [u.code, label(u.label)]));
  return (
    <Split id="klassen" left={{ label: t('admin.title'), size: 290, max: 460, content: <><div className="top"><h2>{t('admin.title')}</h2><p className="dim">{t('admin.release', { n: config.release })}</p></div>
        <ul className="classes">{list.map(({ cls: c, level }) => <li key={c.key}><Link to={['verwaltung', 'klassen', c.key]} aria-current={c.key === classKey ? 'true' : undefined} style={{ paddingLeft: 16 + level * 18 }}><Icon name="folder" /><span className="grow cut">{label(c.label)}</span><span className="dim num">{c.attributes.length}</span></Link></li>)}</ul></> }}>
        <div className="top"><div className="grow"><h1>{label(cls.label)}</h1><p className="dim">{t('admin.attributes', { n: entries.length })}. {t('admin.readonly')}</p></div></div>
        <div className="scroll" role="region" tabIndex={0} aria-label={label(cls.label)}><table><thead><tr>{(['admin.attribute', 'admin.group', 'admin.type', 'admin.unit', 'admin.required'] as const).map(k => <th key={k} scope="col">{t(k)}</th>)}</tr></thead>
          <tbody>{entries.map(({ def, rule }) => <tr key={def.key}><td><strong>{label(def.label)}</strong>{rule.inheritedFrom && <small className="dim"> {t('admin.inherited', { name: label(look.classes.get(rule.inheritedFrom)?.label) })}</small>}</td><td>{groups.get(def.groupKey ?? '') ?? ''}</td><td>{t(`type.${def.dataType}`)}</td><td>{def.unit && <abbr title={units.get(def.unit)}>{def.unit}</abbr>}</td><td>{rule.requiredFrom && states.get(rule.requiredFrom)}</td></tr>)}</tbody></table></div>
    </Split>
  );
}
