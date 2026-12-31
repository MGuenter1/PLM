// Nachweis, wer eine Freigabe gegeben hat. Bis AP14 zählt die laufende Anmeldung, danach verlangt `sign` hier einen frischen Nachweis.
import type { Ctx } from '../runtime.ts';

export interface Signature { userId: number; name: string; at: string; method: 'session' }
export async function sign(ctx: Ctx, _proof: { token: string } | undefined): Promise<Signature> {
  return { userId: ctx.actor.id, name: ctx.config.me.displayName, at: ctx.now.toISOString(), method: 'session' };
}
