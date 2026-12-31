// Texte, die Bausteine selbst mitbringen. Alles andere übergibt die Seite.
import { createContext, use } from 'react';

const de = {
  close: 'Schließen', clear: '{name} leeren', remove: '{name} entfernen', search: 'Suchen', searchIn: 'In {name} suchen', loading: 'Lädt', noHits: 'Keine Treffer', loadFailed: 'Laden fehlgeschlagen', choose: 'Auswählen', chosen: '{n} ausgewählt', none: 'ohne Angabe', yes: 'Ja', no: 'Nein',
  from: 'von', to: 'bis', missing: 'fehlt', required: 'Pflicht', computed: 'berechnet', was: 'vorher {value}', openLink: 'Link öffnen',
  notNumber: 'Das ist keine Zahl.', notInteger: 'Hier geht nur eine ganze Zahl.', notUrl: 'Eine Adresse beginnt mit https:// oder http://.', rangeOrder: '„von“ ist größer als „bis“.',
  columns: 'Spalten', columnsReset: 'Zurücksetzen', columnUp: '{name} nach vorn', columnDown: '{name} nach hinten', widthHint: 'Umschalt und Pfeiltasten ändern die Breite',
  selectAll: 'Alle auswählen', selectRow: 'Zeile auswählen', expand: 'Aufklappen', collapse: 'Zuklappen', undo: 'Rückgängig', undone: 'Zurückgenommen: {text}', undoFailed: 'Das ließ sich nicht zurücknehmen: {text}', resize: 'Breite von {name}', more: 'Weitere Aktionen',
};
export type UiTexts = typeof de;
const en: UiTexts = {
  close: 'Close', clear: 'Clear {name}', remove: 'Remove {name}', search: 'Search', searchIn: 'Search in {name}', loading: 'Loading', noHits: 'No matches', loadFailed: 'Loading failed', choose: 'Choose', chosen: '{n} selected', none: 'no value', yes: 'Yes', no: 'No',
  from: 'from', to: 'to', missing: 'missing', required: 'required', computed: 'computed', was: 'was {value}', openLink: 'Open link',
  notNumber: 'This is not a number.', notInteger: 'Only whole numbers fit here.', notUrl: 'An address starts with https:// or http://.', rangeOrder: '“from” is greater than “to”.',
  columns: 'Columns', columnsReset: 'Reset', columnUp: 'Move {name} forward', columnDown: 'Move {name} back', widthHint: 'Shift and arrow keys change the width',
  selectAll: 'Select all', selectRow: 'Select row', expand: 'Expand', collapse: 'Collapse', undo: 'Undo', undone: 'Undone: {text}', undoFailed: 'This could not be undone: {text}', resize: 'Width of {name}', more: 'More actions',
};
export type Locale = 'de' | 'en';
const Context = createContext<Locale>('de');
/** Sprache aller Bausteine. Der Rahmen der App setzt sie einmal. */
export const UiLocale = Context.Provider;
export const useLocale = (): Locale => use(Context);
export function useTexts(): (key: keyof UiTexts, values?: Record<string, string | number>) => string {
  const texts = use(Context) === 'en' ? en : de;
  return (key, values) => values ? texts[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? '')) : texts[key];
}
