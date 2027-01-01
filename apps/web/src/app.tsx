import { Component, lazy, StrictMode, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import type { Client, Config, LiveEvent } from '@plm/contracts';
import { Button, Empty, Loading, ToastProvider, UiLocale } from '@plm/ui';
import '@plm/ui/style.css';
import './app.css';
import { ClientError } from './client/error.ts';
import { PartList } from './features/parts/list.tsx';
import { PartSheet } from './features/parts/sheet.tsx';
import { StartPage } from './features/start/start.tsx';
import { Frame } from './frame.tsx';
import type { Router } from './router.ts';
import { Link, problemOf, SessionProvider, translator, usePlace, useSession, useTitle, type Auth, type Person, type Preview } from './session.tsx';

import { applyTheme, rememberedTheme } from './theme.ts';

const TablePage = lazy(() => import('./features/io/import.tsx')), InterfacePage = lazy(() => import('./features/io/interface.tsx'));
const Gallery = lazy(() => import('@plm/ui/gallery'));
const NewPart = lazy(() => import('./features/parts/new.tsx').then(m => ({ default: m.NewPart })));
const ChangeList = lazy(() => import('./features/changes/list.tsx').then(m => ({ default: m.ChangeList })));
const ChangePage = lazy(() => import('./features/changes/change.tsx').then(m => ({ default: m.ChangePage })));
const ComparePage = lazy(() => import('./features/parts/compare.tsx').then(m => ({ default: m.ComparePage })));
const AdminPage = lazy(() => import('./features/admin/page.tsx'));
const AccountPage = lazy(() => import('./features/account/page.tsx'));
const StructurePage = lazy(() => import('./features/structure/page.tsx')), ImportPage = lazy(() => import('./features/structure/import.tsx'));

export interface AppParts { client: Client; auth: Auth; router: Router; preview?: Preview }
const browser = translator(typeof navigator !== 'undefined' && !navigator.language.startsWith('de') ? 'en' : 'de');

function refreshOn(queries: QueryClient): (event: LiveEvent) => void {
  return event => {
    if (event.type === 'resync') void queries.invalidateQueries();
    if (event.type === 'parts') void queries.invalidateQueries({ queryKey: ['part'] });
    if (event.type === 'config') { void queries.invalidateQueries({ queryKey: ['config'] }); void queries.invalidateQueries({ queryKey: ['part'] }); }
    if (event.type === 'notification') void queries.invalidateQueries({ queryKey: ['notification'] });
    if (event.type === 'job') void queries.invalidateQueries({ queryKey: ['job'] });
  };
}

class Guard extends Component<{ children: ReactNode; reset: string }, { failed: boolean; reset: string }> {
  override state = { failed: false, reset: this.props.reset };
  static getDerivedStateFromError() { return { failed: true }; }
  static getDerivedStateFromProps(props: { reset: string }, state: { reset: string }) { return props.reset === state.reset ? null : { failed: false, reset: props.reset }; }
  override render() { return this.state.failed ? <Empty icon="warn" title={browser('error.title')}><p>{browser('error.page')}</p><Button onClick={() => this.setState({ failed: false })}>{browser('retry')}</Button></Empty> : this.props.children; }
}

/** Adresse ohne Seite, zum Beispiel aus einem alten Link */
function Unknown() {
  const { t } = useSession();
  useTitle(t('unknown.title'));
  return <Empty page icon="find" title={t('unknown.title')}><p>{t('unknown.hint')}</p><Link className="button" to={[]}>{t('unknown.start')}</Link></Empty>;
}

/** Seiten, die erst beim Öffnen geladen werden */
function Later({ children }: { children: ReactNode }) { const { t } = useSession(); return <Suspense fallback={<Loading>{t('loading')}</Loading>}>{children}</Suspense>; }

function Pages() {
  const { router } = useSession(), { path: [area, id, more], query } = usePlace(router), number = Number(id);
  switch (area) {
    case undefined: return <StartPage />;
    case 'bauteile':
      if (id === 'vergleich') { const [left, right, leftPart, rightPart] = ['links', 'rechts', 'von', 'nach'].map(k => Number(query[k])) as [number, number, number, number]; return left && right && leftPart && rightPart ? <Later><ComparePage {...{ left, right, leftPart, rightPart }} /></Later> : <Unknown />; }
      if (id === 'einlesen') return <Later><TablePage key="bauteile" /></Later>;
      if (id === 'neu') { const revision = Number(query['kopie']), part = Number(query['von']); return <Later><NewPart key={`${query['klasse'] ?? ''} ${revision}`} classKey={query['klasse']} copy={revision && part ? { part, revision } : undefined} /></Later>; }
      return id === undefined ? <PartList /> : <PartSheet key={id} id={number} revision={query['rev'] ? Number(query['rev']) : undefined} field={query['feld']} />;
    case 'struktur':
      if (id === 'einlesen' && Number(query['teil'])) return <Later><TablePage key={query['teil']} partId={Number(query['teil'])} revision={Number(query['rev']) || undefined} /></Later>;
      return <Later>{id === 'import' ? <ImportPage key={more} id={Number(more)} partId={query['teil'] ? Number(query['teil']) : undefined} /> : <StructurePage key={id} id={id === undefined ? undefined : number} rule={query['ansicht'] ?? 'latest'} />}</Later>;
    case 'verwaltung': return <Later><AdminPage /></Later>;
    case 'aenderungen': return <Later>{id === undefined ? <ChangeList /> : <ChangePage key={id} id={number} />}</Later>;
    case 'schnittstelle': return <Later><InterfacePage base={['schnittstelle']} /></Later>;
    case 'bausteine': return <Later><Gallery /></Later>;
    default: return <Unknown />;
  }
}

/** Vor der Anmeldung ist die Konfiguration mit den Namen eigener Rollen noch nicht da. */
const roleName = (key: string) => ({ admin: browser('role.admin'), approver: browser('role.approver'), bom: browser('role.bom'), designer: browser('role.designer'), reader: browser('role.reader') })[key] ?? key;
function SignIn({ auth, done }: { auth: Auth; done: () => void }) {
  const ways = useQuery({ queryKey: ['anmeldung'], queryFn: () => auth.accounts?.ways() ?? { mode: 'choose' as const }, staleTime: 0 });
  if (!ways.data) return ways.error ? <Empty icon="warn" title={browser('error.title')}><Button onClick={() => void ways.refetch()}>{browser('retry')}</Button></Empty> : <Loading>{browser('loading')}</Loading>;
  return ways.data.mode === 'account' ? <Suspense fallback={<Loading>{browser('loading')}</Loading>}><AccountPage accounts={auth.accounts!} ways={ways.data} done={done} /></Suspense> : <ChoosePerson auth={auth} done={done} />;
}
function ChoosePerson({ auth, done }: { auth: Auth; done: () => void }) {
  const [people, setPeople] = useState<Person[]>([]);
  useEffect(() => { void auth.users().then(setPeople, () => {}); }, [auth]);
  return (
    <main className="signin"><h1>{browser('user.choose')}</h1><p className="dim">{browser('user.chooseHint')}</p>
      <ul>{people.map(p => <li key={p.id}><Button onClick={() => { void auth.signIn(p.id).then(done); }}><span className="face">{p.name.split(' ').map(w => w[0]).join('')}</span><span>{p.name}</span><span className="dim">{p.roles.map(roleName).join(', ')}</span></Button></li>)}</ul>
    </main>
  );
}

function Root({ client, auth, router, preview }: AppParts) {
  const config = useQuery<Config, ClientError>({ queryKey: ['config'], queryFn: () => client.call('configGet', { body: {} }) }), place = usePlace(router), signedIn = config.data !== undefined;
  const [queries] = useState(() => refreshOn(root!));
  useEffect(() => signedIn ? client.live(queries) : undefined, [client, queries, signedIn, config.data?.me.id]);
  useEffect(() => { if (config.data) { document.documentElement.lang = config.data.me.locale; applyTheme(config.data.me.settings['theme']); } }, [config.data]);
  const enter = () => { root!.clear(); void config.refetch(); };
  if (place.path[0] === 'einladung' && auth.accounts) return <Suspense fallback={<Loading>{browser('loading')}</Loading>}><AccountPage accounts={auth.accounts} invited done={() => { router.go({ path: [], query: {} }); enter(); }} /></Suspense>;
  if (problemOf(config.error)?.code === 'unauthenticated') return <SignIn auth={auth} done={enter} />;
  if (config.data) return <SessionProvider {...{ client, auth, router, preview }} config={config.data}><UiLocale value={config.data.me.locale}><ToastProvider><Frame><Guard reset={place.path.join('/')}><Pages /></Guard></Frame></ToastProvider></UiLocale></SessionProvider>;
  if (config.error) return <Empty icon="warn" title={browser('error.title')}><p>{config.error.problem.message.de}</p><Button onClick={() => void config.refetch()}>{browser('retry')}</Button></Empty>;
  return <Loading>{browser('loading')}</Loading>;
}

let root: QueryClient | null = null;
/** Die Sitzung ist zu Ende: die Konfiguration neu holen, das führt zur Anmeldung. Danach geht es auf derselben Seite weiter. */
export function signedOut(): void { const state = root?.getQueryState(['config']); if (state?.status === 'success' && state.fetchStatus !== 'fetching') void root!.invalidateQueries({ queryKey: ['config'] }); }
/** Startet die Oberfläche. Server und Vorschau unterscheiden sich nur in den vier Teilen, die sie hier übergeben. */
export function startApp(parts: AppParts, element: HTMLElement): void {
  applyTheme(rememberedTheme());
  root = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, retry: (n, error) => n < 2 && problemOf(error)?.code === 'unavailable', refetchOnWindowFocus: false } } });
  createRoot(element).render(<StrictMode><QueryClientProvider client={root}><Root {...parts} /></QueryClientProvider></StrictMode>);
}
