// Dreiecksliste in einen einzigen Streifen umwandeln. Ein Streifen braucht je Dreieck etwa einen statt drei Eckpunkte
// und lässt sich ohne eigenen Index zeichnen: Die Reihenfolge der Eckpunkte ist für alle Formen dieselbe.

/** Gegenüberliegende Halbkante je Halbkante, -1 am offenen Rand. Halbkante e = 3 * Dreieck + Ecke, läuft von indices[e] nach indices[next(e)]. */
export function buildAdjacency(indices: Uint32Array, vertexCount: number): Int32Array {
  const n = indices.length, opposite = new Int32Array(n).fill(-1), start = new Uint32Array(vertexCount + 1);
  for (let e = 0; e < n; e++) start[indices[e]! + 1]!++;
  for (let v = 0; v < vertexCount; v++) start[v + 1]! += start[v]!;
  const fill = start.slice(0, vertexCount), out = new Uint32Array(n);
  for (let e = 0; e < n; e++) out[fill[indices[e]!]!++] = e;
  for (let e = 0; e < n; e++) {
    if (opposite[e] !== -1) continue;
    const v = indices[e]!, w = indices[next(e)]!;
    for (let i = start[w]!; i < start[w + 1]!; i++) {
      const o = out[i]!;
      if (o !== e && opposite[o] === -1 && indices[next(o)] === v) { opposite[e] = o; opposite[o] = e; break; }
    }
  }
  return opposite;
}
const next = (e: number): number => (e % 3 === 2 ? e - 2 : e + 1);
const prev = (e: number): number => (e % 3 === 0 ? e + 2 : e - 1);

/**
 * Liefert Eckpunktnummern in Streifenreihenfolge. Getrennte Teilstücke sind durch entartete Dreiecke verbunden,
 * der Umlaufsinn jedes Dreiecks bleibt erhalten. Entartete Eingabedreiecke fallen weg.
 */
export function stripify(indices: Uint32Array, vertexCount: number): Uint32Array {
  const triangles = indices.length / 3, opposite = buildAdjacency(indices, vertexCount);
  const used = new Uint8Array(triangles), degree = new Uint8Array(triangles), stamp = new Uint32Array(triangles);
  const buckets: number[][] = [[], [], [], []];
  for (let t = triangles - 1; t >= 0; t--) {
    const a = indices[3 * t]!, b = indices[3 * t + 1]!, c = indices[3 * t + 2]!;
    if (a === b || b === c || a === c) { used[t] = 1; continue; }
    degree[t] = (opposite[3 * t]! >= 0 ? 1 : 0) + (opposite[3 * t + 1]! >= 0 ? 1 : 0) + (opposite[3 * t + 2]! >= 0 ? 1 : 0);
  }
  for (let t = triangles - 1; t >= 0; t--) if (!used[t]) buckets[degree[t]!]!.push(t);

  let walk = 0;
  const free = (e: number): boolean => { const o = opposite[e]!; if (o < 0) return false; const t = (o / 3) | 0; return !used[t] && stamp[t] !== walk; };
  /** Länge des Streifens, der das Dreieck über Halbkante "leave" verlässt. "odd" wechselt mit jedem Schritt. */
  const measure = (leave: number): number => {
    walk++; stamp[(leave / 3) | 0] = walk;
    let e = leave, odd = true, n = 1;
    while (free(e)) { const o = opposite[e]!; stamp[(o / 3) | 0] = walk; e = odd ? prev(o) : next(o); odd = !odd; n++; }
    return n;
  };
  const take = (t: number): void => {
    used[t] = 1;
    for (let k = 0; k < 3; k++) { const o = opposite[3 * t + k]!; if (o >= 0) { const s = (o / 3) | 0; if (!used[s]) buckets[--degree[s]!]!.push(s); } }
  };
  const out: number[] = [], forward: number[] = [], backward: number[] = [];
  let level = 0;
  while (level < 4) {
    const t = buckets[level]!.pop();
    if (t === undefined) { level++; continue; }
    if (used[t] || degree[t] !== level) continue;
    let best = 3 * t, length = -1;
    for (let k = 0; k < 3; k++) { const n = measure(3 * t + k); if (n > length) { length = n; best = 3 * t + k; } }
    // Startdreieck (a, b, c) verlässt über b→c. Danach vorwärts und über a→b rückwärts verlängern.
    const ab = prev(best);
    forward.length = backward.length = 0; walk++; stamp[t] = walk;
    let e = best, odd = true;
    const path = [t];
    while (free(e)) { const o = opposite[e]!, s = (o / 3) | 0; stamp[s] = walk; path.push(s); forward.push(indices[prev(o)]!); e = odd ? prev(o) : next(o); odd = !odd; }
    e = ab; odd = true;
    while (free(e)) { const o = opposite[e]!, s = (o / 3) | 0; stamp[s] = walk; path.push(s); backward.push(indices[prev(o)]!); e = odd ? next(o) : prev(o); odd = !odd; }
    for (const s of path) take(s);
    append(out, backward, [indices[ab]!, indices[best]!, indices[next(best)]!], forward);
    level = 0;
  }
  return Uint32Array.from(out);
}

function append(out: number[], backward: number[], middle: [number, number, number], forward: number[]): void {
  const n = backward.length + 3 + forward.length;
  const at = (i: number): number => (i < backward.length ? backward[backward.length - 1 - i]! : i < backward.length + 3 ? middle[i - backward.length]! : forward[i - backward.length - 3]!);
  // Rückwärts angefügte Dreiecke drehen den Umlaufsinn des Anfangs. Ein Streifen mit ungerader Länge lässt sich umkehren und passt dann wieder.
  let flipped = (backward.length & 1) === 1, reverse = false;
  if (out.length) {
    const last = out[out.length - 1]!;
    const cost = (rev: boolean, flip: boolean): number => { const first = at(rev ? n - 1 : 0), odd = (out.length & 1) === 1; return first === last ? (odd === flip ? 0 : 1) : odd === flip ? 2 : 3; };
    if (n & 1) { if (cost(true, !flipped) < cost(false, flipped)) { reverse = true; flipped = !flipped; } }
    else if (cost(true, flipped) < cost(false, flipped)) reverse = true;
    const extra = cost(reverse, flipped), first = at(reverse ? n - 1 : 0);
    if (extra >= 2) out.push(last);
    for (let i = extra >= 2 ? 1 : 0; i < extra; i++) out.push(first);
  } else if (flipped) { if (n & 1) reverse = true; else out.push(at(0)); }
  for (let i = 0; i < n; i++) out.push(at(reverse ? n - 1 - i : i));
}

/** Wandelt einen Streifen zurück in Dreiecke, ohne die entarteten. Für Tests und für die Auswahl per Strahl. */
export function unstrip(strip: ArrayLike<number>): Uint32Array {
  const out: number[] = [];
  for (let i = 0; i + 2 < strip.length; i++) {
    const a = strip[i]!, b = strip[i + 1]!, c = strip[i + 2]!;
    if (a === b || b === c || a === c) continue;
    if (i & 1) out.push(b, a, c); else out.push(a, b, c);
  }
  return Uint32Array.from(out);
}
