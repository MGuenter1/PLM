// Benutzer, Rollen, Bereiche, Zugangsschlüssel, Protokoll. Neue Routen hier eintragen, der Verteiler findet sie von selbst.
import type { Handlers } from '../runtime.ts';
import { handlers as audit } from './audit.ts';
import { handlers as manage } from './manage.ts';
import { handlers as tokens } from './tokens.ts';

export const handlers: Handlers = {
  ...manage, ...tokens, ...audit,
  people: ({ db }) => db.query('select id, display_name as name, active from app_user order by display_name, id'),
};
