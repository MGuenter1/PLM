import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Icon, Notice, State } from '@plm/ui';
import { showCount, showDay } from '../../format.ts';
import { Link, useCall, useSession, useTitle } from '../../session.tsx';
import { changePlace, ChangeState, isOpen, MissingLink } from '../changes/common.tsx';
import { Waiting } from '../problem.tsx';
import { Actions } from './actions.tsx';
import type { Detail } from './edit.ts';
import { useSaver } from './saver.tsx';
import { Comments, Documents, History, WhereUsed } from './side.tsx';
import { PartLink, Values } from './values.tsx';
import { remember } from './recent.ts';

const LINES = 12;
/** Die ersten Positionen der Baugruppe. Bearbeitet wird in der Struktur. */
function Ebom({ detail }: { detail: Detail }) {
  const { locale, t } = useSession(), { part, revision } = detail, found = useCall('part', 'ebomLines', { id: revision.id, rule: 'latest', body: {} }), lines = found.data?.lines;
  return <section className="group"><h2>{t('sheet.ebom')}{lines && <span className="count">{showCount(lines.length, locale)}</span>}</h2>
    {!lines ? <Waiting error={found.error} retry={found.refetch} /> : !lines.length ? <p className="dim">{t('sheet.ebomNone')}</p> : <ul className="links">{lines.slice(0, LINES).map(l => <li key={l.id}>{l.part.hidden ? <span className="dim">{l.findNo} {t('parts.hidden')}</span> : <Link to={['bauteile', String(l.part.id)]}><span className="num dim pos">{l.findNo}</span><span className="num dim">{l.part.number}</span><span className="cut grow strong">{l.part.name}</span><span className="num">{l.quantity === null ? t('side.asRequired') : `${l.quantity.toLocaleString(locale)} ${l.unit}`}</span></Link>}</li>)}</ul>}
    {lines && lines.length > LINES && <Link to={['struktur', String(part.id)]}>{t('sheet.ebomAll', { n: lines.length })}</Link>}</section>;
}

export function PartSheet({ id, revision, field }: { id: number; revision: number | undefined; /** Angabe, zu der ein Link führt */ field?: string | undefined }) {
  const { client, config, label, locale, look, router, t } = useSession(), detail = useCall('part', 'partGet', { id, ...(revision && { revision }), body: {} });
  const r = detail.data?.revision, index = detail.data?.part.revisions.findIndex(x => x.id === r?.id) ?? -1, previous = index > 0 ? detail.data!.part.revisions[index - 1] : undefined;
  const before = useCall('part', 'partGet', { id, ...(previous && { revision: previous.id }), body: {} }, { enabled: previous !== undefined });
  const people = useCall('config', 'people', { body: {} }), by = (person: number | undefined) => { const name = people.data?.find(p => p.id === person)?.name; return name && <span className="dim"> · {name}</span>; };
  const queries = useQueryClient(), changeId = r?.changeId, change = useCall('part', 'changeGet', { id: changeId ?? 0, body: {} }, { enabled: changeId !== undefined }).data, bundled = !!change && isOpen(change) && r?.id === detail.data?.part.latestRevisionId, shownField = useRef<string>(undefined);
  const show = (key: string) => { const box = document.getElementById(`feld-${key}`); box?.scrollIntoView({ block: 'center' }); box?.querySelector<HTMLElement>('input, textarea, button')?.focus(); };
  const saver = useSaver(detail.data, revision), partId = detail.data?.part.id, latestId = detail.data?.part.latestRevisionId;
  useTitle(r && `${detail.data!.part.number} ${r.names[locale] ?? r.name}`);
  useEffect(() => { if (partId !== undefined && latestId !== undefined) remember({ id: partId, revisionId: latestId }); }, [partId, latestId]);
  // Ein Link aus einer Änderung führt genau zur fehlenden Angabe. Nur einmal, sonst springt das Blatt nach jedem Speichern zurück.
  useEffect(() => { if (!r || !field || shownField.current === `${r.id} ${field}`) return; shownField.current = `${r.id} ${field}`; show(field); }, [r, field]);
  const watch = async () => { await client.call('subscribe', { id, body: { on: !detail.data?.part.subscribed } }); await queries.invalidateQueries({ queryKey: ['part', 'partGet'] }); };
  if (!detail.data || !r) return <Waiting error={detail.error} retry={detail.refetch} />;
  const { part } = detail.data, states = new Map(config.states.map(s => [s.key, label(s.label)])), cls = look.classes.get(part.classKey), missing = r.missing.length, picture = r.thumbnail && client.fileUrl(r.thumbnail);
  return (
    <article className="sheet">
      <div className="top">
        <div className="grow"><p className="dim row"><span className="num">{part.number}</span><span>{label(cls?.label)}</span><span>{label(config.areas.find(a => a.id === part.areaId)?.name)}</span>{part.usage !== 'active' && <strong>{t(`usage.${part.usage}`)}</strong>}<State state={r.state}>{states.get(r.state)}</State></p><h1>{r.names[locale] ?? r.name}</h1></div>
        <Actions detail={detail.data} saver={saver} bundled={bundled} extra={<>
          <Button icon="eye" aria-pressed={!!part.subscribed} title={t('side.watchHint')} onClick={() => { void watch(); }}>{t(part.subscribed ? 'side.watched' : 'side.watch')}</Button>
          {previous && <Button icon="compare" onClick={() => router.go({ path: ['bauteile', 'vergleich'], query: { links: String(previous.id), rechts: String(r.id), von: String(id), nach: String(id) } })}>{t('compare.open')}</Button>}
          {cls?.kind === 'assembly' && <Button onClick={() => router.go({ path: ['struktur', String(part.id)], query: {} })}>{t('sheet.structure')}</Button>}</>} />
        {part.mergedInto !== undefined && <div className="flow"><Notice kind="calm">{t('sheet.merged')} <PartLink id={part.mergedInto} /></Notice></div>}
        {bundled && <div className="flow"><Notice kind="calm" action={<Link className="button small" to={changePlace(change.id).path}>{t('changes.open')}</Link>}>{t('changes.belongs')} <b>{change.number} {change.title}</b>. {t('changes.belongsHint')}</Notice></div>}
        {missing > 0 && <div className="flow"><Notice>{missing === 1 ? t('sheet.missingOne') : t('sheet.missing', { n: missing })}{': '}<span className="openpoints">{r.missing.map((m, i) => m.attributeKey ? <button key={i} type="button" className="aslink" onClick={() => show(m.attributeKey!)}>{label(look.defs.get(m.attributeKey)?.label)}</button> : <MissingLink key={i} item={m.check === 'alignment_clean' ? { ...m, partId: part.id } : m} />)}</span></Notice></div>}
      </div>
      <nav className="history" aria-label={t('sheet.revisions')}>{part.revisions.map(x => <Link key={x.id} className={x.state} to={['bauteile', String(id)]} query={x.id === part.latestRevisionId ? {} : { rev: String(x.id) }} aria-current={x.id === r.id ? 'true' : undefined}><b>{t('sheet.revision', { code: x.code })}</b> <span>{states.get(x.state)}</span><small className="dim cut">{showDay(x.releasedAt ?? x.createdAt, locale)}{x.reason && ` · ${x.reason}`}</small></Link>)}</nav>
      <div className="body">
        <div className="values"><Values key={r.id} detail={detail.data} before={before.data && previous ? before.data : undefined} saver={saver} field={field} />{cls?.kind === 'assembly' && <Ebom detail={detail.data} />}</div>
        <aside>
          <div className="picture">{picture ? <img src={picture} alt="" /> : <Icon name="cube" />}</div>
          <section><h2>{t('sheet.designs')}</h2>{r.designs.length ? <ul>{r.designs.map(d => <li key={d.designRevisionId} className="row"><Icon name="cube" /><span className="strong">{t('sheet.label', { label: d.label })}</span></li>)}</ul> : <p className="dim">{t('sheet.designNone')}</p>}</section>
          <WhereUsed id={id} />
          <Documents detail={detail.data} saver={saver} />
          <Comments detail={detail.data} />
          <section><h2>{t('sheet.details')}</h2><dl className="facts"><dt>{t('sheet.created')}</dt><dd>{showDay(r.createdAt, locale)}{by(r.createdBy)}</dd><dt>{t('sheet.changed')}</dt><dd>{showDay(r.updatedAt, locale)}</dd>{r.releasedAt && <><dt>{t('sheet.released')}</dt><dd>{showDay(r.releasedAt, locale)}{by(r.releasedBy)}</dd></>}{change && <><dt>{t('sheet.change')}</dt><dd><Link to={changePlace(change.id).path}>{change.number}</Link> <ChangeState state={change.state} /></dd></>}<dt>{t('sheet.unit')}</dt><dd>{part.baseUnit}</dd>{part.predecessorId !== undefined && <><dt>{t('sheet.copiedFrom')}</dt><dd><PartLink id={part.predecessorId} /></dd></>}</dl></section>
          <History id={id} />
        </aside>
      </div>
      {saver.dialog}
    </article>
  );
}
