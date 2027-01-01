import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Config } from '@plm/contracts';
import { Button, Popover, Segments, type IconName } from '@plm/ui';
import { Bell } from './bell.tsx';
import { useCommands, type Command } from './commands.ts';
import { changeAreas } from './features/changes/common.tsx';
import { Search } from './search.tsx';
import { editAreas, Link, usePlace, useSession, type Person } from './session.tsx';
import type { TextKey } from './texts/de.ts';
import { applyTheme, type Theme } from './theme.ts';

const PasswordDialog = lazy(() => import('./features/account/password.tsx'));
const AREAS: [string | undefined, TextKey, IconName][] = [[undefined, 'nav.start', 'open'], ['bauteile', 'nav.parts', 'cube'], ['struktur', 'nav.structure', 'section'], ['aenderungen', 'nav.changes', 'compare'], ['verwaltung', 'nav.admin', 'filter']];
const target = (key: string | undefined) => key ? key === 'verwaltung' ? [key, 'klassen'] : [key] : [], initials = (name: string) => name.split(' ').map(w => w[0]).slice(0, 2).join('');

/** Sprache und Farben gelten für die Person, nicht nur für diesen Browser */
function usePreferences() {
  const { client, config } = useSession(), queries = useQueryClient();
  return useMemo(() => ({
    theme: (config.me.settings['theme'] ?? 'auto') as Theme,
    async setTheme(theme: Theme) { applyTheme(theme); queries.setQueryData<Config>(['config'], old => old && { ...old, me: { ...old.me, settings: { ...old.me.settings, theme } } }); await client.call('mePatch', { body: { settings: { theme } } }).catch(() => {}); },
    async setLocale(locale: 'de' | 'en') { await client.call('mePatch', { body: { locale } }); await queries.invalidateQueries({ queryKey: ['config'] }); },
  }), [client, config.me.settings, queries]);
}

function UserPanel({ close, password }: { close: () => void; password: () => void }) {
  const { auth, config, label, locale, preview, t } = useSession(), queries = useQueryClient(), [people, setPeople] = useState<Person[]>([]), [sure, setSure] = useState(false), [secret, setSecret] = useState(false), { theme, setTheme, setLocale } = usePreferences();
  useEffect(() => { void auth.users().then(setPeople, () => {}); void auth.accounts?.own().then(own => setSecret(own.password), () => {}); }, [auth]);
  const roles = new Map(config.roles.map(r => [r.key, label(r.label)])), change = async (run: Promise<unknown>) => { await run; close(); await queries.resetQueries(); };
  return <div className="usermenu"><h2>{config.me.displayName}</h2>
    {people.length > 0 && <><h3>{t('user.switch')}</h3><div className="people">{people.map(p => <button key={p.id} type="button" className="entry" aria-pressed={p.id === config.me.id} onClick={() => void change(auth.signIn(p.id))}><span className="grow">{p.name}</span><span className="dim cut">{p.roles.map(r => roles.get(r) ?? r).join(', ')}</span></button>)}</div></>}
    <h3>{t('user.language')}</h3><Segments label={t('user.language')} value={locale} onChange={l => void setLocale(l)} options={[{ value: 'de', label: 'Deutsch' }, { value: 'en', label: 'English' }]} />
    <h3>{t('user.theme')}</h3><Segments label={t('user.theme')} value={theme} onChange={v => void setTheme(v)} options={[{ value: 'auto', label: t('theme.auto') }, { value: 'light', label: t('theme.light'), icon: 'sun' }, { value: 'dark', label: t('theme.dark'), icon: 'moon' }]} />
    {preview && <div className="previewbox"><p>{t(preview.kept ? 'preview.kept' : 'preview.lost')}</p>{sure ? <><p>{t('preview.resetHint')}</p><Button small kind="danger" onClick={() => void preview.reset()}>{t('preview.resetYes')}</Button></> : <Button small onClick={() => setSure(true)}>{t('preview.reset')}</Button>}</div>}
    {auth.signOut && <div className="row"><Button small onClick={() => void change(auth.signOut!())}>{t('user.signout')}</Button>{people.length === 0 && <Button small kind="plain" onClick={() => void change(auth.signOut!(true))}>{t('user.signoutAll')}</Button>}{secret && <Button small kind="plain" onClick={password}>{t('user.password')}</Button>}</div>}
  </div>;
}

export function Frame({ children }: { children: ReactNode }) {
  const { config, router, t } = useSession(), { path } = usePlace(router), [area] = path, address = path.join('/'), before = useRef(address), [password, setPassword] = useState(false), { setTheme, setLocale } = usePreferences();
  // Auf einer neuen Seite beginnt der Fokus beim Inhalt, damit Tastatur und Vorlesen nicht oben in der Navigation bleiben.
  // Hat die Seite selbst schon ein Feld gewählt, etwa die fehlende Angabe aus einer Änderung, bleibt es dabei.
  useEffect(() => { if (before.current !== address) { before.current = address; const main = document.getElementById('inhalt'), at = document.activeElement; if (at !== main && main?.contains(at)) return; main?.focus({ preventScroll: true }); main?.scrollTo(0, 0); } }, [address]);
  useCommands(useMemo((): Command[] => [
    ...AREAS.map(([key, text, icon]) => ({ key: text, label: t(text), icon, words: t('command.go'), run: () => router.go({ path: target(key), query: {} }) })),
    ...(editAreas({ config }).length ? [{ key: 'neu', label: t('new.title'), icon: 'plus' as const, words: t('new.words'), run: () => router.go({ path: ['bauteile', 'neu'], query: {} }) }] : []),
    ...(editAreas({ config }).length ? [{ key: 'einlesen', label: t('io.importParts'), icon: 'upload' as const, words: 'Excel CSV Import', run: () => router.go({ path: ['bauteile', 'einlesen'], query: {} }) }] : []),
    { key: 'schnittstelle', label: t('io.interface'), icon: 'info', words: 'API REST OpenAPI', run: () => router.go({ path: ['schnittstelle'], query: {} }) },
    ...(changeAreas({ config }).length ? [{ key: 'aenderung', label: t('changes.new'), icon: 'compare' as const, run: () => router.go({ path: ['aenderungen'], query: { neu: '1' } }) }] : []),
    { key: 'light', label: `${t('user.theme')}: ${t('theme.light')}`, icon: 'sun', run: () => void setTheme('light') }, { key: 'dark', label: `${t('user.theme')}: ${t('theme.dark')}`, icon: 'moon', run: () => void setTheme('dark') }, { key: 'auto', label: `${t('user.theme')}: ${t('theme.auto')}`, icon: 'eye', run: () => void setTheme('auto') },
    config.me.locale === 'de' ? { key: 'en', label: 'Switch to English', words: 'Sprache Englisch language', run: () => void setLocale('en') } : { key: 'de', label: 'Auf Deutsch umstellen', words: 'language German Sprache', run: () => void setLocale('de') },
  ], [config, router, setLocale, setTheme, t]));
  return <>
    <a className="skip" href="#inhalt" onClick={e => { e.preventDefault(); document.getElementById('inhalt')?.focus(); }}>{t('nav.skip')}</a>
    <header>
      <span className="logo">PLM</span>
      <nav aria-label={t('nav.label')}>{AREAS.map(([key, text]) => <Link key={text} to={target(key)} aria-current={area === key ? 'page' : undefined}>{t(text)}</Link>)}</nav>
      <Search /><Bell />
      <Popover end label={t('user.menu')} button={f => <button type="button" className="face" data-initials={initials(config.me.displayName)} aria-label={`${t('user.menu')}: ${config.me.displayName}`} {...f.trigger} />}>{close => <UserPanel close={close} password={() => { close(); setPassword(true); }} />}</Popover>
    </header>
    {password && <Suspense><PasswordDialog close={() => setPassword(false)} /></Suspense>}
    <main id="inhalt" tabIndex={-1}>{children}</main>
  </>;
}
