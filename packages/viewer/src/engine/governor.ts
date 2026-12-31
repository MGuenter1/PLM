// Regler für die Bildrate: Er misst jede Bildzeit in Bewegung. Wird es knapp, senkt er zuerst die Auflösung, dann die Feinheit.
// Ist wieder Luft, hebt er die Güte vorsichtig an. Im Stand zeichnet der Viewer immer in voller Güte.

export interface Quality { scale: number; maxError: number; minSize: number }
export const LADDER: readonly Quality[] = [
  { scale: 1, maxError: 2, minSize: 2 }, { scale: 0.85, maxError: 2, minSize: 2 }, { scale: 0.7, maxError: 2, minSize: 2 }, { scale: 0.6, maxError: 2, minSize: 2 }, { scale: 0.5, maxError: 2, minSize: 2 },
  { scale: 0.5, maxError: 3, minSize: 3 }, { scale: 0.5, maxError: 5, minSize: 4 }, { scale: 0.4, maxError: 8, minSize: 6 },
];
const LAST = LADDER.length - 1, WINDOW = 12;

export class Governor {
  level: number;
  readonly targetMs: number;
  #deltas: number[] = []; #sum = 0; #rest = 0; #calm = 0; #long = 0; #frame = 0;
  #patience = 45; #raisedAt = -1e9;
  /** Bildzeit je Stufe seit dem Beginn des Herunterregelns. Bringt keine Stufe etwas, liegt es nicht an der Grafikkarte. */
  readonly #seen = new Map<number, number>(); #hold = 600; #holdUntil = 0;

  constructor(targetFps = 60, level = 0) { this.targetMs = 1000 / targetFps; this.level = Math.max(0, Math.min(LAST, Math.round(level) || 0)); }
  get quality(): Quality { return LADDER[this.level]!; }

  /** Nach jedem Bild in Bewegung aufrufen. "delta" ist der Abstand zum vorigen Bild, "work" die reine Rechenzeit der Grafikkarte, falls bekannt. */
  frame(delta: number, work?: number): void {
    this.#frame++;
    if (!(delta > 0)) return;
    // Eine einzelne lange Lücke ist eine Unterbrechung, zum Beispiel ein anderes Fenster. Mehrere hintereinander sind ein überforderter Rechner.
    if (delta > 400) { if (++this.#long < 3) { this.#clear(); return; } delta = 400; } else this.#long = 0;
    if (this.#rest > 0) { this.#rest--; return; }                                // nach einem Wechsel erst einschwingen lassen
    this.#deltas.push(delta); this.#sum += delta;
    if (this.#deltas.length > WINDOW) this.#sum -= this.#deltas.shift()!;
    const limit = this.targetMs * 1.25, n = this.#deltas.length;
    this.#calm = delta > limit ? 0 : this.#calm + 1;
    const mistake = this.#frame - this.#raisedAt < 40 && n === 3 && this.#deltas.every(d => d > limit);      // gerade angehoben und sofort zu langsam
    if (n < WINDOW && !mistake && !(n >= 3 && this.#sum > 400)) return;
    const mean = this.#sum / n, missed = this.#deltas.filter(d => d > limit).length / n;
    if (missed >= 0.25) this.#lower(mean);
    else if (missed === 0) {
      if (this.#calm > 20) this.#seen.clear();
      if (this.level > 0 && this.#calm >= this.#patience && this.#fits(work)) { this.#raisedAt = this.#frame; this.#change(this.level - 1); }
    }
  }
  /** Eine Pause in der Bewegung: alte Messwerte gelten nicht mehr. */
  pause(): void { this.#clear(); this.#calm = 0; this.#rest = 2; }

  #lower(mean: number): void {
    if (this.#frame < this.#holdUntil) return;
    if (this.#frame - this.#raisedAt < 40) { this.#patience = Math.min(1800, this.#patience * 3); this.#raisedAt = -1e9; }
    this.#seen.set(this.level, mean);
    if (this.level < LAST) { this.#change(mean > this.targetMs * 4 ? LAST : Math.min(LAST, this.level + (mean > this.targetMs * 1.8 ? 2 : 1))); return; }
    // Ganz unten und immer noch zu langsam: die beste Stufe nehmen, die kaum langsamer ist als die schnellste, und dort eine Weile bleiben.
    const best = Math.min(...this.#seen.values()); let level = LAST;
    for (const [l, m] of this.#seen) if (l < level && m <= best * 1.06) level = l;
    this.#seen.clear(); this.#holdUntil = this.#frame + this.#hold; this.#hold = Math.min(20000, this.#hold * 2);
    if (level !== this.level) this.#change(level);
  }
  /** Passt die nächstbessere Stufe voraussichtlich in die Zeit? Ohne Messwert der Grafikkarte hilft nur ausprobieren. */
  #fits(work: number | undefined): boolean {
    if (work === undefined) return true;
    const ratio = (LADDER[this.level - 1]!.scale / LADDER[this.level]!.scale) ** 2;
    return work * ratio < this.targetMs * (ratio > 1 ? 0.92 : 0.75);
  }
  #change(level: number): void { this.level = level; this.#clear(); this.#calm = 0; this.#rest = 3; }
  #clear(): void { this.#deltas.length = 0; this.#sum = 0; }
}
