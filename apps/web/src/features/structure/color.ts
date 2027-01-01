// Einfärben nach Status, Klasse oder jedem Attribut, mit Legende
import { useMemo } from 'react';
import type { AttrValue, Scene } from '@plm/contracts';
import type { Option } from '@plm/ui';
import { showCount, showValue } from '../../format.ts';
import { useCall, useSession } from '../../session.tsx';
import { useWords } from './words.ts';

const STATES: Record<string, string> = { in_work: '#e69f00', in_review: '#2f6cf0', released: '#1f9d61', superseded: '#9aa0a8', withdrawn: '#d33a33' };
// Gut zu unterscheiden, auch bei Farbschwäche. Die Namen stehen zusätzlich in der Legende.
const HUES = ['#0072b2', '#e69f00', '#009e73', '#cc79a7', '#56b4e9', '#d55e00', '#f0e442', '#7b5cc4'], REST = '#8a9099', EMPTY = '#c9cdd3', RAMP = ['#cfe2ff', '#94bdf7', '#5a95e8', '#2b6ccb', '#0d458f'];
export interface Coloring { colors: Map<number, string>; legend: { label: string; color: string; count: string }[] }

export function useColorChoices(): Option[] {
  const { config, label, t } = useSession(), w = useWords();
  return useMemo(() => [{ value: '', label: w('color.none') }, { value: '$state', label: w('color.by', { name: t('parts.state') }) }, { value: '$class', label: w('color.by', { name: t('parts.class') }) },
    ...config.attributes.filter(d => d.state === 'active' && (d.scope.includes('part') || d.scope.includes('revision')) && !['longtext', 'link', 'reference', 'range', 'multilist'].includes(d.dataType)).sort((a, b) => a.sort - b.sort).map(d => ({ value: d.key, label: w('color.by', { name: label(d.label) }) }))], [config, label, t, w]);
}

export function useColoring(scene: Scene | undefined, key: string): Coloring | null {
  const { config, label, look, locale, t } = useSession(), w = useWords();
  const revisions = useMemo(() => scene && key ? [...new Set(scene.nodes.revisionId.filter((r, i): r is number => r !== null && scene.nodes.shape[i]! >= 0))].sort((a, b) => a - b) : [], [scene, key]);
  const values = useCall('part', 'partsValues', { body: { revisionIds: revisions, key: key || '$state' } }, { enabled: revisions.length > 0 }).data?.values;
  return useMemo(() => {
    if (!scene || !key || !values || values.length !== revisions.length) return null;
    const of = new Map(revisions.map((r, i) => [r, values[i] ?? null])), { shape, revisionId } = scene.nodes, nodes: [number, AttrValue | null][] = [], counts = new Map<AttrValue | null, number>();
    shape.forEach((s, i) => { if (s < 0) return; const v = revisionId[i] == null ? null : of.get(revisionId[i]!) ?? null; nodes.push([i, v]); counts.set(v, (counts.get(v) ?? 0) + 1); });
    const def = look.defs.get(key), legend: Coloring['legend'] = [], show = (n: number) => showCount(n, locale), text = (v: AttrValue) => key === '$state' ? label(config.states.find(s => s.key === v)?.label) : key === '$class' ? label(look.classes.get(String(v))?.label) : def ? showValue(config, def, v, locale) : String(v);
    const numbers = [...counts.keys()].filter((v): v is number => typeof v === 'number');
    let paint: (v: AttrValue) => string;
    if (numbers.length > HUES.length) {
      // Viele verschiedene Zahlen: fünf gleich breite Stufen von hell nach dunkel
      const lo = Math.min(...numbers), step = (Math.max(...numbers) - lo) / RAMP.length, at = (v: AttrValue) => Math.min(RAMP.length - 1, Math.floor((Number(v) - lo) / step));
      paint = v => typeof v === 'number' ? RAMP[at(v)]! : REST;
      RAMP.forEach((color, i) => { const count = [...counts].reduce((n, [v, c]) => typeof v === 'number' && at(v) === i ? n + c : n, 0); if (count) legend.push({ color, count: show(count), label: `${text(Number((lo + i * step).toPrecision(3)))} – ${text(Number((lo + (i + 1) * step).toPrecision(3)))}` }); });
    } else {
      const order = [...counts].filter((e): e is [AttrValue, number] => e[0] !== null).sort((a, b) => b[1] - a[1]), colors = new Map(order.map(([v], i) => [v, key === '$state' ? STATES[String(v)] ?? REST : HUES[i] ?? REST]));
      paint = v => colors.get(v)!;
      const many = key !== '$state' && order.length > HUES.length;
      for (const [v, n] of many ? order.slice(0, HUES.length) : order) legend.push({ label: text(v), color: colors.get(v)!, count: show(n) });
      if (many) legend.push({ label: w('color.rest', { n: order.length - HUES.length }), color: REST, count: show(order.slice(HUES.length).reduce((n, e) => n + e[1], 0)) });
    }
    if (counts.has(null)) legend.push({ label: t('parts.empty'), color: EMPTY, count: show(counts.get(null)!) });
    return { colors: new Map(nodes.map(([i, v]) => [i, v === null ? EMPTY : paint(v)])), legend };
  }, [scene, key, values, revisions, config, label, look, locale, t, w]);
}
