import { useCallback, useEffect, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Output } from '@plm/contracts';
import { Icon, Loading, Popover } from '@plm/ui';
import { showSince } from './format.ts';
import { Link, useCall, useSession } from './session.tsx';

type Item = Output<'notificationList'>[number];
/** Inhalt einer Benachrichtigung. Wer sie anlegt, schreibt den Text in beiden Sprachen und nennt das Ziel. */
export interface NoticePayload { text: { de: string; en?: string }; partId?: number; changeId?: number }
const read = (payload: unknown): NoticePayload | null => { const p = payload as Partial<NoticePayload> | null; return typeof p?.text?.de === 'string' ? p as NoticePayload : null; };

export function Bell() {
  const { client, t } = useSession(), queries = useQueryClient(), list = useCall('notification', 'notificationList', { limit: 50, body: {} }), unread = list.data?.filter(n => !n.readAt).length ?? 0, newest = list.data?.[0]?.id;
  // Öffnen gilt als gelesen. Was neu war, bleibt hervorgehoben, bis man schließt.
  const seen = useCallback(async () => { if (newest === undefined) return; await client.call('notificationRead', { body: { upTo: newest } }); await queries.invalidateQueries({ queryKey: ['notification'] }); }, [client, newest, queries]);
  return <Popover end wide label={t('bell.title')} button={f => <button type="button" className={`iconbutton bell ${unread ? 'new' : ''}`} aria-label={unread ? t(unread === 1 ? 'bell.unreadOne' : 'bell.unread', { n: unread }) : t('bell.title')} {...f.trigger}><Icon name="bell" /></button>}>
    {close => <Notices items={list.data} failed={list.isError} seen={unread ? seen : undefined} close={close} />}</Popover>;
}
function Notices({ items, failed, seen, close }: { items: Item[] | undefined; failed: boolean; seen: (() => Promise<void>) | undefined; close: () => void }) {
  const { label, locale, t } = useSession(), [fresh, setFresh] = useState<ReadonlySet<number>>(new Set()), started = useRef(false);
  useEffect(() => { if (started.current || !seen) return; started.current = true; setFresh(new Set(items?.filter(n => !n.readAt).map(n => n.id))); void seen().catch(() => {}); }, [items, seen]);
  return <div className="notices"><h2>{t('bell.title')}</h2>
    {!items ? failed ? <p className="dim">{t('bell.failed')}</p> : <Loading>{t('loading')}</Loading> : !items.length ? <p className="dim">{t('bell.none')}</p> : <ul>{items.map(n => {
      const p = read(n.payload), text = p ? label(p.text) : n.kind, to = p?.partId ? ['bauteile', String(p.partId)] : p?.changeId ? ['aenderungen', String(p.changeId)] : undefined, isNew = fresh.has(n.id) || !n.readAt;
      const body = <><span className={isNew ? 'strong' : ''}>{text}{isNew && <span className="hide"> ({t('bell.new')})</span>}</span><small className="dim">{showSince(n.createdAt, locale)}</small></>;
      return <li key={n.id} className={isNew ? 'new' : ''}>{to ? <Link to={to} onClick={close}>{body}</Link> : <div>{body}</div>}</li>;
    })}</ul>}</div>;
}
