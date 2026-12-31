// Maus, Finger und Tastatur. Links ziehen dreht, rechts oder mit Umschalttaste verschiebt, das Rad zoomt zum Zeiger. Ein Klick wählt.
import type { Vec3 } from '../engine/math.ts';
import { basisOf, type Orbit } from './orbit.ts';
import { dot, sub } from '../engine/math.ts';

export interface Actions {
  /** Punkt des Modells unter dem Zeiger, falls dort etwas ist */
  hit(x: number, y: number): Vec3 | null;
  click(x: number, y: number, add: boolean): void;
  double(x: number, y: number): void;
  hover(x: number, y: number): void;
  leave(): void;
  /** Taste, die nicht die Kamera betrifft. Liefert true, wenn sie etwas bewirkt hat. */
  key(key: string): boolean;
  /** Die Kamera hat sich bewegt oder bewegt sich gleich. */
  moved(): void;
}
const THRESHOLD = 4, TURN = 0.0075;

export function attachInput(canvas: HTMLCanvasElement, orbit: Orbit, on: Actions): () => void {
  const stop = new AbortController(), signal = stop.signal, fingers = new Map<number, { x: number; y: number }>();
  let mode: 'none' | 'turn' | 'pan' | 'pinch' = 'none', start = { x: 0, y: 0 }, dragged = false, grabbed: Vec3 | null = null, depth = 1, speed: [number, number] = [0, 0], last = 0, clicked = { x: 0, y: 0, at: -1e9 }, spread = 0, middle = { x: 0, y: 0 };
  const calm = (): boolean => matchMedia('(prefers-reduced-motion: reduce)').matches;
  const where = (e: MouseEvent): { x: number; y: number } => { const r = canvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const grab = (x: number, y: number): void => { grabbed = on.hit(x, y); depth = grabbed ? Math.max(1e-6, dot(sub(orbit.eye.position, grabbed), basisOf(orbit.pose).back)) : orbit.pose.distance; };
  const pinch = (): void => { const [a, b] = [...fingers.values()] as [{ x: number; y: number }, { x: number; y: number }]; spread = Math.hypot(a.x - b.x, a.y - b.y); middle = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };

  canvas.addEventListener('pointerdown', e => {
    if (e.button > 2) return;
    const p = where(e); fingers.set(e.pointerId, p); canvas.setPointerCapture(e.pointerId); canvas.focus({ preventScroll: true }); orbit.stop();
    if (fingers.size === 2) { mode = 'pinch'; dragged = true; pinch(); grab(middle.x, middle.y); return; }
    if (fingers.size > 2) return;
    mode = e.button === 0 && !e.shiftKey ? 'turn' : 'pan'; start = p; dragged = false; speed = [0, 0]; last = e.timeStamp;
  }, { signal });
  canvas.addEventListener('pointermove', e => {
    const p = where(e), before = fingers.get(e.pointerId);
    if (!before) { if (e.pointerType !== 'touch') on.hover(p.x, p.y); return; }
    if (mode === 'pinch' && fingers.size === 2) {
      const s = spread, m = middle; fingers.set(e.pointerId, p); pinch();
      orbit.pan(middle.x - m.x, middle.y - m.y, depth); if (spread > 1 && s > 1) { const f = s / spread; orbit.zoom(f, focusAt(middle.x, middle.y)); depth *= f; }
      on.moved(); return;
    }
    if (!dragged) { if (Math.hypot(p.x - start.x, p.y - start.y) < THRESHOLD) return; dragged = true; canvas.style.cursor = 'grabbing'; grab(start.x, start.y); }
    const dx = p.x - before.x, dy = p.y - before.y, dt = Math.max(1, e.timeStamp - last); fingers.set(e.pointerId, p); last = e.timeStamp;
    if (mode === 'turn') { const k = Math.exp(-dt / 40); speed = [speed[0] * k - dx * TURN / dt * (1 - k), speed[1] * k + dy * TURN / dt * (1 - k)]; orbit.rotate(-dx * TURN, dy * TURN, grabbed ?? orbit.center); }
    else if (mode === 'pan') orbit.pan(dx, dy, depth);
    on.moved();
  }, { signal });
  const focusAt = (x: number, y: number): Vec3 => { const { origin, direction } = orbit.ray(x, y), { back } = basisOf(orbit.pose), k = depth / Math.max(1e-6, -dot(direction, back)); return [origin[0] + direction[0] * k, origin[1] + direction[1] * k, origin[2] + direction[2] * k]; };
  const up = (e: PointerEvent): void => {
    if (!fingers.delete(e.pointerId)) return;
    canvas.style.cursor = '';
    if (mode === 'pinch') { if (fingers.size === 1) { mode = 'turn'; const p = [...fingers.values()][0]!; start = p; grab(p.x, p.y); } else if (!fingers.size) mode = 'none'; return; }
    if (!dragged && e.type === 'pointerup') {
      const p = where(e), again = e.timeStamp - clicked.at < 350 && Math.hypot(p.x - clicked.x, p.y - clicked.y) < 6;
      if (e.button === 0) { if (again) { clicked.at = -1e9; on.double(p.x, p.y); } else { clicked = { ...p, at: e.timeStamp }; on.click(p.x, p.y, e.ctrlKey || e.metaKey || e.shiftKey); } }
    } else if (mode === 'turn' && e.timeStamp - last < 40 && Math.hypot(...speed) > 4e-4 && !calm()) { orbit.spin(speed[0], speed[1], grabbed ?? orbit.center); on.moved(); }
    mode = 'none';
  };
  canvas.addEventListener('pointerup', up, { signal }); canvas.addEventListener('pointercancel', up, { signal });
  canvas.addEventListener('pointerleave', e => { if (!fingers.has(e.pointerId)) on.leave(); }, { signal });
  canvas.addEventListener('contextmenu', e => e.preventDefault(), { signal });
  let wheelAt = -1e9, focus: Vec3 = [0, 0, 0];
  canvas.addEventListener('wheel', e => {
    e.preventDefault();
    const p = where(e), lines = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1, amount = Math.max(-0.6, Math.min(0.6, e.deltaY * lines * (e.ctrlKey ? 0.01 : 0.0016)));
    // Solange das Rad rollt, bleibt der einmal gefundene Punkt das Ziel.
    if (e.timeStamp - wheelAt > 250) focus = on.hit(p.x, p.y) ?? orbit.onPlane(p.x, p.y);
    wheelAt = e.timeStamp;
    if (calm()) orbit.zoom(Math.exp(amount), focus); else orbit.wheel(amount, focus);
    on.moved();
  }, { signal, passive: false });
  canvas.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const step = 0.09, arrow = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (arrow) { if (e.shiftKey) orbit.pan(-arrow[0]! * 40, -arrow[1]! * 40); else orbit.rotate(arrow[0]! * step, -arrow[1]! * step); }
    else if (e.key === '+' || e.key === '=') orbit.zoom(1 / 1.2);
    else if (e.key === '-') orbit.zoom(1.2);
    else { if (on.key(e.key)) e.preventDefault(); return; }
    e.preventDefault(); on.moved();
  }, { signal });
  return () => stop.abort();
}
