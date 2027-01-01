/** Begrenzt Versuche: `size` auf einmal, danach füllt sich der Vorrat in `seconds` wieder ganz auf. Gilt je Serverprozess. */
export function createLimit(size: number, seconds: number) {
  const all = new Map<string, { left: number; at: number }>(), rate = size / (seconds * 1000);
  const now = (key: string) => { const t = Date.now(), b = all.get(key); return { left: b ? Math.min(size, b.left + (t - b.at) * rate) : size, at: t }; };
  return {
    /** Nimmt einen Versuch. `false` = Vorrat leer. */
    take(key: string): boolean {
      // Volle Vorräte sagen nichts aus und dürfen weg
      if (all.size > 20_000) for (const k of all.keys()) if (now(k).left >= size) all.delete(k);
      const b = now(key), ok = b.left >= 1;
      if (ok) b.left--;
      all.set(key, b);
      return ok;
    },
    /** Der Versuch war in Ordnung und zählt nicht. */
    giveBack(key: string): void { const b = now(key); b.left = Math.min(size, b.left + 1); all.set(key, b); },
  };
}
export type Limit = ReturnType<typeof createLimit>;
