// Firmenkonto über OpenID Connect, mit PKCE, state und nonce. Das Protokoll selbst übernimmt openid-client.
import * as client from 'openid-client';
import { ProblemError } from '@plm/core';

export interface CompanyOptions { issuer: string; clientId: string; clientSecret?: string | undefined; redirectUrl: string; label?: string | undefined; scope?: string | undefined; /** Angabe mit den Gruppen */ groupsClaim?: string | undefined; log?: (text: string, detail?: unknown) => void }
export interface Who { subject: string; name: string; email?: string; groups: string[]; authTime?: number }
export interface Company {
  label: string;
  /** `fresh`: der Anbieter muss neu nach der Anmeldung fragen */
  start(fresh: boolean): Promise<{ url: string; state: string; nonce: string; verifier: string }>;
  finish(url: URL, flow: { state: string; nonce: string; verifier: string }): Promise<Who>;
}

export function companyLogin({ issuer, clientId, clientSecret, redirectUrl, label = 'Firmenkonto', scope = 'openid profile email', groupsClaim = 'groups', log = () => {} }: CompanyOptions): Company {
  const open = issuer.startsWith('http:');
  if (open) log('PLM_OIDC_ISSUER ist unverschlüsselt. Das ist nur zum Testen gedacht.');
  let found: Promise<client.Configuration> | undefined;
  // Erst bei der ersten Anmeldung: ist der Anbieter beim Start nicht erreichbar, läuft das System trotzdem
  const configuration = () => found ??= client.discovery(new URL(issuer), clientId, undefined, clientSecret ? client.ClientSecretPost(clientSecret) : client.None(), open ? { execute: [client.allowInsecureRequests] } : undefined).catch((error: unknown) => {
    found = undefined;
    log('FEHLER Anbieter des Firmenkontos nicht erreichbar', error);
    throw new ProblemError('unavailable', { text: { de: 'Der Anbieter des Firmenkontos ist gerade nicht erreichbar.', en: 'The company account provider cannot be reached right now.' } });
  });
  return {
    label,
    async start(fresh) {
      const config = await configuration(), state = client.randomState(), nonce = client.randomNonce(), verifier = client.randomPKCECodeVerifier();
      const url = client.buildAuthorizationUrl(config, { redirect_uri: redirectUrl, scope, state, nonce, code_challenge: await client.calculatePKCECodeChallenge(verifier), code_challenge_method: 'S256', ...(fresh && { prompt: 'login', max_age: '0' }) });
      return { url: url.href, state, nonce, verifier };
    },
    async finish(url, { state, nonce, verifier }) {
      // Die Adresse, unter der der Anbieter uns kennt, auch wenn ein Proxy davor steht
      const here = new URL(redirectUrl);
      here.search = url.search;
      if (here.searchParams.get('error') === 'access_denied') throw new ProblemError('forbidden', { text: { de: 'Die Anmeldung wurde abgebrochen.', en: 'Signing in was cancelled.' } });
      const tokens = await client.authorizationCodeGrant(await configuration(), here, { expectedState: state, expectedNonce: nonce, pkceCodeVerifier: verifier, idTokenExpected: true }), claims = tokens.claims()!;
      const text = (key: string) => typeof claims[key] === 'string' ? claims[key] : undefined, groups = claims[groupsClaim], email = claims['email_verified'] === false ? undefined : text('email');
      return { subject: `oidc:${claims.iss}|${claims.sub}`, name: text('name') ?? text('preferred_username') ?? email ?? claims.sub, ...(email && { email }), groups: Array.isArray(groups) ? groups.filter(g => typeof g === 'string') : typeof groups === 'string' ? [groups] : [], ...(typeof claims.auth_time === 'number' && { authTime: claims.auth_time }) };
    },
  };
}
