// Texte der Anmeldung, laden erst mit ihr
const de = {
  'title': 'Anmelden', 'hint': 'Bauteile, Stücklisten und 3D-Modelle an einem Ort.', 'email': 'E-Mail-Adresse', 'password': 'Kennwort', 'go': 'Anmelden', 'or': 'oder', 'company': 'Mit {name} anmelden', 'forgot': 'Kennwort vergessen? Die Administration kann dir einen neuen Link schicken.',
  'welcome': 'Willkommen, {name}', 'welcomeHint': 'Lege ein Kennwort für {email} fest. Danach bist du angemeldet.', 'new': 'Neues Kennwort', 'rule': 'Mindestens 12 Zeichen. Gut sind mehrere Wörter hintereinander.', 'repeat': 'Kennwort wiederholen', 'differs': 'Die beiden Eingaben sind verschieden.', 'set': 'Kennwort festlegen',
  'change': 'Kennwort ändern', 'current': 'Bisheriges Kennwort', 'changed': 'Kennwort geändert. Alle anderen Anmeldungen sind beendet.', 'cancel': 'Abbrechen', 'toSignIn': 'Zur Anmeldung', 'failed': 'Das hat nicht geklappt. Bitte erneut versuchen.', 'loading': 'Wird geladen', 'badLink': 'Link nicht gültig',
};
const en: typeof de = {
  'title': 'Sign in', 'hint': 'Parts, bills of materials and 3D models in one place.', 'email': 'Email address', 'password': 'Password', 'go': 'Sign in', 'or': 'or', 'company': 'Sign in with {name}', 'forgot': 'Forgotten your password? An administrator can send you a new link.',
  'welcome': 'Welcome, {name}', 'welcomeHint': 'Choose a password for {email}. You will then be signed in.', 'new': 'New password', 'rule': 'At least 12 characters. Several words in a row work well.', 'repeat': 'Repeat password', 'differs': 'The two entries are different.', 'set': 'Set password',
  'change': 'Change password', 'current': 'Current password', 'changed': 'Password changed. All other sessions have ended.', 'cancel': 'Cancel', 'toSignIn': 'Go to sign-in', 'failed': 'That did not work. Please try again.', 'loading': 'Loading', 'badLink': 'Link not valid',
};
export type AccountWord = (key: keyof typeof de, values?: Record<string, string>) => string;
export const accountWords = (locale: 'de' | 'en'): AccountWord => (key, values = {}) => (locale === 'en' ? en : de)[key].replace(/\{(\w+)\}/g, (_, name: string) => values[name] ?? '');
