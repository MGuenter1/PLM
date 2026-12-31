// Dünne Hülle für React: legt die Zeichenfläche an und gibt den Viewer heraus. In apps/web erst beim Öffnen nachladen (lazy).
import type { Viewer } from '@plm/core/runtime';
import { useEffect, useRef, type ReactElement } from 'react';
import { createViewer } from './viewer.ts';

export interface ViewerCanvasProps { theme: 'light' | 'dark'; label: string; /** bekommt den fertigen Viewer. Was es zurückgibt, läuft beim Schließen. */ onReady(viewer: Viewer): void | (() => void); /** 3D ist hier nicht möglich, zum Beispiel ohne WebGL 2 */ onError?(error: Error): void }
export default function ViewerCanvas({ theme, label, onReady, onError }: ViewerCanvasProps): ReactElement {
  const host = useRef<HTMLDivElement>(null), viewer = useRef<Viewer | null>(null), latest = useRef({ theme, onReady, onError });
  useEffect(() => { latest.current = { theme, onReady, onError }; });
  useEffect(() => {
    // Eigene Zeichenfläche je Aufbau: Nach dem Schließen gibt der Browser den Grafikspeicher frei.
    const canvas = document.createElement('canvas'); canvas.setAttribute('aria-label', label); canvas.style.cssText = 'display:block;width:100%;height:100%'; host.current!.append(canvas);
    let done: void | (() => void);
    try { viewer.current = createViewer(canvas, { theme: latest.current.theme }); done = latest.current.onReady(viewer.current); } catch (e) { latest.current.onError?.(e as Error); }
    return () => { done?.(); viewer.current?.dispose(); viewer.current = null; canvas.remove(); };
  }, []);
  useEffect(() => { viewer.current?.setTheme(theme); }, [theme]);
  useEffect(() => { host.current?.querySelector('canvas')?.setAttribute('aria-label', label); }, [label]);
  return <div ref={host} style={{ position: 'relative', width: '100%', height: '100%' }} />;
}
