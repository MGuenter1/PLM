// Nachgestellter Anbieter für OpenID Connect, nur für Tests. Er fragt nichts, sondern meldet an, wer in `next` steht.
import { createHash, createSign, generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';

export interface Person { sub: string; name: string; email?: string; email_verified?: boolean; groups?: string[] }
export interface Provider { issuer: string; clientId: string; clientSecret: string; next: Person & { /** Sekunden, die die letzte Anmeldung her ist */ age?: number; nonce?: string; aud?: string }; /** zuletzt verlangte Angaben */ asked: Record<string, string>; stop(): Promise<void> }

export async function startProvider(port = 0): Promise<Provider> {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 }), kid = 'k1', codes = new Map<string, { nonce: string; challenge: string; redirect: string }>();
  const b64 = (v: object) => Buffer.from(JSON.stringify(v)).toString('base64url');
  const out: Provider = { issuer: '', clientId: 'plm', clientSecret: randomUUID(), next: { sub: 'x', name: 'X' }, asked: {}, stop: () => new Promise(done => { server.closeAllConnections(); server.close(() => done()); }) };
  const server = createServer(async (request, reply) => {
    const url = new URL(request.url!, out.issuer), json = (v: object, status = 200) => { reply.writeHead(status, { 'content-type': 'application/json' }); reply.end(JSON.stringify(v)); };
    if (url.pathname === '/.well-known/openid-configuration') return json({ issuer: out.issuer, authorization_endpoint: `${out.issuer}/auth`, token_endpoint: `${out.issuer}/token`, jwks_uri: `${out.issuer}/keys`, response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'], code_challenge_methods_supported: ['S256'] });
    if (url.pathname === '/keys') return json({ keys: [{ ...publicKey.export({ format: 'jwk' }), kid, alg: 'RS256', use: 'sig' }] });
    if (url.pathname === '/auth') {
      const q = out.asked = Object.fromEntries(url.searchParams), code = randomUUID();
      codes.set(code, { nonce: q['nonce']!, challenge: q['code_challenge']!, redirect: q['redirect_uri']! });
      const to = new URL(q['redirect_uri']!); to.searchParams.set('code', code); to.searchParams.set('state', q['state']!);
      reply.writeHead(302, { location: to.href }); return reply.end();
    }
    if (url.pathname === '/token') {
      let text = ''; for await (const part of request) text += String(part);
      const form = new URLSearchParams(text), known = codes.get(form.get('code') ?? ''), now = Math.floor(Date.now() / 1000);
      codes.delete(form.get('code') ?? '');
      if (!known || form.get('client_secret') !== out.clientSecret || form.get('redirect_uri') !== known.redirect || createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url') !== known.challenge) return json({ error: 'invalid_grant' }, 400);
      const { age = 0, nonce = known.nonce, aud = out.clientId, ...claims } = out.next, body = `${b64({ alg: 'RS256', kid })}.${b64({ iss: out.issuer, aud, iat: now, exp: now + 300, auth_time: now - age, nonce, ...claims })}`;
      return json({ access_token: 'x', token_type: 'Bearer', id_token: `${body}.${createSign('RSA-SHA256').update(body).sign(privateKey).toString('base64url')}` });
    }
    return json({}, 404);
  });
  await new Promise<void>(done => { server.listen(port, '127.0.0.1', done); });
  out.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return out;
}
