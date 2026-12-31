// Zwei oder drei Spalten mit verschiebbaren Grenzen. Die Breiten merkt sich der Browser je Ansicht.
import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';
import { useTexts } from './texts.ts';

export interface Side { label: string; size: number; min?: number; max?: number; content: ReactNode }
const load = (id: string): Record<string, number> => { try { const o = JSON.parse(localStorage.getItem(`plm-split-${id}`) ?? '{}') as unknown; return typeof o === 'object' && o !== null ? o as Record<string, number> : {}; } catch { return {}; } };
const save = (id: string, sizes: Record<string, number>) => { try { localStorage.setItem(`plm-split-${id}`, JSON.stringify(sizes)); } catch { /* geht auch ohne */ } };

export function Split({ id, left, right, children }: { /** Name, unter dem die Breiten gemerkt werden */ id: string; left?: Side; right?: Side; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [sizes, setSizes] = useState(() => load(id));
  useEffect(() => { if (Object.keys(sizes).length) save(id, sizes); }, [id, sizes]);
  const of = (key: 'left' | 'right', side: Side) => { const n = sizes[key]; return clamp(typeof n === 'number' && Number.isFinite(n) ? n : side.size, side); };
  const live = useCallback((key: string, px: number) => box.current?.style.setProperty(`--${key}`, `${px}px`), []), commit = (key: string, px: number) => setSizes(old => ({ ...old, [key]: Math.round(px) }));
  const pane = (side: Side) => <aside className="pane" aria-label={side.label}>{side.content}</aside>, bar = (key: 'left' | 'right', side: Side) => <Bar side={side} at={of(key, side)} grow={key === 'left' ? 1 : -1} live={px => live(key, px)} commit={px => commit(key, px)} />;
  return <div className="panes" ref={box} style={{ ...(left && { '--left': `${of('left', left)}px` }), ...(right && { '--right': `${of('right', right)}px` }), gridTemplateColumns: `${left ? 'var(--left) 0 ' : ''}minmax(0, 1fr)${right ? ' 0 var(--right)' : ''}` } as CSSProperties}>
    {left && <>{pane(left)}{bar('left', left)}</>}<div className="pane main">{children}</div>{right && <>{bar('right', right)}{pane(right)}</>}
  </div>;
}
const clamp = (px: number, { min = 200, max = 640 }: Side) => Math.max(min, Math.min(max, px));

function Bar({ side, at, grow, live, commit }: { side: Side; at: number; grow: 1 | -1; live: (px: number) => void; commit: (px: number) => void }) {
  const t = useTexts(), drag = useRef<{ x: number; px: number } | null>(null);
  const move = (e: PointerEvent) => { const d = drag.current; if (d) { d.px = clamp(at + (e.clientX - d.x) * grow, side); live(d.px); } }, end = () => { const d = drag.current; drag.current = null; if (d && d.px !== at) commit(d.px); };
  const keys = (e: KeyboardEvent) => { const step = e.shiftKey ? 64 : 16, next = e.key === 'ArrowRight' ? at + step * grow : e.key === 'ArrowLeft' ? at - step * grow : e.key === 'Home' ? side.min ?? 200 : e.key === 'End' ? side.max ?? 640 : e.key === 'Enter' ? side.size : null; if (next !== null) { e.preventDefault(); commit(clamp(next, side)); } };
  return <div className="panebar" role="separator" aria-orientation="vertical" aria-label={t('resize', { name: side.label })} aria-valuenow={Math.round(at)} aria-valuemin={side.min ?? 200} aria-valuemax={side.max ?? 640} tabIndex={0} onKeyDown={keys} onDoubleClick={() => commit(side.size)} onPointerDown={e => { if (e.button) return; e.preventDefault(); e.currentTarget.setPointerCapture(e.pointerId); drag.current = { x: e.clientX, px: at }; }} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />;
}
