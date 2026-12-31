/** Höher darf ein Element in Firefox nicht werden (rund 17,9 Mio. Pixel). Längere Listen rollen entsprechend schneller. */
export const TALLEST = 15_000_000;

/** Rechnet aus der Rollstellung die sichtbaren Zeilen. `ratio` ist 1, solange die Liste in ein Element passt. */
export function windowAt(scroll: number, view: number, count: number, row: number, extra: number): { from: number; to: number; ratio: number } {
  const full = count * row, ratio = full > TALLEST ? (full - view) / (TALLEST - view) : 1, start = scroll * ratio;
  return { from: Math.max(0, Math.min(count, Math.floor(start / row) - extra)), to: Math.max(0, Math.min(count, Math.ceil((start + view) / row) + extra)), ratio };
}
