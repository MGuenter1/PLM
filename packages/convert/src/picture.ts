// Vorschaubilder ohne Grafikkarte und ohne Browser: Dreiecke mit Tiefenspeicher zeichnen, als PNG mit durchsichtigem Grund speichern.
import { zlibSync } from 'fflate';

export interface Drawn { positions: ArrayLike<number>; normals: ArrayLike<number> | null; indices: ArrayLike<number>; /** Streckenenden */ lines?: ArrayLike<number> | undefined; linePositions?: ArrayLike<number> | undefined; color: string; /** 12 Zahlen zeilenweise, leer = unverändert */ matrix?: readonly number[] | undefined; /** offene Flächen von beiden Seiten zeigen */ open?: boolean }
type Vec = [number, number, number];
const unit = ([x, y, z]: Vec): Vec => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const NEUTRAL = '#a7adb5';

/** Blick von vorn rechts oben, Z zeigt nach oben. Gezeichnet wird dreifach je Richtung und dann gemittelt. */
export function picture(items: readonly Drawn[], width = 320, height = 240): Uint8Array {
  const over = 3, W = width * over, H = height * over, toEye = unit([.62, -.62, .48]), right = unit(cross([0, 0, 1], toEye)), up = cross(toEye, right);
  const project = (P: ArrayLike<number>, m: readonly number[] | undefined) => {
    const n = P.length / 3, out = new Float32Array(n * 3), axes = [right, up, toEye].map(a => m ? [a[0] * m[0]! + a[1] * m[4]! + a[2] * m[8]!, a[0] * m[1]! + a[1] * m[5]! + a[2] * m[9]!, a[0] * m[2]! + a[1] * m[6]! + a[2] * m[10]!, a[0] * m[3]! + a[1] * m[7]! + a[2] * m[11]!] : [...a, 0]) as [number, number, number, number][];
    for (let i = 0; i < n; i++) { const x = P[i * 3]!, y = P[i * 3 + 1]!, z = P[i * 3 + 2]!; for (let k = 0; k < 3; k++) { const a = axes[k]!; out[i * 3 + k] = a[0] * x + a[1] * y + a[2] * z + a[3]; } }
    return out;
  };
  const eyes = items.map(item => project(item.positions, item.matrix));
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [n, item] of items.entries()) { const e = eyes[n]!; for (let k = 0; k < item.indices.length; k++) { const i = item.indices[k]! * 3, u = e[i]!, v = e[i + 1]!; if (u < u0) u0 = u; if (u > u1) u1 = u; if (v < v0) v0 = v; if (v > v1) v1 = v; } }
  const scale = Math.min(W / Math.max(1e-9, u1 - u0), H / Math.max(1e-9, v1 - v0)) * .88, cu = W / 2 - (u0 + u1) / 2 * scale, cv = H / 2 + (v0 + v1) / 2 * scale;
  const depth = new Float32Array(W * H).fill(-Infinity), light = new Float32Array(W * H), owner = new Int32Array(W * H), sun = unit([.25, -.75, .9]), fill = unit([.9, .4, .25]), half = unit([sun[0] + toEye[0], sun[1] + toEye[1], sun[2] + toEye[2]]), near = (u1 - u0 + v1 - v0) * .004;
  const shadeOf = (x: number, y: number, z: number) => .34 + .16 * (z * .5 + .5) + .46 * Math.max(0, x * sun[0] + y * sun[1] + z * sun[2]) + .16 * Math.max(0, x * fill[0] + y * fill[1] + z * fill[2]) + .3 * Math.max(0, x * half[0] + y * half[1] + z * half[2]) ** 40;

  for (const [n, item] of items.entries()) {
    const e = eyes[n]!, I = item.indices, N = item.normals, m = item.matrix, count = e.length / 3, shade = new Float32Array(count), back = item.open ? new Float32Array(count) : null;
    if (N) for (let i = 0; i < count; i++) {
      let x = N[i * 3]!, y = N[i * 3 + 1]!, z = N[i * 3 + 2]!;
      if (m) [x, y, z] = [m[0]! * x + m[1]! * y + m[2]! * z, m[4]! * x + m[5]! * y + m[6]! * z, m[8]! * x + m[9]! * y + m[10]! * z];
      shade[i] = shadeOf(x, y, z); if (back) back[i] = shadeOf(-x, -y, -z);
    } else shade.fill(.8);
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t]!, b = I[t + 1]!, c = I[t + 2]!, ax = e[a * 3]! * scale + cu, ay = cv - e[a * 3 + 1]! * scale, bx = e[b * 3]! * scale + cu, by = cv - e[b * 3 + 1]! * scale, cx = e[c * 3]! * scale + cu, cy = cv - e[c * 3 + 1]! * scale, area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      if (area === 0 || (area > 0 && !item.open)) continue;   // Rückseite
      const s = area > 0 && back ? back : shade, za = e[a * 3 + 2]!, zb = e[b * 3 + 2]!, zc = e[c * 3 + 2]!;
      const x0 = Math.max(0, Math.floor(Math.min(ax, bx, cx))), x1 = Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx))), y1 = Math.min(H - 1, Math.ceil(Math.max(ay, by, cy)));
      for (let py = Math.max(0, Math.floor(Math.min(ay, by, cy))); py <= y1; py++) for (let px = x0; px <= x1; px++) {
        const wa = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area, wb = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area, wc = 1 - wa - wb;
        if (wa < 0 || wb < 0 || wc < 0) continue;
        const z = wa * za + wb * zb + wc * zc, k = py * W + px;
        if (z > depth[k]!) { depth[k] = z; light[k] = wa * s[a]! + wb * s[b]! + wc * s[c]!; owner[k] = n; }
      }
    }
  }
  for (const [n, item] of items.entries()) {
    if (!item.lines?.length) continue;
    const e = item.linePositions ? project(item.linePositions, item.matrix) : eyes[n]!;
    for (let i = 0; i + 1 < item.lines.length; i += 2) {
      const a = item.lines[i]! * 3, b = item.lines[i + 1]! * 3, ax = e[a]! * scale + cu, ay = cv - e[a + 1]! * scale, bx = e[b]! * scale + cu, by = cv - e[b + 1]! * scale, steps = Math.min(4096, Math.ceil(Math.max(Math.abs(bx - ax), Math.abs(by - ay), 1)));
      for (let s = 0; s <= steps; s++) {
        const f = s / steps, z = e[a + 2]! + (e[b + 2]! - e[a + 2]!) * f, x = Math.round(ax + (bx - ax) * f), y = Math.round(ay + (by - ay) * f);
        for (let q = 0; q < 4; q++) { const px = x + (q & 1), py = y + (q >> 1), k = py * W + px; if (px >= 0 && py >= 0 && px < W && py < H && depth[k]! > -Infinity && z > depth[k]! - near) light[k] = Math.min(light[k]!, .16); }
      }
    }
  }
  const colors = items.map(i => [1, 3, 5].map(at => parseInt(i.color.slice(at, at + 2), 16) || 0) as Vec), raw = new Uint8Array((width * 4 + 1) * height);
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    let hit = 0, r = 0, g = 0, b = 0;
    for (let oy = 0; oy < over; oy++) for (let ox = 0; ox < over; ox++) { const k = (py * over + oy) * W + px * over + ox; if (depth[k] === -Infinity) continue; const l = light[k]!, gloss = Math.max(0, l - 1) * 200, m = Math.min(1, l), c = colors[owner[k]!]!; hit++; r += Math.min(255, c[0] * m + gloss); g += Math.min(255, c[1] * m + gloss); b += Math.min(255, c[2] * m + gloss); }
    if (hit) raw.set([r / hit, g / hit, b / hit, hit * 255 / over / over], py * (width * 4 + 1) + 1 + px * 4);
  }
  return png(raw, width, height);
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
function png(raw: Uint8Array, width: number, height: number): Uint8Array {
  // Jede Zeile als Unterschied zur Zeile darüber, das packt weiche Verläufe deutlich kleiner
  const line = width * 4 + 1, rows = new Uint8Array(raw.length);
  for (let y = 0; y < height; y++) { rows[y * line] = 2; for (let i = 1; i < line; i++) rows[y * line + i] = raw[y * line + i]! - (y ? raw[(y - 1) * line + i]! : 0); }
  const chunks: Uint8Array[] = [Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10)];
  const chunk = (type: string, data: Uint8Array) => { const out = new Uint8Array(data.length + 12), view = new DataView(out.buffer); view.setUint32(0, data.length); for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i); out.set(data, 8); let c = 0xffffffff; for (let i = 4; i < data.length + 8; i++) c = CRC[(c ^ out[i]!) & 255]! ^ (c >>> 8); view.setUint32(data.length + 8, (c ^ 0xffffffff) >>> 0); chunks.push(out); };
  const head = new Uint8Array(13), view = new DataView(head.buffer); view.setUint32(0, width); view.setUint32(4, height); head.set([8, 6, 0, 0, 0], 8);
  chunk('IHDR', head); chunk('IDAT', zlibSync(rows, { level: 7 })); chunk('IEND', new Uint8Array());
  const out = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0)); let at = 0; for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}
