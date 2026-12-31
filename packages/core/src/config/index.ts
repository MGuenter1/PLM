// AP1 Grundlage, AP3 Entwurf, Probelauf und Veröffentlichen
import { ProblemError } from '../problem.ts';
import { record } from '../record.ts';
import type { Handlers } from '../runtime.ts';
import { handlers as draft } from './draft.ts';

export const handlers: Handlers = {
  ...draft,
  // Namen gesperrter Bereiche bleiben verborgen, auch in den Stammdaten
  configGet: async ctx => ({ ...ctx.config, areas: ctx.config.areas.filter(a => ctx.actor.visibleAreas === 'all' || ctx.actor.visibleAreas.has(a.id)) }),
  async mePatch(ctx, { body }) {
    // `null` löscht eine einzelne Einstellung, alles andere bleibt stehen
    const [row] = await ctx.db.query<{ locale: 'de' | 'en'; settings: Record<string, unknown> }>(
      'update app_user set locale = coalesce($2, locale), settings = jsonb_strip_nulls(settings || $3::jsonb) where id = $1 returning locale, settings', [ctx.actor.id, body.locale ?? null, JSON.stringify(body.settings ?? {})]);
    if (!row) throw new ProblemError('not_found');
    if (JSON.stringify(row.settings).length > 100_000) throw new ProblemError('too_large');
    await record(ctx.db, { actorId: ctx.actor.id, objectType: 'user', objectId: ctx.actor.id, action: 'settings_changed', after: body, requestId: ctx.requestId });
    return { ...ctx.config.me, ...row };
  },
};
