// Zeichnet nur, was im Fenster zu sehen ist. Grundlage für Tabelle, Baum und lange Auswahllisten.
import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import { TALLEST, windowAt } from './window.ts';

export interface Window_ { from: number; to: number; /** Höhe der Rollfläche */ height: number; /** Lage der Zeile in der Rollfläche */ top(index: number): number }

export function useVirtual(box: RefObject<HTMLElement | null>, count: number, row: number, { head = 0, extra = 6 }: { /** Höhe der festen Kopfzeile */ head?: number; extra?: number } = {}): Window_ & { reveal(index: number): void } {
  const [range, setRange] = useState({ from: 0, to: Math.min(count, 40), shift: 0 }), ratio = useRef(1);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const measure = () => {
      const w = windowAt(el.scrollTop, el.clientHeight - head, count, row, extra), shift = w.ratio === 1 ? 0 : el.scrollTop * (1 - w.ratio);
      ratio.current = w.ratio;
      setRange(old => old.from === w.from && old.to === w.to && old.shift === shift ? old : { from: w.from, to: w.to, shift });
    };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    // Noch vor dem nächsten Bild zeichnen, sonst bleibt die Fläche nach einem weiten Sprung kurz leer
    const scrolled = () => flushSync(measure);
    el.addEventListener('scroll', scrolled, { passive: true });
    return () => { size.disconnect(); el.removeEventListener('scroll', scrolled); };
  }, [box, count, row, head, extra]);
  const reveal = useCallback((index: number) => {
    const el = box.current;
    if (!el) return;
    const view = el.clientHeight - head, start = el.scrollTop * ratio.current, top = index * row;
    if (top < start) el.scrollTop = top / ratio.current; else if (top + row > start + view) el.scrollTop = (top + row - view) / ratio.current;
  }, [box, row, head]);
  return { from: Math.min(range.from, count), to: Math.min(range.to, count), height: Math.min(TALLEST, count * row), top: i => i * row + range.shift, reveal };
}
