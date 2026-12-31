// Erste Bausteine der Oberfläche. AP2 ersetzt und ergänzt sie im Design-System.
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from 'react';

const ICONS = {
  find: 'M7 2.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9zM10.5 10.5 14 14', warn: 'M8 2 14.5 13.5h-13zM8 6.5v3.2M8 11.6v.1', close: 'M4 4l8 8M12 4l-8 8', open: 'M6 3.5 10.5 8 6 12.5', file: 'M4 1.5h5l3 3v10H4zM9 1.5v3h3', upload: 'M8 11V3M4.8 6 8 2.8 11.2 6M2.5 13.5h11', cube: 'M8 1.8 14 5v6l-6 3.2L2 11V5zM2 5l6 3.2L14 5M8 8.2v6', user: 'M8 2.5a2.8 2.8 0 1 0 0 5.6 2.8 2.8 0 0 0 0-5.6zM2.5 14c.6-2.8 2.7-4.2 5.5-4.2s4.9 1.4 5.5 4.2', folder: 'M1.8 4h4.4l1.4 1.6h6.6v7H1.8z', check: 'm3 8.5 3.2 3.2L13 5',
} as const;
export type IconName = keyof typeof ICONS;
export const Icon = ({ name }: { name: IconName }) => <svg className="icon" viewBox="0 0 16 16" aria-hidden="true"><path d={ICONS[name]} /></svg>;

export function Button({ kind, small, className = '', ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: 'main' | 'plain'; small?: boolean }) {
  return <button type="button" className={`button ${kind ?? ''} ${small ? 'small' : ''} ${className}`} {...rest} />;
}
export const State = ({ state, children }: { state: string; children: ReactNode }) => <span className={`state ${state}`}>{children}</span>;
export const Loading = ({ children }: { children: ReactNode }) => <div className="loading" role="status">{children}</div>;
export const Empty = ({ title, children }: { title: string; children?: ReactNode }) => <div className="empty"><strong>{title}</strong>{children}</div>;
export const Notice = ({ kind, children }: { kind?: 'bad' | 'calm'; children: ReactNode }) => <div className={`notice ${kind ?? ''}`} role={kind === 'bad' ? 'alert' : undefined}>{kind !== 'calm' && <Icon name="warn" />}<span>{children}</span></div>;
export const Meter = ({ share, label }: { share: number; label: string }) => <div className="meter" role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(share * 100)}><i style={{ width: `${share * 100}%` }} /></div>;

/** Zeichnet nur die sichtbaren Zeilen. Alle Zeilen sind gleich hoch. */
export function VirtualRows({ count, height, label, head, onRange, children }: { count: number; height: number; label: string; head?: ReactNode; onRange?: (from: number, to: number) => void; children: (index: number) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null), [range, setRange] = useState<[number, number]>([0, 40]);
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => { const from = Math.max(0, Math.floor(el.scrollTop / height) - 8), to = Math.min(count, Math.ceil((el.scrollTop + el.clientHeight) / height) + 8); setRange(old => old[0] === from && old[1] === to ? old : [from, to]); };
    measure();
    const size = new ResizeObserver(measure);
    size.observe(el);
    el.addEventListener('scroll', measure, { passive: true });
    return () => { size.disconnect(); el.removeEventListener('scroll', measure); };
  }, [count, height]);
  const [from, to] = range;
  useEffect(() => { onRange?.(from, to); }, [from, to, onRange]);
  return (
    <div className="rows grow" ref={box} role="table" aria-label={label} aria-rowcount={count} tabIndex={0}>
      {head}
      <div style={{ height: count * height }}>{Array.from({ length: Math.max(0, Math.min(to, count) - from) }, (_, i) => <div key={from + i} role="row" aria-rowindex={from + i + 1} style={{ position: 'absolute', top: (from + i) * height, left: 0, right: 0, height }}>{children(from + i)}</div>)}</div>
    </div>
  );
}
