import { useState, type DragEvent } from 'react';
import type { Output, PartRow, PartsQuery } from '@plm/contracts';
import { Badge, Icon, Meter, Notice, State } from '@plm/ui';
import { showCount, showSize } from '../../format.ts';
import { editAreas, Link, problemOf, useCall, useSession, useTitle } from '../../session.tsx';
import type { TextKey } from '../../texts/de.ts';
import { filterText } from '../parts/filters.tsx';
import { useRecent } from '../parts/recent.ts';
import { ImportCard, READABLE } from './import.tsx';
import { Waiting } from '../problem.tsx';

const Rows = ({ rows }: { rows: PartRow[] }) => {
  const { label, look, t } = useSession();
  return <ul className="links">{rows.map(r => <li key={r.id}><Link to={['bauteile', String(r.id)]}><span className="num dim">{r.number}</span><span className="grow cut strong">{r.name}</span><span className="dim cut">{label(look.classes.get(r.classKey)?.label)}</span>{r.missing > 0 && <Badge tone="warn">{t('parts.missing', { n: r.missing })}</Badge>}</Link></li>)}</ul>;
};
function PartsBox({ title, none, filters }: { title: TextKey; none: TextKey; filters: PartsQuery['filters'] }) {
  const { locale, t } = useSession(), found = useCall('part', 'partsQuery', { body: { filters, sort: [{ key: '$updated_at', dir: 'desc' }], columns: [], facets: [], offset: 0, limit: 7 } });
  return <section className="box"><h2>{t(title)}{found.data && <span className="count">{showCount(found.data.total, locale)}</span>}</h2>
    {!found.data ? <Waiting error={found.error} retry={found.refetch} /> : found.data.total === 0 ? <p className="dim">{t(none)}</p> : <>
      <Rows rows={found.data.rows} />
      {found.data.total > 7 && <Link to={['bauteile']} query={{ filter: filterText(filters) }}>{t('start.all', { n: showCount(found.data.total, locale) })}</Link>}</>}
  </section>;
}
/** Zuletzt geöffnete Teile aus diesem Browser. Was es nicht mehr gibt oder nicht mehr einsehbar ist, fehlt. */
function RecentBox() {
  const { t } = useSession(), recent = useRecent().slice(0, 7), found = useCall('part', 'partsRows', { body: { revisionIds: recent.map(r => r.revisionId), columns: [] } }, { enabled: recent.length > 0 }), order = new Map(recent.map((r, i) => [r.id, i]));
  const rows = (found.data ?? []).filter(r => !r.hidden && order.has(r.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!);
  return <section className="box"><h2>{t('start.recent')}</h2>{recent.length > 0 && !found.data ? <Waiting error={found.error} retry={found.refetch} /> : rows.length ? <Rows rows={rows} /> : <p className="dim">{t('start.recentNone')}</p>}</section>;
}

type Sending = { id: string; name: string; share: number; file?: Output<'uploadFinish'>; error?: string };
function UploadBox() {
  const { client, config, label, locale, t } = useSession(), [items, setItems] = useState<Sending[]>([]), [over, setOver] = useState(false);
  const may = config.me.grants.some(g => g.permissions.some(p => p.endsWith('.edit') || p === 'config.manage'));
  const area = config.areas.find(a => config.me.grants.some(g => (g.areaId === null || g.areaId === a.id) && g.permissions.includes('design.edit')));
  const send = async (files: Iterable<File>) => {
    for (const file of files) {
      const id = crypto.randomUUID(), update = (more: Partial<Sending>) => setItems(old => old.map(x => x.id === id ? { ...x, ...more } : x));
      setItems(old => [{ id, name: file.name, share: 0 }, ...old].slice(0, 6));
      try { update({ file: await client.upload(file, file.name, share => update({ share })), share: 1 }); }
      catch (error) { const p = problemOf(error); update({ error: p ? label(p.message) : t('error.title') }); }
    }
  };
  const drop = (e: DragEvent) => { e.preventDefault(); setOver(false); void send(e.dataTransfer.files); };
  return <section className="box"><h2>{t('upload.title')}</h2>
    {!may ? <Notice kind="calm">{t('upload.forbidden')}</Notice> : <label className={`drop ${over ? 'over' : ''}`} onDragOver={e => { e.preventDefault(); setOver(true); }} onDragLeave={() => setOver(false)} onDrop={drop}><Icon name="upload" /><span>{t('upload.drop')} <b>{t('upload.pick')}</b></span><small className="dim">{t('upload.hint')}</small><input id="upload" type="file" multiple className="hide" onChange={e => { void send([...e.target.files ?? []]); e.target.value = ''; }} /></label>}
    <ul className="sent" aria-live="polite">{items.map(x => <li key={x.id}>{x.error ? <Notice kind="bad">{x.name}: {x.error}</Notice> : <><div className="row"><Icon name={x.file ? 'check' : 'file'} /><span className="grow cut strong">{x.name}</span><span className="dim">{x.file ? t('upload.done', { size: showSize(x.file.size, locale) }) : `${Math.round(x.share * 100)} %`}</span></div>{!x.file && <Meter share={x.share} label={t('upload.running', { name: x.name })} />}{x.file && area && READABLE.test(x.name) && <ImportCard fileId={x.file.id} areaId={area.id} />}</>}</li>)}</ul>
  </section>;
}

export function StartPage() {
  const { config, label, locale, preview, t } = useSession(), all = useCall('part', 'partsQuery', { body: { filters: [], sort: [], columns: [], facets: ['$state'], offset: 0, limit: 0 } }), facet = all.data?.facets['$state'], counts = new Map(facet?.kind === 'values' ? facet.items.map(i => [i.value, i.count]) : []);
  useTitle(t('start.title'));
  return (
    <div className="start">
      <div className="top"><h1>{t('start.title')}</h1>{preview && <p className="dim">{t(preview.kept ? 'preview.kept' : 'preview.lost')}</p>}<span className="grow" />{editAreas({ config }).length > 0 && <Link className="button main" to={['bauteile', 'neu']}><Icon name="plus" />{t('new.title')}</Link>}</div>
      <ul className="tiles"><li><Link to={['bauteile']}><strong className="num">{all.data ? showCount(all.data.total, locale) : '…'}</strong><span>{t('start.parts')}</span></Link></li>
        {config.states.filter(s => counts.has(s.key)).sort((a, b) => a.sort - b.sort).map(s => <li key={s.key}><Link to={['bauteile']} query={{ filter: filterText([{ key: '$state', op: 'in', values: [s.key] }]) }}><strong className="num">{showCount(counts.get(s.key)!, locale)}</strong><State state={s.key}>{label(s.label)}</State></Link></li>)}</ul>
      <div className="boxes"><PartsBox title="start.mine" none="start.mineNone" filters={[{ key: '$created_by', op: 'in', values: [config.me.id] }, { key: '$state', op: 'in', values: ['in_work'] }]} /><RecentBox /><PartsBox title="start.missing" none="start.missingNone" filters={[{ key: '$missing', op: 'range', min: 1 }]} /><PartsBox title="start.review" none="start.reviewNone" filters={[{ key: '$state', op: 'in', values: ['in_review'] }]} /><UploadBox /></div>
    </div>
  );
}
