import type { AttrValue, Output } from '@plm/contracts';
import { entriesOf, isVisible } from '@plm/core/attributes';
import { Button, Icon, Notice } from '@plm/ui';
import { showDay, showSize, showValue } from '../../format.ts';
import { Link, useCall, useSession, useTitle } from '../../session.tsx';
import { Waiting } from '../problem.tsx';

type Detail = Output<'partGet'>;

/** Alle Werte einer Klasse nach Gruppen. Daneben steht der Wert der vorigen Revision, wenn er anders war. */
function Values({ detail, before }: { detail: Detail; before: Detail | undefined }) {
  const { config, label, locale, t } = useSession(), { part, revision } = detail, attrs = { ...part.attrs, ...revision.attrs }, old = before && { ...before.part.attrs, ...before.revision.attrs };
  const missing = new Set(revision.missing.map(m => m.attributeKey)), groups = [...config.groups].sort((a, b) => a.sort - b.sort), entries = entriesOf(config, part.classKey).filter(e => isVisible(e.def, attrs) && (attrs[e.def.key] !== undefined || missing.has(e.def.key)));
  const same = (a: AttrValue | undefined, b: AttrValue | undefined) => JSON.stringify(a) === JSON.stringify(b);
  return <>{groups.map(g => {
    const own = entries.filter(e => e.def.groupKey === g.key);
    return own.length > 0 && <section key={g.key} className="group"><h2>{label(g.label)}</h2><dl>{own.map(({ def }) => {
      const value = attrs[def.key], was = old?.[def.key];
      return <div key={def.key} className={def.dataType === 'longtext' ? 'wide' : ''}><dt title={label(def.help) || undefined}>{label(def.label)}</dt>
        <dd>{value === undefined ? <span className="gap">{t('sheet.missingValue')}</span> : def.dataType === 'link' && /^https?:/.test(String(value)) ? <a href={String(value)} rel="noreferrer" target="_blank">{String(value)}</a> : <span>{showValue(config, def, value, locale)}</span>}
          {old && was !== undefined && !same(value, was) && <span className="was">{t('sheet.wasValue', { code: before!.revision.code, value: showValue(config, def, was, locale) })}</span>}</dd></div>;
    })}</dl></section>;
  })}</>;
}

export function PartSheet({ id, revision }: { id: number; revision: number | undefined }) {
  const { client, config, label, locale, look, router, t } = useSession(), detail = useCall('part', 'partGet', { id, ...(revision && { revision }), body: {} });
  const r = detail.data?.revision, index = detail.data?.part.revisions.findIndex(x => x.id === r?.id) ?? -1, previous = index > 0 ? detail.data!.part.revisions[index - 1] : undefined;
  const before = useCall('part', 'partGet', { id, ...(previous && { revision: previous.id }), body: {} }, { enabled: previous !== undefined });
  const people = useCall('config', 'people', { body: {} }), by = (person: number | undefined) => { const name = people.data?.find(p => p.id === person)?.name; return name && <span className="dim"> · {name}</span>; };
  useTitle(r && `${detail.data!.part.number} ${r.names[locale] ?? r.name}`);
  if (!detail.data || !r) return <Waiting error={detail.error} retry={detail.refetch} />;
  const { part } = detail.data, states = new Map(config.states.map(s => [s.key, label(s.label)])), cls = look.classes.get(part.classKey), missing = r.missing.length, picture = r.thumbnail && client.fileUrl(r.thumbnail);
  return (
    <article className="sheet">
      <div className="top">
        <div className="grow"><p className="dim row"><span className="num">{part.number}</span><span>{label(cls?.label)}</span><span>{label(config.areas.find(a => a.id === part.areaId)?.name)}</span>{part.usage !== 'active' && <strong>{t(`usage.${part.usage}`)}</strong>}</p><h1>{r.names[locale] ?? r.name}</h1></div>
        {missing > 0 && <Notice>{missing === 1 ? t('sheet.missingOne') : t('sheet.missing', { n: missing })}{r.missing.filter(m => !m.attributeKey).slice(0, 5).map((m, i) => <div key={i}>{label(m.message)}</div>)}</Notice>}
        {cls?.kind === 'assembly' && <Button kind="main" onClick={() => router.go({ path: ['struktur', String(part.id)], query: {} })}>{t('sheet.structure')}</Button>}
      </div>
      <nav className="history" aria-label={t('sheet.revisions')}>{part.revisions.map(x => <Link key={x.id} className={x.state} to={['bauteile', String(id)]} query={x.id === part.latestRevisionId ? {} : { rev: String(x.id) }} aria-current={x.id === r.id ? 'true' : undefined}><b>{t('sheet.revision', { code: x.code })}</b> <span>{states.get(x.state)}</span><small className="dim cut">{showDay(x.releasedAt ?? x.createdAt, locale)}{x.reason && ` · ${x.reason}`}</small></Link>)}</nav>
      <div className="body">
        <div className="values"><Values detail={detail.data} before={before.data && previous ? before.data : undefined} /></div>
        <aside>
          <div className="picture">{picture ? <img src={picture} alt="" /> : <Icon name="cube" />}</div>
          <section><h2>{t('sheet.designs')}</h2>{r.designs.length ? <ul>{r.designs.map(d => <li key={d.designRevisionId} className="row"><Icon name="cube" /><span className="strong">{t('sheet.label', { label: d.label })}</span></li>)}</ul> : <p className="dim">{t('sheet.designNone')}</p>}</section>
          <section><h2>{t('sheet.documents')}</h2>{r.attachments.length ? <ul>{r.attachments.map(a => <li key={a.id} className="row"><Icon name="file" /><a className="grow cut" href={client.fileUrl(a.sha256)}>{a.title}</a><span className="dim">{showSize(a.size, locale)}</span></li>)}</ul> : <p className="dim">{t('sheet.documentsNone')}</p>}</section>
          <section><h2>{t('sheet.details')}</h2><dl className="facts"><dt>{t('sheet.created')}</dt><dd>{showDay(r.createdAt, locale)}{by(r.createdBy)}</dd><dt>{t('sheet.changed')}</dt><dd>{showDay(r.updatedAt, locale)}</dd>{r.releasedAt && <><dt>{t('sheet.released')}</dt><dd>{showDay(r.releasedAt, locale)}{by(r.releasedBy)}</dd></>}<dt>{t('sheet.unit')}</dt><dd>{part.baseUnit}</dd></dl></section>
        </aside>
      </div>
    </article>
  );
}
