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

/** Zurückgezogene DIN-Normen, die im Alltag weiterleben, und die ISO-Norm, die sie ersetzt */
const DIN: Record<string, string> = { 1: '2339', 7: '2338', 84: '1207', 94: '1234', 125: '7089', 126: '7091', 439: '4035', 912: '4762', 913: '4026', 914: '4027', 915: '4028', 916: '4029', 931: '4014', 933: '4017', 934: '4032', 936: '4035', 960: '8765', 961: '8676', 963: '2009', 965: '7046', 982: '7040', 985: '10511', 1481: '8752', 3760: '6194', 6325: '8734', 7985: '7045', 7991: '10642', 9021: '7093' };
const ISO = new Map<string, string[]>();
for (const [din, iso] of Object.entries(DIN)) ISO.set(iso, [...ISO.get(iso) ?? [], din]);

/** Gesuchte Wörter, je Wort alle gleichwertigen Schreibweisen: „gehaeuse“ meint auch „Gehäuse“, „M8 x 30“ auch „M8×30“, „DIN 912“ auch „ISO 4762“ */
export function searchWords(text: string): string[][] {
  const norms: string[][] = [], rest = fold(text).replace(/\s+/g, ' ').replace(/(\d) ?x ?(?=\d)/g, '$1x').replace(/(^| )(din )?(?:en )?(iso|din) ?(\d+)(?= |$)/g, (all, before: string, din: string | undefined, kind: string, nr: string) => {
    const others = kind === 'din' ? DIN[nr] ? [`iso ${DIN[nr]}`] : [] : (ISO.get(nr) ?? []).map(d => `din ${d}`);
    if (!others.length && !din) return all;
    norms.push([`${kind} ${nr}`, `${kind}${nr}`, ...others]);
    return before;
  });
  return [...norms, ...plainWords(rest)];
}
function plainWords(text: string): string[][] {
  return text.split(/\s+/).filter(Boolean).map(word => { const short = word.replace(/([aou])e/g, '$1'); return short === word ? [word] : [word, short]; });
}

/** Schlüssel für eine Reihenfolge, wie Menschen sie erwarten: „M8“ vor „M10“, „2,25“ vor „2,5“, ä bei a */
export function sortKey(text: string): string {
  // Vor jeder ganzen Zahl steht ihre Länge als Zeichen, Nachkommastellen bleiben, wie sie sind
  return fold(text.replace(/(,\d+)|0*(\d+)/g, (_, fraction: string | undefined, digits: string) => fraction ?? String.fromCharCode(48 + Math.min(digits.length, 40)) + digits));
}
