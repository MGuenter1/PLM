import type { AttributeDef, AttrValue, Config } from '@plm/contracts';
import { displayValue, type Locale } from '@plm/core/naming';

/** Wert mit Einheit, so wie ihn ein Mensch liest */
export function showValue(config: Config, def: AttributeDef, value: AttrValue, locale: Locale): string {
  if (def.dataType === 'date' && typeof value === 'string') return showDay(value, locale);
  if (def.dataType === 'reference' && def.refTarget === 'user') return value === config.me.id ? config.me.displayName : `#${String(value)}`;
  const text = displayValue(config, def, value, locale);
  return def.unit && def.unit !== '1' ? `${text}\u00a0${def.unit}` : text;
}
export const showDay = (iso: string, locale: Locale): string => new Date(iso.length === 10 ? `${iso}T12:00:00` : iso).toLocaleDateString(locale === 'de' ? 'de-DE' : 'en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' });
export const showSize = (bytes: number, locale: Locale): string => { const [n, unit] = bytes < 1e6 ? [bytes / 1e3, 'kB'] : bytes < 1e9 ? [bytes / 1e6, 'MB'] : [bytes / 1e9, 'GB']; return `${n.toLocaleString(locale, { maximumFractionDigits: 1 })}\u00a0${unit}`; };
export const showCount = (n: number, locale: Locale): string => n.toLocaleString(locale === 'de' ? 'de-DE' : 'en-GB');
/** „vor 5 Minuten“, „gestern“, nach einer Woche das Datum */
export function showSince(iso: string, locale: Locale, now = Date.now()): string {
  const minutes = Math.round((now - Date.parse(iso)) / 60_000), words = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
  return minutes < 1 ? words.format(0, 'second') : minutes < 60 ? words.format(-minutes, 'minute') : minutes < 1440 ? words.format(-Math.round(minutes / 60), 'hour') : minutes < 10_080 ? words.format(-Math.round(minutes / 1440), 'day') : showDay(iso, locale);
}
