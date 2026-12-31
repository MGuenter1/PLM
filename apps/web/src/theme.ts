/** Farben: wie im System, hell oder dunkel. Der Browser merkt sich die Wahl, damit die Seite nicht erst in der falschen Farbe erscheint. */
export type Theme = 'auto' | 'light' | 'dark';
const KEY = 'plm-farben', isTheme = (v: unknown): v is Theme => v === 'auto' || v === 'light' || v === 'dark';
// Der Rahmen eines Artifacts setzt data-theme selbst. „Wie im System“ stellt diesen Wert wieder her.
const given = typeof document === 'undefined' ? null : document.documentElement.getAttribute('data-theme');
export function applyTheme(value: unknown): Theme {
  const theme = isTheme(value) ? value : 'auto', root = document.documentElement;
  if (theme !== 'auto') root.setAttribute('data-theme', theme); else if (given) root.setAttribute('data-theme', given); else root.removeAttribute('data-theme');
  try { localStorage.setItem(KEY, theme); } catch { /* geht auch ohne */ }
  return theme;
}
export function rememberedTheme(): Theme { try { const v = localStorage.getItem(KEY); return isTheme(v) ? v : 'auto'; } catch { return 'auto'; } }
