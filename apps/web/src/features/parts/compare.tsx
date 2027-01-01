// Zwei Revisionen nebeneinander, vom selben oder von zwei verschiedenen Teilen
import { useState } from 'react';
import type { CompareRow } from '@plm/contracts';
import { entriesOf } from '@plm/core/attributes';
import { Button, Empty, Icon, Segments, State, Switch } from '@plm/ui';
import { showDay, showValue } from '../../format.ts';
import { Link, useCall, useSession, useTitle } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { attrsOf, same, type Detail } from './edit.ts';

/** Adresse eines Vergleichs: `links` und `rechts` sind Revisionen, `von` und `nach` ihre Bauteile */
export const comparePlace = (left: { part: number; revision: number }, right: { part: number; revision: number }) => ({ path: ['bauteile', 'vergleich'], query: { links: String(left.revision), rechts: String(right.revision), von: String(left.part), nach: String(right.part) } });
const sideOf = (d: Detail) => ({ part: d.part.id, revision: d.revision.id });

function Head({ detail, pick }: { detail: Detail; pick: (revision: number) => void }) {
  const { client, config, label, locale, t } = useSession(), { part, revision: r } = detail;
  return <div className="side"><div className="picture">{r.thumbnail ? <img src={client.fileUrl(r.thumbnail)} alt="" /> : <Icon name="cube" />}</div>
    <p><Link to={['bauteile', String(part.id)]} query={{ rev: String(r.id) }}><span className="num">{part.number}</span> {r.names[locale] ?? r.name}</Link></p>
    {part.revisions.length > 1 ? <Segments label={`${t('sheet.revisions')} ${part.number}`} value={String(r.id)} options={part.revisions.slice(-6).map(x => ({ value: String(x.id), label: x.code }))} onChange={v => pick(Number(v))} /> : <b>{t('sheet.revision', { code: r.code })}</b>}
    <p className="row"><State state={r.state}>{label(config.states.find(s => s.key === r.state)?.label)}</State><span className="dim">{showDay(r.releasedAt ?? r.createdAt, locale)}</span></p></div>;
}

export function ComparePage({ left, right, leftPart, rightPart }: { left: number; right: number; leftPart: number; rightPart: number }) {
  const { config, label, locale, router, t } = useSession(), [all, setAll] = useState(false);
  const a = useCall('part', 'partGet', { id: leftPart, revision: left, body: {} }), b = useCall('part', 'partGet', { id: rightPart, revision: right, body: {} }), found = useCall('part', 'revisionCompare', { id: left, other: right, body: {} });
  useTitle(a.data && b.data && `${a.data.part.number} ${a.data.revision.code} ↔ ${b.data.part.number} ${b.data.revision.code}`);
  const failed = a.error ?? b.error ?? found.error;
  if (!a.data || !b.data || !found.data) return <Waiting error={failed} retry={() => { void a.refetch(); void b.refetch(); void found.refetch(); }} />;
  const l = a.data, r = b.data, go = (x: { part: number; revision: number }, y: { part: number; revision: number }) => router.go(comparePlace(x, y)), changed = new Set(found.data.attributes.map(x => x.key));
  const leftAttrs = attrsOf(l), rightAttrs = attrsOf(r), defs = [...new Map([...entriesOf(config, l.part.classKey), ...entriesOf(config, r.part.classKey)].map(e => [e.def.key, e.def])).values()].filter(d => changed.has(d.key) || (all && (Object.hasOwn(leftAttrs, d.key) || Object.hasOwn(rightAttrs, d.key))));
  const general = [['name', t('field.name'), l.revision.names[locale] ?? l.revision.name, r.revision.names[locale] ?? r.revision.name], ['class', t('field.class'), l.part.classKey, r.part.classKey]].filter(([key, , x, y]) => x !== y || (all && key === 'name')) as string[][];
  const classes = new Map(config.classes.map(c => [c.key, label(c.label)])), { geometry, ebom } = found.data, lines = all ? ebom : ebom.filter(x => x.change !== 'same'), shape = geometry.leftDesignRevisionId !== undefined || geometry.rightDesignRevisionId !== undefined;
  const count = defs.filter(d => changed.has(d.key)).length + general.filter(g => g[2] !== g[3]).length, nothing = count === 0 && !ebom.some(x => x.change !== 'same') && !geometry.changed;
  const cell = (v: string | undefined) => <td>{v ?? <span className="dim">–</span>}</td>;
  return <article className="compare"><div className="top"><h1 className="grow">{t('compare.title')}</h1><Switch checked={all} onChange={setAll}>{t('compare.all')}</Switch><Button icon="compare" onClick={() => go(sideOf(r), sideOf(l))}>{t('compare.swap')}</Button></div>
    <div className="sides"><Head detail={l} pick={revision => go({ part: l.part.id, revision }, sideOf(r))} /><Head detail={r} pick={revision => go(sideOf(l), { part: r.part.id, revision })} /></div>
    {nothing && <Empty icon="check" title={t('compare.same')} />}
    {shape && <p className="geometry row"><Icon name="cube" />{t(geometry.changed ? 'compare.shapeChanged' : 'compare.shapeSame')}</p>}
    {(defs.length > 0 || general.length > 0) && <section><h2>{t('compare.values')}</h2><table><thead><tr><th scope="col">{t('admin.attribute')}</th><th scope="col">{l.part.number} {l.revision.code}</th><th scope="col">{r.part.number} {r.revision.code}</th></tr></thead>
      <tbody>{general.map(([key, title, x, y]) => <tr key={key} className={x === y ? '' : 'differs'}><th scope="row">{title}</th>{cell(key === 'class' ? classes.get(x!) : x)}{cell(key === 'class' ? classes.get(y!) : y)}</tr>)}
        {defs.map(d => { const x = leftAttrs[d.key], y = rightAttrs[d.key]; return <tr key={d.key} className={same(x, y) ? '' : 'differs'}><th scope="row">{label(d.label)}</th>{cell(x === undefined ? undefined : showValue(config, d, x, locale))}{cell(y === undefined ? undefined : showValue(config, d, y, locale))}</tr>; })}</tbody></table></section>}
    {lines.length > 0 && <section><h2>{t('compare.ebom')}</h2><table><thead><tr><th scope="col">{t('tree.position')}</th><th scope="col">{t('search.parts')}</th><th scope="col">{l.revision.code}</th><th scope="col">{r.revision.code}</th><th scope="col">{t('compare.change')}</th></tr></thead><tbody>{lines.map((x, i) => <LineRow key={i} row={x} />)}</tbody></table></section>}
  </article>;
}
function LineRow({ row }: { row: CompareRow }) {
  const { locale, t } = useSession(), item = (row.right ?? row.left)!, old = row.left, amount = (x: typeof item | undefined) => !x ? '–' : x.quantity === null ? t('side.asRequired') : `${x.quantity.toLocaleString(locale)} ${x.unit}`;
  const name = (x: typeof item) => x.part ? x.part.hidden ? t('parts.hidden') : <Link to={['bauteile', String(x.part.id)]}><span className="num">{x.part.number}</span> {x.part.name}</Link> : x.name;
  return <tr className={row.change === 'same' ? '' : 'differs'}><td className="num">{item.findNo}</td><td>{name(item)}{old?.part && item.part && old.part.id !== item.part.id && <small className="dim"> {t('compare.before')} {old.part.number}</small>}</td><td className="num">{amount(row.left)}</td><td className="num">{amount(row.right)}</td><td><span className={`state ${row.change}`}>{t(`change.${row.change}`)}</span></td></tr>;
}
