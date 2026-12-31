import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Button, Icon } from '@plm/ui';
import { Link, usePlace, useSession, type Person } from './session.tsx';
import type { TextKey } from './texts/de.ts';

const AREAS: [string | undefined, TextKey][] = [[undefined, 'nav.start'], ['bauteile', 'nav.parts'], ['struktur', 'nav.structure'], ['aenderungen', 'nav.changes'], ['verwaltung', 'nav.admin']];
const initials = (name: string) => name.split(' ').map(w => w[0]).slice(0, 2).join('');

function Search() {
  const { router, t } = useSession(), { path, query } = usePlace(router), input = useRef<HTMLInputElement>(null), shown = path[0] === 'bauteile' && !path[1] ? query['text'] ?? '' : '';
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  useEffect(() => { const run = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); input.current?.select(); } }; addEventListener('keydown', run); return () => removeEventListener('keydown', run); }, []);
  const search = (next: string) => { setText(next); const list = path[0] === 'bauteile' && !path[1]; router.go({ path: ['bauteile'], query: { ...(list && query), text: next } }, list); };
  return <label className="find"><Icon name="find" /><span className="hide">{t('search.label')}</span><input id="search" ref={input} type="search" autoComplete="off" placeholder={t('search.placeholder')} value={text} onChange={e => search(e.target.value)} /></label>;
}

function UserMenu() {
  const { auth, client, config, label, locale, preview, t } = useSession(), queries = useQueryClient(), menu = useRef<HTMLDivElement>(null), [people, setPeople] = useState<Person[]>([]), [sure, setSure] = useState(false);
  useEffect(() => { void auth.users().then(setPeople, () => {}); }, [auth]);
  const roles = new Map(config.roles.map(r => [r.key, label(r.label)]));
  const change = async (run: Promise<unknown>) => { await run; menu.current?.hidePopover(); await queries.resetQueries(); };
  return <>
    <button type="button" className="face" data-initials={initials(config.me.displayName)} popoverTarget="user-menu" aria-label={`${t('user.menu')}: ${config.me.displayName}`}></button>
    <div id="user-menu" className="usermenu" popover="auto" ref={menu} onToggle={() => setSure(false)}>
      <strong>{config.me.displayName}</strong>
      <h3>{t('user.switch')}</h3>
      {people.map(p => <button key={p.id} type="button" className="entry" aria-pressed={p.id === config.me.id} onClick={() => void change(auth.signIn(p.id))}><span className="grow">{p.name}</span><span className="dim cut">{p.roles.map(r => roles.get(r) ?? r).join(', ')}</span></button>)}
      <h3>{t('user.language')}</h3>
      <div className="row">{(['de', 'en'] as const).map(l => <Button key={l} small aria-pressed={locale === l} onClick={() => void change(client.call('mePatch', { body: { locale: l } }))}>{l === 'de' ? 'Deutsch' : 'English'}</Button>)}</div>
      {preview && <div className="previewbox"><p>{t(preview.kept ? 'preview.kept' : 'preview.lost')}</p>{sure ? <><p>{t('preview.resetHint')}</p><Button small kind="main" onClick={() => void preview.reset()}>{t('preview.resetYes')}</Button></> : <Button small onClick={() => setSure(true)}>{t('preview.reset')}</Button>}</div>}
      {auth.signOut && <Button small onClick={() => void change(auth.signOut!())}>{t('user.signout')}</Button>}
    </div>
  </>;
}

export function Frame({ children }: { children: ReactNode }) {
  const { router, t } = useSession(), { path: [area] } = usePlace(router);
  return <>
    <a className="skip" href="#inhalt" onClick={e => { e.preventDefault(); document.getElementById('inhalt')?.focus(); }}>{t('nav.skip')}</a>
    <header>
      <span className="logo">PLM</span>
      <nav>{AREAS.map(([key, text]) => <Link key={text} to={key ? key === 'verwaltung' ? [key, 'klassen'] : [key] : []} aria-current={area === key ? 'page' : undefined}>{t(text)}</Link>)}</nav>
      <Search /><UserMenu />
    </header>
    <main id="inhalt" tabIndex={-1}>{children}</main>
  </>;
}
