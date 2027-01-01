// Nachweis, wer eine Freigabe gegeben hat. Im Betrieb gibt ihn der Server nach Kennwort oder Firmenkonto aus, er gilt fünf Minuten und für eine Freigabe.
import { ProblemError } from '../problem.ts';
import type { Ctx, Db } from '../runtime.ts';
import { hashSecret, randomSecret } from '../secret.ts';

export const PROOF_MINUTES = 5;
export interface Signature { userId: number; name: string; at: string; method: 'session' | 'password' | 'oidc' }

/** Nur der Server ruft das auf, direkt nachdem sich die Person erneut ausgewiesen hat. */
export async function createProof(db: Db, userId: number, method: 'password' | 'oidc'): Promise<string> {
  const token = randomSecret();
  await db.query("insert into sign_proof (token_hash, user_id, method, expires_at) values ($1, $2, $3, now() + make_interval(mins => $4::int))", [await hashSecret(token), userId, method, PROOF_MINUTES]);
  return token;
}

/** Läuft in der Transaktion der Freigabe: scheitert sie, bleibt der Nachweis gültig. */
export async function sign(ctx: Ctx, proof: { token: string } | undefined): Promise<Signature> {
  const who = { userId: ctx.actor.id, name: ctx.config.me.displayName, at: ctx.now.toISOString() };
  if (!ctx.freshProof) return { ...who, method: 'session' };
  const refuse = (code: string, de: string, en: string) => new ProblemError('validation', { text: { de, en }, fields: [{ path: 'signature', code, message: { de, en } }] });
  if (!proof) throw refuse('required', 'Bitte die Freigabe mit einer erneuten Anmeldung bestätigen.', 'Please confirm the release by signing in again.');
  const [used] = await ctx.db.query<{ method: 'password' | 'oidc' }>('update sign_proof set used_at = now() where token_hash = $1 and user_id = $2 and used_at is null and expires_at > now() returning method', [await hashSecret(proof.token), ctx.actor.id]);
  if (!used) throw refuse('expired', 'Die Bestätigung ist abgelaufen. Bitte noch einmal anmelden.', 'The confirmation has expired. Please sign in again.');
  return { ...who, method: used.method };
}
