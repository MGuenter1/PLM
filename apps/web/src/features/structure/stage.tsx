// Mittlere Spalte: das 3D-Modell mit Werkzeugen, Einfärben und dem, was gerade gewählt ist
import { lazy, Suspense, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { Scene } from '@plm/contracts';
import type { Measurement, Viewer } from '@plm/core/runtime';
import { Button, Checkbox, Empty, IconButton, Loading, NumberInput, Popover, Segments, Select, Switch } from '@plm/ui';
import { displayValue } from '@plm/core/naming';
import { useSession } from '../../session.tsx';
import { useColoring, useColorChoices } from './color.ts';
import { useWords } from './words.ts';

const ViewerCanvas = lazy(() => import('@plm/viewer/react'));
const DARK = '(prefers-color-scheme: dark)';
function subscribe(run: () => void): () => void { const media = matchMedia(DARK), watch = new MutationObserver(run); media.addEventListener('change', run); watch.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); return () => { media.removeEventListener('change', run); watch.disconnect(); }; }
const readTheme = () => { const set = document.documentElement.dataset['theme']; return set === 'dark' || (set !== 'light' && matchMedia(DARK).matches) ? 'dark' : 'light'; };

const AXES = ['x', 'y', 'z'] as const;
type Cut = { on: boolean; at: number; flip: boolean };
const WHOLE: Cut[] = AXES.map(() => ({ on: false, at: .5, flip: false }));
const planesOf = (scene: Scene, cuts: readonly Cut[]) => cuts.flatMap((c, i) => {
  if (!c.on) return [];
  const lo = scene.bbox[i]!, hi = scene.bbox[i + 3]!, at = lo + (hi - lo) * c.at, sign = c.flip ? -1 : 1, normal: [number, number, number] = [0, 0, 0];
  normal[i] = sign;
  return [{ normal, offset: at * sign }];
});

/** Blickwinkel als kurzer Text für einen Link */
export const cameraText = (v: Viewer): string => { const c = v.camera(); return [...c.position, ...c.target, ...c.up].map(n => Number(n.toFixed(2))).join('_'); };
function readCamera(text: string | undefined, fov: number) { const n = text?.split('_').map(Number); return n?.length === 9 && n.every(Number.isFinite) ? { position: n.slice(0, 3) as [number, number, number], target: n.slice(3, 6) as [number, number, number], up: n.slice(6) as [number, number, number], fov } : null; }

export interface StageProps {
  scene: Scene | undefined; /** statt des Modells, etwa solange es lädt oder fehlt */ instead?: ReactNode; viewer: Viewer | null; setViewer(viewer: Viewer | null): void;
  selected: readonly number[]; onSelect(nodes: number[]): void; /** nur diese Knoten deckend zeigen, der Rest wird durchscheinend */ focus?: readonly number[] | undefined; found?: ReadonlySet<number> | undefined; compare?: Scene | undefined;
  color?: string; onColor?(key: string): void; camera?: string | undefined; note?: string | undefined; /** zusätzliche Werkzeuge, etwa Kommentare */ extra?: ReactNode;
}
export function Stage({ scene, instead, viewer, setViewer, selected, onSelect, focus, found, compare, color = '', onColor, camera, note, extra }: StageProps) {
  const { client, config, locale } = useSession(), w = useWords(), theme = useSyncExternalStore(subscribe, readTheme), [error, setError] = useState(''), [progress, setProgress] = useState(1), [round, setRound] = useState(0);
  const [isolated, setIsolated] = useState(false), [cuts, setCuts] = useState(WHOLE), [burst, setBurst] = useState(0), [measure, setMeasure] = useState<Measurement['kind'] | null>(null), [result, setResult] = useState<Measurement | null>(null), [hidden, setHidden] = useState(false);
  const select = useRef(onSelect), shown = useRef<{ root: number; asked?: string | undefined } | null>(null);
  useEffect(() => { select.current = onSelect; });
  const ready = useCallback((v: Viewer) => {
    const off = [v.on('select', (nodes, source) => { if (source === 'click') select.current(nodes); }), v.on('measure', setResult), v.on('progress', (done, all) => setProgress(all ? done / all : 1))];
    shown.current = null; setViewer(v);
    // Für Messungen und Bildvergleiche im Browsertest
    (globalThis as { plmViewer?: Viewer }).plmViewer = v;
    return () => { off.forEach(run => run()); setViewer(null); };
  }, [setViewer]);

  // Nach einer Änderung lädt dasselbe Modell neu. Der Blickwinkel bleibt dann stehen.
  useEffect(() => {
    if (!viewer || !scene) return;
    const same = shown.current?.root === scene.nodes.designId[0], before = same ? viewer.camera() : null;
    setProgress(0);
    viewer.load(scene, { fetchPack: async sha => { const r = await fetch(client.fileUrl(sha)); if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); }, fetchFeatures: id => client.call('features', { id, body: {} }) }).then(() => setProgress(1), () => { setProgress(1); setError(w('stage.failed')); });
    const from = before ?? readCamera(camera, viewer.camera().fov);
    if (from) viewer.setCamera(from);
    shown.current = { root: scene.nodes.designId[0]! };
    setHidden(false); setError(''); setRound(n => n + 1);
  }, [viewer, scene, client]);
  useEffect(() => { viewer?.select([...selected]); }, [viewer, selected, round]);
  const solid = isolated && selected.length ? selected : focus;
  useEffect(() => { viewer?.isolate(solid ? [...solid] : null); }, [viewer, solid, round]);
  useEffect(() => { if (viewer && scene) viewer.section(planesOf(scene, cuts)); }, [viewer, scene, cuts, round]);
  useEffect(() => { viewer?.explode(burst); }, [viewer, burst, round]);
  useEffect(() => { viewer?.measure(measure); if (!measure) setResult(null); }, [viewer, measure, round]);
  useEffect(() => { viewer?.compare(compare ?? null); }, [viewer, compare, round]);
  useEffect(() => {
    if (!viewer || !scene) return;
    const { revisionId, shape, reference } = scene.nodes;
    viewer.ghost([0], !!found);
    if (found) viewer.ghost(shape.flatMap((_, i) => revisionId[i] != null && found.has(revisionId[i]!) ? [i] : []), false);
    viewer.ghost(reference, true);
  }, [viewer, scene, found, round]);
  const coloring = useColoring(scene, color), choices = useColorChoices();
  useEffect(() => { viewer?.colorize(coloring?.colors ?? null); }, [viewer, coloring, round]);

  const active = cuts.filter(c => c.on).length, set = (i: number, next: Partial<Cut>) => setCuts(old => old.map((c, k) => k === i ? { ...c, ...next } : c));
  // Zuerst fällt die Hälfte weg, die zur Kamera zeigt: sonst sieht man vom Schnitt nichts
  const start = (i: number): Partial<Cut> => { if (cuts[i]!.on || !viewer) return {}; const c = viewer.camera(); return { flip: c.position[i]! < c.target[i]! }; };
  const low = (i: number) => scene!.bbox[i]!, span = (i: number) => scene!.bbox[i + 3]! - low(i);
  const number = (n: number) => displayValue(config, undefined, Number(n.toFixed(3)), locale);
  return <div className="viewstage">
    {!error && scene && <Suspense fallback={<Loading>{w('stage.loading')}</Loading>}><ViewerCanvas theme={theme} label={w('stage.label')} onReady={ready} onError={() => setError(w('stage.impossible'))} /></Suspense>}
    {error && <Empty icon="warn" title={w('stage.none')}><p>{error}</p></Empty>}
    {!scene && instead}
    {scene && !error && <>
      <div className="stagebar" role="toolbar" aria-label={w('stage.tools')}>
        <Button icon="fit" title={w('stage.fitHint')} onClick={() => viewer?.fit(selected.length ? [...selected] : undefined)}><span>{w('stage.fit')}</span></Button>
        <Button icon="eye" aria-pressed={isolated} title={w('stage.isolateHint')} onClick={() => setIsolated(!isolated)}><span>{w('stage.isolate')}</span></Button>
        <Popover label={w('stage.section')} button={f => <Button icon="section" aria-pressed={active > 0} {...f.trigger}><span>{w('stage.section')}</span></Button>}>{() => <div className="tooling">
          {AXES.map((axis, i) => <div key={axis} className="cut3"><Checkbox checked={cuts[i]!.on} onChange={on => set(i, { ...start(i), on })}>{axis.toUpperCase()}</Checkbox>
            <input type="range" min={0} max={1} step={.002} value={cuts[i]!.at} aria-label={w('stage.cutAt', { axis: axis.toUpperCase() })} aria-valuetext={`${number(scene.bbox[i]! + (scene.bbox[i + 3]! - scene.bbox[i]!) * cuts[i]!.at)} mm`} onChange={e => set(i, { ...start(i), on: true, at: Number(e.target.value) })} />
            <NumberInput small unit="mm" label={w('stage.cutMm', { axis: axis.toUpperCase() })} value={Number((low(i) + span(i) * cuts[i]!.at).toFixed(2))} onChange={v => { if (v !== null && span(i) > 0) set(i, { ...start(i), on: true, at: Math.min(1, Math.max(0, (v - low(i)) / span(i))) }); }} />
            <IconButton small icon="compare" name={w('stage.flip', { axis: axis.toUpperCase() })} aria-pressed={cuts[i]!.flip} onClick={() => set(i, { on: true, flip: !cuts[i]!.flip })} /></div>)}
          {active > 0 && <Button small kind="plain" onClick={() => setCuts(WHOLE)}>{w('stage.cutNone')}</Button>}
        </div>}</Popover>
        <Popover label={w('stage.measure')} button={f => <Button icon="ruler" aria-pressed={measure !== null} {...f.trigger}><span>{w('stage.measure')}</span></Button>}>{close => <div className="tooling">
          <Switch checked={measure !== null} onChange={on => { setMeasure(on ? 'distance' : null); if (on) close(); }}>{w('stage.measureOn')}</Switch>
          <Segments label={w('stage.measure')} value={measure ?? undefined} options={(['distance', 'angle', 'radius', 'length'] as const).map(value => ({ value, label: w(`measure.${value}`) }))} onChange={kind => { setMeasure(kind); close(); }} />
          <p className="dim">{w('stage.measureHint')}</p></div>}</Popover>
        <Popover label={w('stage.explode')} button={f => <Button icon="explode" aria-pressed={burst > 0} {...f.trigger}><span>{w('stage.explode')}</span></Button>}>{() => <div className="tooling"><input type="range" min={0} max={1.5} step={.01} value={burst} aria-label={w('stage.explode')} aria-valuetext={`${Math.round(burst * 100)} %`} onChange={e => setBurst(Number(e.target.value))} /></div>}</Popover>
        {selected.length > 0 && <IconButton icon="minus" name={w('stage.hide')} onClick={() => { viewer?.show([...selected], false); setHidden(true); select.current([]); }} />}
        {hidden && <Button small onClick={() => { viewer?.show('all', true); setHidden(false); }}>{w('stage.showAll')}</Button>}
        {extra}
      </div>
      <div className="stagefoot">
        <p className={`pill ${note || measure || progress < 1 ? '' : 'hide'}`} role="status">{progress < 1 ? w('stage.progress', { n: Math.round(progress * 100) }) : measure ? result ? `${w(`measure.${result.kind}`)}: ${result.exact ? '' : '≈ '}${result.kind === 'radius' ? `Ø ${number(result.value * 2)} mm (R ${number(result.value)} mm)` : `${number(result.value)} ${result.unit === 'mm' ? 'mm' : '°'}`}` : w('stage.measureHint') : note}</p>
        {onColor && <div className="coloring">{coloring && <ul className="legend" aria-label={w('stage.legend')}>{coloring.legend.map(l => <li key={l.label}><i className="swatch" style={{ background: l.color }} /><span className="cut grow">{l.label}</span><span className="dim num">{l.count}</span></li>)}</ul>}
          <Select label={w('stage.color')} small value={color || ''} options={choices} onChange={v => onColor(v ?? '')} /></div>}
      </div>
    </>}
  </div>;
}
