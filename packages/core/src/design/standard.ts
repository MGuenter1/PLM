// Normteile an ihrem Namen aus dem CAD wiedererkennen
import { searchWords } from '../index-store/fold.ts';

/** Nennt der Name eine Norm oder zwei Maße und dazu etwas, das es zu kaufen gibt? */
export const isStandard = (name: string): boolean => /(^|[^a-z])(din|iso)[\s_]*\d+/i.test(name) || (/\d\s*[x×]\s*\d/i.test(name) && /schraube|stift|scheibe|mutter|lager|o-ring|dichtring|passfeder/i.test(name));
/** Muster für reguläre Ausdrücke der Datenbank. Jedes muss im Namen vorkommen, Zahlen nur als Ganzes: „8“ ist nicht „18“. */
export function standardPatterns(name: string): string[] {
  const safe = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/(\d)x(?=\d)/g, '$1\\s*[x×]\\s*').replace(/ /g, '\\s*'), edge = '(^|[^0-9.,])', end = '([^0-9.,]|$)';
  return searchWords(name.replaceAll('_', ' ')).filter(words => words.some(w => /[\p{L}\p{N}]/u.test(w)))
    .map(words => `(${words.map(w => /^m?\d/.test(w) ? `${edge}m?${safe(w.replace(/^m/, ''))}${end}` : `${safe(w)}${/\d$/.test(w) ? end : ''}`).join('|')})`);
}
