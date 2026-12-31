// Gerade so viel Rechnen mit Matrizen, wie der Viewer braucht. Matrizen liegen spaltenweise, wie WebGL sie erwartet.
export type Vec3 = [number, number, number];
export type Mat4 = Float32Array;

export const sub = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const add = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const scale = (a: Readonly<Vec3>, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const length = (a: Readonly<Vec3>): number => Math.hypot(a[0], a[1], a[2]);
export const normalize = (a: Readonly<Vec3>): Vec3 => { const l = length(a); return l > 0 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 1]; };

export function perspective(out: Mat4, fovDegrees: number, aspect: number, near: number, far: number): Mat4 {
  const f = 1 / Math.tan(fovDegrees * Math.PI / 360), d = 1 / (near - far);
  out.fill(0); out[0] = f / aspect; out[5] = f; out[10] = (far + near) * d; out[11] = -1; out[14] = 2 * far * near * d;
  return out;
}
export function lookAt(out: Mat4, eye: Readonly<Vec3>, target: Readonly<Vec3>, up: Readonly<Vec3>): Mat4 {
  const z = normalize(sub(eye, target));
  let x = cross(up, z);
  if (length(x) < 1e-9) x = cross(Math.abs(z[2]) < 0.9 ? [0, 0, 1] : [0, 1, 0], z);
  x = normalize(x);
  const y = cross(z, x);
  out[0] = x[0]; out[1] = y[0]; out[2] = z[0]; out[3] = 0; out[4] = x[1]; out[5] = y[1]; out[6] = z[1]; out[7] = 0; out[8] = x[2]; out[9] = y[2]; out[10] = z[2]; out[11] = 0;
  out[12] = -dot(x, eye); out[13] = -dot(y, eye); out[14] = -dot(z, eye); out[15] = 1;
  return out;
}
export function multiply(out: Mat4, a: Readonly<Mat4>, b: Readonly<Mat4>): Mat4 {
  const r = out === a || out === b ? new Float32Array(16) : out;
  for (let c = 0; c < 4; c++) for (let i = 0; i < 4; i++) r[c * 4 + i] = a[i]! * b[c * 4]! + a[4 + i]! * b[c * 4 + 1]! + a[8 + i]! * b[c * 4 + 2]! + a[12 + i]! * b[c * 4 + 3]!;
  if (r !== out) out.set(r);
  return out;
}
