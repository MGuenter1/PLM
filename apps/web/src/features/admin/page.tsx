// Verwaltung: Klassen und Attribute, Wertelisten, Nummern, Verlauf, Personen und Rechte, System. Lädt erst beim Öffnen.
import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { ActionBar, Button, useToasts } from '@plm/ui';
import { useCommands } from '../../commands.ts';
import { Link, problemOf, useCall, usePlace, useSession } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { AttributesPage } from './attributes.tsx';
import { AuditPage } from './audit.tsx';
import { ClassesPage } from './classes.tsx';
import { DraftStore } from './draft.ts';
import { HistoryPage } from './history.tsx';
import { ListsPage } from './lists.tsx';
import { NumbersPage } from './numbers.tsx';
import { PeoplePage } from './people.tsx';
import { PublishDialog } from './publish.tsx';
import { SystemPage } from './system.tsx';
import { DraftContext, mayEverywhere, useDraft, useWords } from './words.ts';
import './admin.css';

const InterfacePage = lazy(() => import('../io/interface.tsx'));
const SECTIONS = [['klassen', 'nav.classes'], ['attribute', 'nav.attributes'], ['listen', 'nav.lists'], ['nummern', 'nav.numbers'], ['verlauf', 'nav.history', 'config.manage'], ['personen', 'nav.people', 'user.manage'], ['protokoll', 'nav.audit', 'system.operate'], ['schnittstelle', 'nav.interface', 'system.operate'], ['system', 'nav.system', 'system.operate']] as const;

export default function AdminPage() {
  const { config } = useSession();
  return mayEverywhere(config, 'config.manage') ? <WithDraft /> : <Sections />;
}

function WithDraft() {
  const { client, config } = useSession(), w = useWords(), toasts = useToasts(), server = useCall('config', 'draftGet', { body: {} }, { refetchOnMount: 'always' }), [store, setStore] = useState<DraftStore | null>(null);
  useEffect(() => {
    if (!server.data || server.isFetching) return;
    if (store) store.adopt(config, server.data); else setStore(new DraftStore(client, config, server.data));
  }, [client, config, server.data, server.isFetching, store]);
  useEffect(() => { if (store) store.onClash = paths => toasts.show({ tone: 'bad', text: w('draft.clash', { names: [...new Set(paths.map(p => p[1] ?? p[0] ?? ''))].slice(0, 5).join(', ') }) }); }, [store, toasts, w]);
  useEffect(() => {
    if (!store) return;
    const leave = () => { void store.flush(); };
    addEventListener('pagehide', leave);
    return () => { removeEventListener('pagehide', leave); leave(); };
  }, [store]);
  if (!store) return <Waiting error={server.error} retry={server.refetch} />;
  return <DraftContext value={store}><Sections /></DraftContext>;
}

function Sections() {
  const { config, router } = useSession(), w = useWords(), { path: [, section = 'klassen', id, more] } = usePlace(router), shown = SECTIONS.filter(([, , right]) => !right || mayEverywhere(config, right));
  useCommands(useMemo(() => SECTIONS.filter(([, , right]) => !right || mayEverywhere(config, right)).map(([key, text]) => ({ key: `verwaltung-${key}`, label: `${w('nav.label')}: ${w(text)}`, icon: 'open' as const, run: () => router.go({ path: ['verwaltung', key], query: {} }) })), [config, router, w]));
  const body = () => {
    switch (shown.some(([key]) => key === section) ? section : 'klassen') {
      case 'attribute': return <AttributesPage attributeKey={id} />;
      case 'listen': return <ListsPage listKey={id} itemKey={more} />;
      case 'nummern': return <NumbersPage />;
      case 'verlauf': return <HistoryPage />;
      case 'personen': return <PeoplePage tab={id} />;
      case 'protokoll': return <AuditPage />;
      case 'schnittstelle': return <Suspense fallback={null}><InterfacePage base={['verwaltung', 'schnittstelle']} /></Suspense>;
      case 'system': return <SystemPage />;
      default: return <ClassesPage classKey={id} attributeKey={more} />;
    }
  };
  return <div className="admin">
    <nav className="sections" aria-label={w('nav.label')}>{shown.map(([key, text]) => <Link key={key} to={['verwaltung', key]} aria-current={key === section ? 'page' : undefined}>{w(text)}</Link>)}</nav>
    <div className="adminbody">{body()}</div>
    <DraftBar />
  </div>;
}

/** Steht unten, solange es einen Entwurf gibt, auf jeder Seite der Verwaltung */
function DraftBar() {
  const { label } = useSession(), w = useWords(), toasts = useToasts(), { store, version, saving, problem, changes, findings } = useDraft(), [open, setOpen] = useState(false), [busy, setBusy] = useState(false);
  if (!store || (!version && !changes.length)) return null;
  const errors = findings.filter(f => f.severity === 'error').length, n = changes.length;
  const discard = async () => {
    setBusy(true);
    try { const undo = await store.discard(); toasts.show({ text: w('draft.discarded'), undo }); }
    catch (error) { toasts.show({ tone: 'bad', text: label(problemOf(error)?.message) || w('failed') }); }
    setBusy(false);
  };
  return <>
    <ActionBar title={n === 1 ? w('draft.one') : n ? w('draft.count', { n }) : w('draft.none')} hint={saving === 'failed' ? <span className="barbad">{label(problem?.message) || w('failed')}</span> : errors ? <span className="barbad">{errors === 1 ? w('draft.error') : w('draft.errors', { n: errors })}</span> : saving === 'saved' ? w('draft.saved') : w('draft.saving')}>
      {saving === 'failed' && <Button onClick={() => void store.flush()}>{w('draft.retry')}</Button>}
      <Button busy={busy} onClick={() => void discard()}>{w('draft.discard')}</Button><Button kind="main" disabled={!n} onClick={() => setOpen(true)}>{w('draft.check')}</Button>
    </ActionBar>
    {open && <PublishDialog close={() => setOpen(false)} />}
  </>;
}
