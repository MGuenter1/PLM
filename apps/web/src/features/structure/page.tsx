// Arbeitsplatz Struktur: links der Baum, in der Mitte das 3D-Modell, rechts die Angaben. Eine Auswahl gilt überall.
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { EbomTree, Scene } from '@plm/contracts';
import type { Viewer } from '@plm/core/runtime';
import { Button, DateInput, Empty, IconButton, Loading, Select, Split, State, Tabs, useToasts, type Option } from '@plm/ui';
import { useCommands, type Command } from '../../commands.ts';
import { showCount } from '../../format.ts';
import { problemOf, useCall, usePlace, useSession, useTitle } from '../../session.tsx';
import { Waiting } from '../problem.tsx';
import { AlignPane, useEntries } from './align.tsx';
import { Chooser } from './chooser.tsx';
import { StageComments } from './comments.tsx';
import { ComparePane, useOther } from './compare.tsx';
import { Details } from './details.tsx';
import { DesignPane } from './design.tsx';
import { EbomPane } from './ebom.tsx';
import { useEdits } from './edits.ts';
import { FilterBar, useStructureFilter } from './filter.tsx';
import { CLOSED, ebomForest, findPath, linkStructures, NONE, pathOf, pathsAbove, sceneForest, toggled, visibleRows, withParents, type Forest, type Links, type Open, type Rows } from './forest.ts';
import { cameraText, Stage } from './stage.tsx';
import './structure.css';
import { useWords } from './words.ts';
import { NOTHING, TABS, WorkspaceProvider, type Assembly, type Selection, type TabKey, type Workspace } from './workspace.ts';

/** Auf- und Zuklappen eines Baums */
export interface Tree { all(open: boolean): void; toggle(node: number): void }
const RULE = /^(latest|released|as_released|date:\d{4}-\d{2}-\d{2}|baseline:\d+)$/, FULL: Open = { all: true, except: new Set() };

export default function StructurePage({ id, rule }: { id: number | undefined; rule: string }) { return id === undefined ? <Chooser /> : <Workplace id={id} rule={RULE.test(rule) ? rule : 'latest'} />; }

/** Sichtbare Zeilen eines Baums. Mit Filter gilt ein eigener Zustand, danach steht wieder der alte da. */
function useFold(forest: Forest | undefined, hit: ((n: number) => boolean) | undefined): { rows: Rows | undefined; hits: number | undefined; tree: Tree; reveal(node: number): void } {
  const [plain, setPlain] = useState(CLOSED), [found, setFound] = useState(FULL), kept = useMemo(() => forest && hit ? withParents(forest, hit) : undefined, [forest, hit]), open = kept ? found : plain, set = kept ? setFound : setPlain;
  useEffect(() => { setFound(FULL); }, [hit]);
  const rows = useMemo(() => forest && visibleRows(forest, open, kept?.keep), [forest, open, kept]);
  const tree = useMemo((): Tree => ({ all: on => set(on ? FULL : CLOSED), toggle: n => forest && set(old => toggled(old, [pathOf(forest, n)])) }), [forest, set]);
  const reveal = useCallback((n: number) => { if (!forest || n <= forest.base) return; const above = pathsAbove(forest, n); if (above.length) set(old => { const next = toggled(old, above, true); return next.except.size === old.except.size ? old : next; }); }, [forest, set]);
  return { rows, hits: kept?.hits, tree, reveal };
}

interface Held { selection: Selection; tree: EbomTree | undefined; scene: Scene | undefined; /** aus der Adresse, solange die Daten fehlen */ line?: string | undefined; place?: string | undefined }
/** Die Auswahl merkt sich Nummern von Zeilen. Kommt nach einer Änderung ein neuer Baum, wandert sie über die Pfade mit. */
function carry(held: Held, tree: EbomTree, scene: Scene | undefined, links: Links | undefined): Held {
  const { selection: s } = held, line = held.line ?? (held.tree && s.ebom >= 0 ? pathOf(ebomForest(held.tree), s.ebom) : ''), places = held.place !== undefined ? held.place ? [held.place] : [] : held.scene ? s.scene.slice(0, 50).map(n => pathOf(sceneForest(held.scene!), n)) : [];
  const ebom = line ? findPath(ebomForest(tree), line) : -1;
  if (!scene) return { selection: { ...s, ebom, scene: [] }, tree, scene, line: line || undefined, place: places[0] };
  const at = places.flatMap(p => { const n = findPath(sceneForest(scene), p); return n > 0 ? [n] : []; });
  return { selection: { ...s, ebom, scene: s.scene.length > 50 || !at.length ? ebom >= 0 ? links?.places(ebom) ?? [] : at : at }, tree, scene };
}

function Workplace({ id, rule }: { id: number; rule: string }) {
  const { config, label, locale, router, t } = useSession(), w = useWords(), { query } = usePlace(router), toasts = useToasts(), edits = useEdits();
  const part = useCall('part', 'partGet', { id, ...(rule !== 'latest' && { rule: rule === 'as_released' ? 'released' : rule }), body: {} }), detail = part.data, root = detail?.revision.id, known = detail !== undefined;
  const treeCall = useCall('part', 'ebomTree', { id: root ?? 0, rule, body: {} }, { enabled: known }), tree = treeCall.data, modelId = detail?.revision.designs.find(d => d.role === 'primary')?.designRevisionId;
  const sceneCall = useCall('part', 'scene', { id: modelId ?? 0, rule, body: {} }, { enabled: modelId !== undefined }), scene = sceneCall.data, align = useCall('part', 'alignmentTree', { id: root ?? 0, body: {} }, { enabled: known && rule === 'latest' });
  const baselines = useCall('part', 'baselineList', { id, body: {} }, { enabled: known }).data;
  const filter = useStructureFilter(id, rule), { other, options: others } = useOther(query['mit'], detail), otherScene = useCall('part', 'scene', { id: other?.designRevisionId ?? 0, rule: other?.rule ?? 'latest', body: {} }, { enabled: other?.designRevisionId !== undefined }).data;
  const tab = TABS.find(x => x === query['reiter']) ?? 'ebom', [viewer, setViewer] = useState<Viewer | null>(null), { open: openEntries } = useEntries(align.data?.items);
  useTitle(detail && `${detail.part.number} ${detail.revision.name}`);

  const ebom = useMemo(() => tree && ebomForest(tree), [tree]), design = useMemo(() => scene && sceneForest(scene), [scene]), links = useMemo(() => tree && scene && linkStructures(tree, scene), [tree, scene]), found = filter.found;
  const ebomHit = useMemo(() => tree && found ? (n: number) => found.has(tree.parts.revisionId[tree.nodes.part[n]!]!) : undefined, [tree, found]), sceneHit = useMemo(() => scene && found ? (n: number) => scene.nodes.revisionId[n] != null && found.has(scene.nodes.revisionId[n]!) : undefined, [scene, found]);
  const lines = useFold(ebom, ebomHit), places = useFold(design, sceneHit);

  const [held, setHeld] = useState<Held>(() => ({ selection: NOTHING, tree: undefined, scene: undefined, line: query['pos'], place: query['ort'] })), now = useMemo(() => !tree || (held.tree === tree && held.scene === scene) ? held : carry(held, tree, scene, links), [held, tree, scene, links]), { selection } = now;
  useEffect(() => { if (now !== held) setHeld(now); }, [now, held]);
  const select = useCallback((next: Selection) => setHeld({ selection: next, tree, scene }), [tree, scene]);
  const pickLine = useCallback((n: number) => select({ ebom: n, scene: links?.places(n) ?? [] }), [select, links]);
  const pickPlaces = useCallback((nodes: readonly number[]) => { const at = nodes.filter(n => n > 0), line = at.length && links ? links.ebomOf[at[0]!]! : NONE; select({ ebom: line >= 0 && scene?.nodes.partId[at[0]!] != null ? line : -1, scene: at }); }, [select, links, scene]);
  // Die gewählte Zeile ist in beiden Bäumen zu sehen, auch nach einem Klick ins 3D-Modell
  const { reveal: revealLine } = lines, { reveal: revealPlace } = places, first = selection.scene[0];
  useEffect(() => { revealLine(selection.ebom); }, [selection.ebom, revealLine]);
  useEffect(() => { if (first !== undefined) revealPlace(first); }, [first, revealPlace]);

  // Die Adresse zieht kurz danach nach, der Klick wartet nicht darauf
  const change = useCallback((next: Record<string, string>) => { const place = router.get(); if (place.path[1] === String(id)) router.go({ path: place.path, query: { ...place.query, ...next } }, true); }, [router, id]);
  useEffect(() => {
    if (!now.tree || now.line || now.place) return;
    const wait = setTimeout(() => { const place = router.get(), next = { pos: selection.ebom >= 0 ? pathOf(ebomForest(now.tree!), selection.ebom) : '', ort: selection.ebom < 0 && now.scene && selection.scene.length ? pathOf(sceneForest(now.scene), selection.scene[0]!) : '' }; if ((place.query['pos'] ?? '') !== next.pos || (place.query['ort'] ?? '') !== next.ort) change(next); }, 300);
    return () => clearTimeout(wait);
  }, [now, selection, router, change]);
  const openTab = useCallback((to: TabKey) => change({ reiter: to === 'ebom' ? '' : to, ...(to === 'abgleich' && { ansicht: '' }), ...(to !== 'vergleich' && { mit: '' }) }), [change]);
  const share = useCallback(async () => { if (viewer) change({ blick: cameraText(viewer) }); try { await navigator.clipboard.writeText(location.href); toasts.show({ text: w('link.copied') }); } catch { toasts.show({ text: w('link.failed') }); } }, [viewer, change, toasts, w]);

  const assembly = useCallback((node: number): Assembly => {
    const may = rule === 'latest' && !!detail?.part.may.includes('ebom.edit');
    if (node < 0 || !tree) return { node: -1, partId: detail?.part.id ?? 0, revisionId: root ?? 0, number: detail?.part.number ?? '', name: detail?.revision.name ?? '', open: may && detail?.revision.state === 'in_work' };
    const s = tree.nodes.part[node]!, P = tree.parts;
    return { node, partId: P.id[s]!, revisionId: P.revisionId[s]!, number: P.number[s]!, name: P.name[s]!, open: may && P.state[s] === 'in_work' };
  }, [rule, detail, tree, root]);
  const mayDesign = config.me.grants.some(g => (g.areaId === null || g.areaId === detail?.part.areaId) && g.permissions.includes('design.edit'));
  const workspace = useMemo((): Workspace | null => detail && tree && ebom ? { detail, rule, tree, scene, ebom, design, links, alignment: align.data, tab, openTab, selection, select, pickLine, pickPlaces, found: found && { revisions: found }, assembly, edits, mayDesign, viewer, setViewer } : null, [detail, rule, tree, scene, ebom, design, links, align.data, tab, openTab, selection, select, pickLine, pickPlaces, found, assembly, edits, mayDesign, viewer]);

  useCommands(useMemo((): Command[] => [...TABS.map((key): Command => ({ key: `tab-${key}`, label: w('command.tab', { name: w(`tab.${key}`) }), icon: 'section', run: () => openTab(key) })), { key: 'fit', label: w('command.fit'), icon: 'fit', run: () => viewer?.fit() }, { key: 'link', label: w('link.copy'), icon: 'copy', run: () => void share() }], [w, openTab, viewer, share]));
  const showComment = useCallback((n: number | null) => change({ kommentar: n === null ? '' : String(n) }), [change]);
  const states = new Map<string, string>(config.states.map(s => [s.key, label(s.label)])), kind = rule.startsWith('date:') ? 'date' : rule;
  const rules: Option[] = [{ value: 'latest', label: t('tree.latest') }, { value: 'released', label: t('tree.released') }, { value: 'as_released', label: t('tree.as_released') }, { value: 'date', label: w('rule.date') }, ...(baselines ?? []).map(b => ({ value: `baseline:${b.id}`, label: b.name, group: w('compare.baselines') }))];
  const setRule = (r: string) => change({ ansicht: r === 'latest' ? '' : r, ...(tab === 'abgleich' && r !== 'latest' && { reiter: '' }) });

  // Gibt es das Teil in dieser Ansicht nicht, muss man die Ansicht trotzdem wechseln können
  if (part.error && rule !== 'latest' && problemOf(part.error)?.code === 'not_found') return <Empty page icon="section" title={w('rule.none')}><Button onClick={() => setRule('latest')}>{t('tree.latest')}</Button></Empty>;
  const error = part.error ?? treeCall.error;
  if (!detail || !tree || !workspace || !lines.rows) return <Waiting error={error} retry={part.error ? part.refetch : treeCall.refetch} />;
  const note = selection.scene.length > 1 ? w('places.marked', { n: showCount(selection.scene.length, locale) }) : undefined;
  const left = <div className="workside">
    <div className="workhead"><p className="dim row"><span className="num">{detail.part.number}</span><span>{t('sheet.revision', { code: detail.revision.code })}</span><State state={detail.revision.state}>{states.get(detail.revision.state)}</State></p>
      <div className="row"><h1 className="grow">{detail.revision.names[locale] ?? detail.revision.name}</h1><IconButton small icon="copy" name={w('link.copy')} onClick={() => void share()} /></div>
      <div className="row ruleline"><Select small label={t('tree.rule')} options={rules} value={kind} onChange={v => v && setRule(v === 'date' ? `date:${new Date().toISOString().slice(0, 10)}` : v)} />{kind === 'date' && <DateInput small label={w('rule.date')} value={rule.slice(5)} onChange={d => d && setRule(`date:${d}`)} />}<span className="dim cut">{t('tree.lines', { n: showCount(tree.nodes.part.length, locale) })}</span></div>
      <FilterBar filter={filter} hits={tab === 'design' ? places.hits : lines.hits} />{filter.error && <p className="bad">{label(filter.error.problem.message)}</p>}</div>
    <Tabs<TabKey> label={w('tabs')} value={tab} onChange={openTab} tabs={[{ value: 'design', label: w('tab.design') }, { value: 'ebom', label: w('tab.ebom') }, { value: 'abgleich', label: w('tab.abgleich'), ...(openEntries.length > 0 && { count: openEntries.length, urgent: true }) }, { value: 'vergleich', label: w('tab.vergleich') }]}>
      {tab === 'ebom' ? <EbomPane rows={lines.rows} tree={lines.tree} /> : tab === 'design' ? sceneCall.isLoading ? <Loading>{w('stage.loading')}</Loading> : <DesignPane rows={places.rows} tree={places.tree} /> : tab === 'abgleich' ? <AlignPane error={align.error} retry={align.refetch} /> : <ComparePane text={query['mit']} other={other} options={others} />}
    </Tabs></div>;
  return <WorkspaceProvider value={workspace}>
    <Split id="struktur" left={{ label: w('side.tree'), size: 410, min: 300, max: 760, content: left }} right={{ label: w('side.detail'), size: 330, min: 260, max: 560, content: <Details /> }}>
      <Stage scene={scene} viewer={viewer} setViewer={setViewer} selected={selection.scene} onSelect={pickPlaces} found={found} compare={tab === 'vergleich' ? otherScene : undefined} color={query['farbe'] ?? ''} onColor={key => change({ farbe: key })} camera={query['blick']} note={note} extra={<StageComments detail={detail} scene={scene} modelId={modelId} viewer={viewer} asked={Number(query['kommentar']) || undefined} onAsked={showComment} />}
        instead={modelId === undefined ? <Empty icon="cube" title={w('design.none')}>{mayDesign && rule === 'latest' && <Button onClick={() => openTab('design')}>{w('design.file')}</Button>}</Empty> : <Waiting error={sceneCall.error} retry={sceneCall.refetch} />} />
    </Split></WorkspaceProvider>;
}
