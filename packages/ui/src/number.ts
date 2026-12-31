import type { Locale } from './texts.ts';

/**
 * Liest eine Zahl, wie Menschen sie tippen: „2,25“, „2.25“, „1.234.567“, „30 mm“.
 * Ein einzelnes Trennzeichen ist immer das Dezimalzeichen, denn aus 2.125 mm dürfen nie 2125 mm werden.
 * Leer ergibt null, Unlesbares undefined.
 */
export function readNumber(text: string, unit?: string): number | null | undefined {
  let s = text.trim().replace(/[\s\u00a0\u202f']/g, '').replace(/[−–]/g, '-');
  const u = unit?.replace(/\s/g, '');
  if (u && s.endsWith(u)) s = s.slice(0, -u.length);
  if (!s) return text.trim() ? undefined : null;
  const comma = s.lastIndexOf(','), dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) { const [group, mark] = comma > dot ? ['.', ','] : [',', '.']; if (!s.slice(0, s.indexOf(mark)).split(group).every((g, i) => i ? /^\d{3}$/.test(g) : /^[+-]?\d{1,3}$/.test(g))) return undefined; s = s.replaceAll(group, '').replace(mark, '.'); }
  else for (const mark of [',', '.']) { const parts = s.split(mark); if (parts.length > 2) { if (!parts.every((g, i) => i ? /^\d{3}$/.test(g) : /^[+-]?\d{1,3}$/.test(g))) return undefined; s = parts.join(''); } else s = s.replace(mark, '.'); }
  return /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i.test(s) && Number.isFinite(Number(s)) ? Number(s) : undefined;
}
const formats = new Map<string, Intl.NumberFormat>();
/** Ohne Tausenderpunkte, damit sich der Text unverändert wieder einlesen lässt */
export function writeNumber(value: number | null | undefined, locale: Locale, decimals?: number): string {
  if (value === null || value === undefined) return '';
  const key = `${locale}${decimals ?? ''}`, format = formats.get(key) ?? formats.set(key, new Intl.NumberFormat(locale, { useGrouping: false, maximumFractionDigits: decimals ?? 10 })).get(key)!;
  return format.format(value);
}
