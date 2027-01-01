// Einstellungen rund um die Anmeldung, aus Umgebungsvariablen. Was nicht passt, hält den Start mit verständlichem Grund an.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GroupRoles } from '@plm/core';
import { companyLogin, type Company } from './oidc.ts';

type Env = Record<string, string | undefined>;
type Log = (text: string, detail?: unknown) => void;

/** Dauerhafter Schlüssel des Servers. Er gehört in die Sicherung, am besten getrennt von der Datenbank. */
export function readSecret(env: Env, dataDir: string, log: Log): string {
  const given = env.PLM_SECRET;
  if (given) { if (given.length < 32) throw new Error('PLM_SECRET braucht mindestens 32 Zeichen, zum Beispiel aus „openssl rand -hex 32“.'); return given; }
  const path = join(dataDir, 'secret.key');
  mkdirSync(dataDir, { recursive: true });
  // `wx`: starten zwei Prozesse zugleich, schreibt nur einer
  try { writeFileSync(path, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); log(`Schlüssel angelegt: ${path}. Bitte mit sichern.`); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
  const kept = readFileSync(path, 'utf8').trim();
  if (kept.length < 32) throw new Error(`Der Schlüssel in ${path} ist beschädigt.`);
  return kept;
}

export interface SignInSettings { publicUrl: string; proxies: number; local: boolean; company?: Company; groupRoles: GroupRoles }
export function readSignIn(env: Env, log: Log): SignInSettings {
  const wrong = (name: string, why: string) => new Error(`${name}: ${why}`), text = env.PLM_PUBLIC_URL || `http://${env.HOST ?? '127.0.0.1'}:${env.PORT ?? 3000}`, url = URL.parse(text);
  if (!url || !/^https?:$/.test(url.protocol) || url.pathname !== '/' || url.search) throw wrong('PLM_PUBLIC_URL', 'bitte nur Protokoll und Name angeben, zum Beispiel https://plm.firma.example');
  const proxies = Number(env.PLM_TRUST_PROXY || 0);
  if (!Number.isInteger(proxies) || proxies < 0) throw wrong('PLM_TRUST_PROXY', 'bitte die Zahl der Proxys vor dem Server angeben, meistens 1');
  let groupRoles: GroupRoles = {};
  if (env.PLM_OIDC_GROUPS) {
    let raw: unknown;
    try { raw = JSON.parse(env.PLM_OIDC_GROUPS); } catch { throw wrong('PLM_OIDC_GROUPS', 'das ist kein gültiges JSON'); }
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw wrong('PLM_OIDC_GROUPS', 'erwartet wird {"Gruppe": "rolle"} oder {"Gruppe": ["rolle@bereich"]}');
    groupRoles = Object.fromEntries(Object.entries(raw).map(([group, roles]) => { const list = Array.isArray(roles) ? roles : [roles]; if (!list.every(r => typeof r === 'string')) throw wrong('PLM_OIDC_GROUPS', `bei „${group}“ stehen keine Rollen`); return [group, list as string[]]; }));
  }
  const issuer = env.PLM_OIDC_ISSUER, clientId = env.PLM_OIDC_CLIENT_ID;
  if (issuer && !clientId) throw wrong('PLM_OIDC_CLIENT_ID', 'fehlt, PLM_OIDC_ISSUER ist angegeben');
  if (issuer && !URL.canParse(issuer)) throw wrong('PLM_OIDC_ISSUER', 'das ist keine vollständige Adresse');
  const company = issuer && clientId ? companyLogin({ issuer, clientId, clientSecret: env.PLM_OIDC_CLIENT_SECRET || undefined, redirectUrl: new URL('/auth/oidc/callback', url).href, label: env.PLM_OIDC_LABEL || undefined, scope: env.PLM_OIDC_SCOPE || undefined, groupsClaim: env.PLM_OIDC_GROUPS_CLAIM || undefined, log }) : undefined;
  const local = env.PLM_LOCAL_LOGIN !== '0';
  if (!local && !company) throw wrong('PLM_LOCAL_LOGIN', 'ohne Kennwörter braucht es ein Firmenkonto (PLM_OIDC_ISSUER)');
  if (url.protocol === 'http:' && !['127.0.0.1', 'localhost'].includes(url.hostname)) log('PLM_PUBLIC_URL ist unverschlüsselt. Im Betrieb gehört ein Proxy mit HTTPS davor.');
  return { publicUrl: url.origin, proxies, local, ...(company && { company }), groupRoles };
}
