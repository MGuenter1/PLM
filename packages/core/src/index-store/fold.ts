// Schreibweisen, die beim Suchen und Sortieren als gleich gelten
const SAME: Record<string, string> = { '×': 'x', '✕': 'x', '⨯': 'x', 'ß': 'ss', 'ø': 'o', '⌀': 'o', 'æ': 'ae', 'œ': 'oe', 'µ': 'u', 'μ': 'u', '‐': '-', '‑': '-', '‒': '-', '–': '-', '—': '-', '−': '-' };
const SPECIAL = new RegExp(`[${Object.keys(SAME).join('')}]`, 'g');
// eslint-disable-next-line no-control-regex
const PLAIN = /^[\x00-\x7f]*$/;

/** „M8x30“ findet „M8×30“, „gehause“ findet „Gehäuse“, „2.25“ findet „2,25“, Groß- und Kleinschreibung ist egal */
export function fold(text: string): string {
  let out = text.toLowerCase();
  if (!PLAIN.test(out)) out = out.replace(SPECIAL, c => SAME[c]!).normalize('NFKD').replace(/\p{M}/gu, '');
  return out.includes(',') ? out.replaceAll(',', '.') : out;
}

/** Gesuchte Wörter, je Wort alle gleichwertigen Schreibweisen: „gehaeuse“ meint auch „Gehäuse“ */
export function searchWords(text: string): string[][] {
  return fold(text).split(/\s+/).filter(Boolean).map(word => { const short = word.replace(/([aou])e/g, '$1'); return short === word ? [word] : [word, short]; });
}

/** Schlüssel für eine Reihenfolge, wie Menschen sie erwarten: „M8“ vor „M10“, „2,25“ vor „2,5“, ä bei a */
export function sortKey(text: string): string {
  // Vor jeder ganzen Zahl steht ihre Länge als Zeichen, Nachkommastellen bleiben, wie sie sind
  return fold(text.replace(/(,\d+)|0*(\d+)/g, (_, fraction: string | undefined, digits: string) => fraction ?? String.fromCharCode(48 + Math.min(digits.length, 40)) + digits));
}
