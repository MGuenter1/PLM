/** Bildzeiten auswerten: Mittelwert als Bilder je Sekunde und der Wert, den 95 % der Bilder unterschreiten. */
export function summarize(deltas: readonly number[]): { fps: number; p95: number } {
  if (!deltas.length) return { fps: 0, p95: 0 };
  const sorted = [...deltas].sort((a, b) => a - b), mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  return { fps: 1000 / mean, p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))]! };
}
