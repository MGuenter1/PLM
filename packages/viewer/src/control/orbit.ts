// Kamera um das Modell führen: drehen, verschieben, zoomen, einpassen. Z zeigt nach oben. Reine Rechnung, ohne Browser.
import { add, dot, normalize, scale, sub, type Vec3 } from '../engine/math.ts';
import type { Eye } from '../engine/engine.ts';

export interface Pose { yaw: number; pitch: number; distance: number; target: Vec3 }
export interface Basis { right: Vec3; up: Vec3; back: Vec3 }
export const FOV = 30, HALF_PI = Math.PI / 2;
/** Blick von vorn links oben, wie in den Zielbildern */
export const HOME: Readonly<Pick<Pose, 'yaw' | 'pitch'>> = { yaw: Math.atan2(-0.82, -0.66), pitch: Math.asin(0.52 / Math.hypot(0.66, 0.82, 0.52)) };

export function basisOf({ yaw, pitch }: Pick<Pose, 'yaw' | 'pitch'>): Basis {
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  return { right: [-sy, cy, 0], up: [-sp * cy, -sp * sy, cp], back: [cp * cy, cp * sy, sp] };
}

export class Orbit {
  pose: Pose = { ...HOME, distance: 1, target: [0, 0, 0] };
  fov = FOV;
  /** Größe des Modells: begrenzt, wie nah und wie weit die Kamera darf. */
  center: Vec3 = [0, 0, 0]; radius = 1;
  /** Bildgröße in CSS-Bildpunkten */
  width = 1; height = 1;
  #flight: { from: Pose; to: Pose; start: number; ms: number } | null = null;
  #spin: [number, number] = [0, 0]; #pivot: Vec3 = [0, 0, 0]; #zoom = 0; #focus: Vec3 | null = null;

  get eye(): Eye { const { back, up } = basisOf(this.pose), t = this.pose.target; return { position: add(t, scale(back, this.pose.distance)), target: [...t], up, fov: this.fov }; }
  get moving(): boolean { return this.#flight !== null || this.#zoom !== 0 || this.#spin[0] !== 0 || this.#spin[1] !== 0; }
  /** Bildpunkte je mm in 1 mm Entfernung */
  get pixels(): number { return this.height / 2 / Math.tan(this.fov * Math.PI / 360); }

  /** Übernimmt eine beliebige Kamera. Eine Schräglage wird aufgerichtet. */
  poseOf(eye: Eye): Pose {
    const d = sub(eye.position, eye.target), distance = Math.hypot(...d) || 1, b = normalize(d), pitch = Math.asin(Math.max(-1, Math.min(1, b[2])));
    // Senkrecht von oben oder unten bestimmt die Oberkante des Bildes die Drehung.
    const steep = Math.hypot(b[0], b[1]) < 1e-4, yaw = steep ? (b[2] > 0 ? Math.atan2(-eye.up[1], -eye.up[0]) : Math.atan2(eye.up[1], eye.up[0])) : Math.atan2(b[1], b[0]);
    return { yaw, pitch, distance, target: [...eye.target] };
  }
  set(pose: Pose): void { this.stop(); this.pose = { ...pose, target: [...pose.target] }; }
  stop(): void { this.#flight = null; this.#spin = [0, 0]; this.#zoom = 0; }
  /** Fliegt in "ms" zur neuen Stellung, auf dem kürzeren Weg herum. */
  fly(to: Pose, now: number, ms = 350): void {
    this.stop();
    const turn = 2 * Math.PI, d = to.yaw - this.pose.yaw;
    this.#flight = { from: this.pose, to: { ...to, yaw: this.pose.yaw + d - turn * Math.round(d / turn), target: [...to.target] }, start: now, ms };
  }

  /** Punkt unter dem Zeiger in der Ebene durch das Ziel */
  onPlane(x: number, y: number): Vec3 {
    const { right, up } = basisOf(this.pose), k = this.pose.distance / this.pixels;
    return add(this.pose.target, add(scale(right, (x - this.width / 2) * k), scale(up, (this.height / 2 - y) * k)));
  }
  /** Sehstrahl durch einen Punkt des Bildes */
  ray(x: number, y: number): { origin: Vec3; direction: Vec3 } { const origin = this.eye.position; return { origin, direction: normalize(sub(this.onPlane(x, y), origin)) }; }
  /** Ort im Bild, Tiefe entlang der Blickrichtung */
  project(p: Readonly<Vec3>): { x: number; y: number; depth: number } {
    const { right, up, back } = basisOf(this.pose), d = sub(p, this.eye.position), depth = -dot(d, back), k = this.pixels / Math.max(depth, 1e-9);
    return { x: this.width / 2 + dot(d, right) * k, y: this.height / 2 - dot(d, up) * k, depth };
  }

  /** Dreht um "pivot": Dieser Punkt bleibt im Bild an seiner Stelle. */
  rotate(dYaw: number, dPitch: number, pivot: Readonly<Vec3> = this.pose.target): void {
    this.#flight = null;
    const p = this.pose, old = basisOf(p), next = { yaw: p.yaw + dYaw, pitch: Math.max(-HALF_PI, Math.min(HALF_PI, p.pitch + dPitch)) }, b = basisOf(next), d = sub(add(p.target, scale(old.back, p.distance)), pivot);
    const x = dot(d, old.right), y = dot(d, old.up), z = dot(d, old.back), position = add(pivot, add(add(scale(b.right, x), scale(b.up, y)), scale(b.back, z)));
    this.pose = { ...next, distance: p.distance, target: sub(position, scale(b.back, p.distance)) };
  }
  /** Zieht das Modell um dx und dy Bildpunkte. "depth" ist die Entfernung der Stelle, die am Zeiger haften soll. */
  pan(dx: number, dy: number, depth = this.pose.distance): void {
    this.#flight = null;
    const { right, up } = basisOf(this.pose), k = depth / this.pixels;
    this.pose = { ...this.pose, target: add(this.pose.target, add(scale(right, -dx * k), scale(up, dy * k))) };
  }
  /** Zoomt so, dass "focus" im Bild stehen bleibt. "factor" unter 1 geht näher heran. */
  zoom(factor: number, focus: Readonly<Vec3> = this.pose.target): void {
    this.#flight = null;
    const p = this.pose, near = this.radius * 0.004, far = this.radius * 40, distance = Math.max(near, Math.min(far, p.distance * factor)), f = distance / p.distance;
    if (f === 1) return;
    const position = this.eye.position, moved = add(focus, scale(sub(position, focus), f));
    this.pose = { ...p, distance, target: sub(moved, scale(basisOf(p).back, distance)) };
  }
  /** Rollt weich zum gewünschten Zoom. */
  wheel(amount: number, focus: Vec3): void { this.#flight = null; this.#zoom += amount; this.#focus = focus; }
  /** Kurzes Nachlaufen nach dem Loslassen, in Bogenmaß je ms */
  spin(yaw: number, pitch: number, pivot: Vec3): void { this.#spin = [yaw, pitch]; this.#pivot = pivot; }

  /** Rechnet Flug, Nachlauf und Zoom weiter. Liefert true, solange sich etwas bewegt. */
  step(now: number, delta: number): boolean {
    if (this.#flight) {
      const { from, to, start, ms } = this.#flight, t = ms > 0 ? Math.min(1, Math.max(0, (now - start) / ms)) : 1, k = t * t * (3 - 2 * t), mix = (a: number, b: number): number => a + (b - a) * k;
      this.pose = { yaw: mix(from.yaw, to.yaw), pitch: mix(from.pitch, to.pitch), distance: Math.exp(mix(Math.log(from.distance), Math.log(to.distance))), target: [mix(from.target[0], to.target[0]), mix(from.target[1], to.target[1]), mix(from.target[2], to.target[2])] };
      if (t < 1) return true;
      this.#flight = null; this.pose = { ...to, target: [...to.target] }; return true;
    }
    const dt = Math.min(delta, 50); let busy = false;
    if (this.#zoom !== 0) {
      const part = Math.abs(this.#zoom) < 0.002 ? this.#zoom : this.#zoom * (1 - Math.exp(-dt / 45));
      this.zoom(Math.exp(part), this.#focus ?? this.pose.target); this.#zoom -= part; busy = true;
    }
    if (this.#spin[0] !== 0 || this.#spin[1] !== 0) {
      this.rotate(this.#spin[0] * dt, this.#spin[1] * dt, this.#pivot);
      const k = Math.exp(-dt / 70); this.#spin = [this.#spin[0] * k, this.#spin[1] * k]; busy = true;
      if (Math.hypot(...this.#spin) < 2e-5) this.#spin = [0, 0];
    }
    return busy;
  }

  /** Stellung, aus der ein Quader das Bild gut ausfüllt. */
  fitting(lo: Readonly<Vec3>, hi: Readonly<Vec3>, angles: Pick<Pose, 'yaw' | 'pitch'> = this.pose, margin = 1.12): Pose {
    const b = basisOf(angles), center = scale(add(lo, hi), 0.5), ty = Math.tan(this.fov * Math.PI / 360) / margin, tx = ty * this.width / this.height; let distance = 0;
    for (let k = 0; k < 8; k++) {
      const c = sub([k & 1 ? hi[0] : lo[0], k & 2 ? hi[1] : lo[1], k & 4 ? hi[2] : lo[2]], center), z = dot(c, b.back);
      distance = Math.max(distance, z + Math.abs(dot(c, b.right)) / tx, z + Math.abs(dot(c, b.up)) / ty);
    }
    return { yaw: angles.yaw, pitch: angles.pitch, distance: Math.max(distance, this.radius * 0.01, 1e-3), target: center };
  }
}
