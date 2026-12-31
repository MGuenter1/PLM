// AP14 Benutzer, Rollen, Bereiche, Zugangsschlüssel, Protokoll. Neue Routen hier eintragen, der Verteiler findet sie von selbst.
import type { Handlers } from '../runtime.ts';

export const handlers: Handlers = {
  people: ({ db }) => db.query('select id, display_name as name, active from app_user order by display_name, id'),
};
