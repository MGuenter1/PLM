// Kleine Vorschaubilder ohne Grafikkarte und ohne Browser: Dreiecke mit Tiefenspeicher zeichnen, als PNG mit durchsichtigem Grund speichern.
import { deflateSync } from 'node:zlib';

export interface Solid { positions: ArrayLike<number>; normals: ArrayLike<number>; indices: ArrayLike<number>; lines: number[][] }
type Vec = [number, number, number];
const unit = ([x, y, z]: Vec): Vec => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Blick von vorn rechts oben, Z zeigt nach oben. Gezeichnet wird vierfach je Richtung und dann gemittelt. */
export function picture({ positions: P, normals: N, indices: I, lines }: Solid, color: string, width = 320, height = 240, view: Vec = [.62, -.62, .48]): Uint8Array {
  const over = 4, W = width * over, H = height * over, toEye = unit(view), right = unit(cross([0, 0, 1], toEye)), up = cross(toEye, right), count = P.length / 3;
  const u = new Float32Array(count), v = new Float32Array(count), d = new Float32Array(count);
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let i = 0; i < count; i++) { const p: Vec = [P[i * 3]!, P[i * 3 + 1]!, P[i * 3 + 2]!]; u[i] = dot(p, right); v[i] = dot(p, up); d[i] = dot(p, toEye); u0 = Math.min(u0, u[i]!); u1 = Math.max(u1, u[i]!); v0 = Math.min(v0, v[i]!); v1 = Math.max(v1, v[i]!); }
  const scale = Math.min(W / (u1 - u0), H / (v1 - v0)) * .88, x = (i: number) => (u[i]! - (u0 + u1) / 2) * scale + W / 2, y = (i: number) => H / 2 - (v[i]! - (v0 + v1) / 2) * scale;
  const depth = new Float32Array(W * H).fill(-Infinity), light = new Float32Array(W * H), sun = unit([.25, -.75, .9]), fill = unit([.9, .4, .25]), half = unit([sun[0] + toEye[0], sun[1] + toEye[1], sun[2] + toEye[2]]);
  const shade = new Float32Array(count);
  for (let i = 0; i < count; i++) { const n: Vec = [N[i * 3]!, N[i * 3 + 1]!, N[i * 3 + 2]!]; shade[i] = .34 + .16 * (n[2] * .5 + .5) + .46 * Math.max(0, dot(n, sun)) + .16 * Math.max(0, dot(n, fill)) + .3 * Math.max(0, dot(n, half)) ** 40; }
  for (let t = 0; t < I.length; t += 3) {
    const [a, b, c] = [I[t]!, I[t + 1]!, I[t + 2]!], [ax, ay, bx, by, cx, cy] = [x(a), y(a), x(b), y(b), x(c), y(c)], area = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    if (area >= 0) continue;   // Rückseite
    for (let py = Math.max(0, Math.floor(Math.min(ay, by, cy))); py <= Math.min(H - 1, Math.ceil(Math.max(ay, by, cy))); py++) for (let px = Math.max(0, Math.floor(Math.min(ax, bx, cx))); px <= Math.min(W - 1, Math.ceil(Math.max(ax, bx, cx))); px++) {
      const wa = ((bx - px) * (cy - py) - (by - py) * (cx - px)) / area, wb = ((cx - px) * (ay - py) - (cy - py) * (ax - px)) / area, wc = 1 - wa - wb;
      if (wa < 0 || wb < 0 || wc < 0) continue;
      const z = wa * d[a]! + wb * d[b]! + wc * d[c]!, k = py * W + px;
      if (z > depth[k]!) { depth[k] = z; light[k] = wa * shade[a]! + wb * shade[b]! + wc * shade[c]!; }
    }
  }
  const near = (u1 - u0 + v1 - v0) * .004;
  for (const line of lines) for (let i = 1; i < line.length; i++) {
    const [a, b] = [line[i - 1]!, line[i]!], steps = Math.ceil(Math.max(Math.abs(x(b) - x(a)), Math.abs(y(b) - y(a)), 1));
    for (let s = 0; s <= steps; s++) {
      const f = s / steps, z = d[a]! + (d[b]! - d[a]!) * f, cx = x(a) + (x(b) - x(a)) * f, cy = y(a) + (y(b) - y(a)) * f;
      for (const [ox, oy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) { const px = Math.round(cx) + ox, py = Math.round(cy) + oy, k = py * W + px; if (px >= 0 && py >= 0 && px < W && py < H && depth[k]! > -Infinity && z > depth[k]! - near) light[k] = Math.min(light[k]!, .16); }
    }
  }
  const [red, green, blue] = [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)) as Vec, raw = new Uint8Array((width * 4 + 1) * height);
  for (let py = 0; py < height; py++) for (let px = 0; px < width; px++) {
    let hit = 0, r = 0, g = 0, b = 0;
    for (let oy = 0; oy < over; oy++) for (let ox = 0; ox < over; ox++) { const k = (py * over + oy) * W + px * over + ox; if (depth[k] === -Infinity) continue; const l = light[k]!, gloss = Math.max(0, l - 1) * 200, m = Math.min(1, l); hit++; r += Math.min(255, red * m + gloss); g += Math.min(255, green * m + gloss); b += Math.min(255, blue * m + gloss); }
    if (hit) raw.set([r / hit, g / hit, b / hit, hit * 255 / over / over], py * (width * 4 + 1) + 1 + px * 4);
  }
  return png(raw, width, height);
}

function png(raw: Uint8Array, width: number, height: number): Uint8Array {
  const table = Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1; return n >>> 0; });
  // Jede Zeile als Unterschied zur Zeile darüber, das packt weiche Verläufe deutlich kleiner
  const line = width * 4 + 1, rows = new Uint8Array(raw.length);
  for (let y = 0; y < height; y++) { rows[y * line] = 2; for (let i = 1; i < line; i++) rows[y * line + i] = raw[y * line + i]! - (y ? raw[(y - 1) * line + i]! : 0); }
  const chunk = (type: string, data: Uint8Array) => { const out = Buffer.alloc(data.length + 12); out.writeUInt32BE(data.length, 0); out.write(type, 4, 'latin1'); out.set(data, 8); let c = 0xffffffff; for (let i = 4; i < data.length + 8; i++) c = table[(c ^ out[i]!) & 255]! ^ (c >>> 8); out.writeUInt32BE((c ^ 0xffffffff) >>> 0, data.length + 8); return out; };
  const head = Buffer.alloc(13); head.writeUInt32BE(width, 0); head.writeUInt32BE(height, 4); head.set([8, 6, 0, 0, 0], 8);
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', new Uint8Array())]));
}
