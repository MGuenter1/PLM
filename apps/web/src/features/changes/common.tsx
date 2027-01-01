// Was Liste, Änderung, Datenblatt und Übersicht gemeinsam brauchen. Bleibt klein, denn es gehört zum Start der Oberfläche.
import type { ChangeRow, Output } from '@plm/contracts';
import { Badge, State } from '@plm/ui';
import { showDay } from '../../format.ts';
import { Link, useCall, useSession, type Session } from '../../session.tsx';
import { Waiting } from '../problem.tsx';

export type Change = Output<'changeGet'>;
export type Item = Change['items'][number];
type Missing = Item['missing'][number];
const LOOK = { draft: 'in_work', in_review: 'in_review', approved: 'released', implemented: 'released', rejected: 'withdrawn', cancelled: 'withdrawn' } as const;
export function ChangeState({ state }: { state: ChangeRow['state'] }) { const { t } = useSession(); return <State state={LOOK[state]}>{t(`changes.state.${state}`)}</State>; }
export const isOpen = (c: { state: ChangeRow['state'] }) => c.state === 'draft' || c.state === 'in_review';
export const changePlace = (id: number) => ({ path: ['aenderungen', String(id)], query: {} });
/** Bereiche, in denen diese Person Änderungen bearbeiten darf */
export const changeAreas = ({ config }: Pick<Session, 'config'>) => config.areas.filter(a => a.active && config.me.grants.some(g => (g.areaId === null || g.areaId === a.id) && g.permissions.includes('change.edit')));

/** Führt genau zu der Angabe, die fehlt: das Datenblatt springt zum Feld und setzt den Cursor hinein. */
export function MissingLink({ item, text }: { item: Missing; text?: string }) {
  const { label } = useSession(), shown = text ?? label(item.message);
  return item.partId === undefined ? <span>{shown}</span> : item.check === 'alignment_clean' ? <Link to={['struktur', String(item.partId)]} query={{ reiter: 'abgleich' }}>{shown}</Link> : <Link to={['bauteile', String(item.partId)]} query={item.attributeKey ? { feld: item.attributeKey } : {}}>{shown}</Link>;
}
export function ChangeLinks({ rows }: { rows: readonly ChangeRow[] }) {
  const { locale, t } = useSession();
  return <ul className="links">{rows.map(c => <li key={c.id}><Link to={['aenderungen', String(c.id)]}><span className="num dim">{c.number}</span><span className="grow cut strong">{c.title}</span>{c.dueOn && <span className="dim">{t('changes.dueShort', { day: showDay(c.dueOn, locale) })}</span>}<ChangeState state={c.state} /></Link></li>)}</ul>;
}

const SHOWN = 7;
/** Alles, was auf die Entscheidung dieser Person wartet */
export function DecideBox() {
  const { t } = useSession(), found = useCall('part', 'workList', { body: {} }), list = found.data?.toDecide ?? [];
  return <section className="box"><h2>{t('changes.decide')}{found.data && <span className="count">{list.length}</span>}</h2>
    {!found.data ? <Waiting error={found.error} retry={found.refetch} /> : !list.length ? <p className="dim">{t('changes.decideNone')}</p>
      : <ul className="links">{list.slice(0, SHOWN).map(({ approval, change, part }) => <li key={approval.id}>{change
        ? <Link to={['aenderungen', String(change.id)]}><span className="num dim">{change.number}</span><span className="grow cut strong">{change.title}</span>{approval.assigneeId !== undefined && <Badge tone="info">{t('changes.forYou')}</Badge>}<span className="dim">{change.parts === 1 ? t('changes.partOne') : t('changes.parts', { n: change.parts })}</span></Link>
        : part && <Link to={['bauteile', String(part.id)]}><span className="num dim">{part.number}</span><span className="grow cut strong">{part.name}</span><span className="dim">{t('sheet.revision', { code: part.revision })}</span></Link>}</li>)}</ul>}
    {list.length > SHOWN && <Link to={['aenderungen']} query={{ zeigen: 'pruefung' }}>{t('start.all', { n: list.length })}</Link>}</section>;
}
