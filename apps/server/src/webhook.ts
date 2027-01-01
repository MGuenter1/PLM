// Verschickt Webhooks. Die Adresse stammt von einem Menschen und kann überallhin zeigen, deshalb wird das Ziel geprüft, bevor eine Verbindung entsteht:
// Der Name wird einmal aufgelöst und genau diese Adresse benutzt. Ein Name, der beim zweiten Mal ins eigene Netz zeigt, hilft also nichts.
import { createHmac } from 'node:crypto';
import { lookup as resolve } from 'node:dns/promises';
import { request as http } from 'node:http';
import { request as https } from 'node:https';
import { BlockList, isIP } from 'node:net';
import type { WebhookSender } from '@plm/core/runtime';

const list = (v4: [string, number][], v6: [string, number][]) => { const out = new BlockList(); for (const [a, n] of v4) out.addSubnet(a, n, 'ipv4'); for (const [a, n] of v6) out.addSubnet(a, n, 'ipv6'); return out; };
/** Eigenes Netz: nur mit Freigabe */
const INTERNAL = list([['10.0.0.0', 8], ['172.16.0.0', 12], ['192.168.0.0', 16], ['127.0.0.0', 8], ['100.64.0.0', 10]], [['fc00::', 7], ['::1', 128]]);
/** Nie erlaubt: Zugangsdaten von Cloud-Rechnern, Rundsendungen, reservierte und übersetzte Adressen */
const NEVER = list([['0.0.0.0', 8], ['169.254.0.0', 16], ['192.0.0.0', 24], ['192.0.2.0', 24], ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4], ['100.100.100.200', 32]], [['::', 128], ['fe80::', 10], ['fec0::', 10], ['ff00::', 8], ['64:ff9b::', 96], ['64:ff9b:1::', 48], ['2002::', 16], ['2001::', 32], ['2001:db8::', 32], ['fd00:ec2::254', 128]]);
export function placeOf(address: string): 'internal' | 'never' | 'outside' {
  const family = isIP(address) === 6 ? 'ipv6' : 'ipv4';
  return NEVER.check(address, family) ? 'never' : INTERNAL.check(address, family) ? 'internal' : 'outside';
}
/** Wert der Kopfzeile X-PLM-Signature. Der Empfänger rechnet dasselbe und verwirft alte Zeitstempel. */
export const signatureOf = (secret: string, body: string, seconds: number) => `t=${seconds},v1=${createHmac('sha256', secret).update(`${seconds}.${body}`).digest('hex')}`;

const fail = (de: string, en: string) => ({ status: 0, error: { de, en } });
export const sendWebhook = ({ timeoutMs = 10_000, find = (host: string) => resolve(host, { all: true }) } = {}): WebhookSender => async ({ url, secret, body, allowInternal, id }) => {
  const target = new URL(url), host = target.hostname.replace(/^\[|\]$/g, '');
  let all: { address: string; family: number }[];
  try { all = isIP(host) ? [{ address: host, family: isIP(host) }] : await find(host); } catch { return fail(`Der Name ${host} ist nicht bekannt.`, `The name ${host} is unknown.`); }
  // Zeigt ein Name auch nur teilweise ins eigene Netz, gilt er als eigenes Netz
  const places = all.map(a => placeOf(a.address));
  if (!all.length || places.includes('never')) return fail('Diese Adresse ist als Ziel nicht erlaubt.', 'This address is not allowed as a target.');
  if (!allowInternal && places.includes('internal')) return fail('Die Adresse liegt im eigenen Netz. Das muss die Administration erst freigeben.', 'The address is in your own network. An administrator has to allow this first.');
  if (target.protocol !== 'https:' && !(allowInternal && target.protocol === 'http:')) return fail('Die Adresse muss mit https:// beginnen.', 'The address must start with https://.');
  const { address, family } = all[0]!, seconds = Math.floor(Date.now() / 1000);
  return new Promise(done => {
    const call = (target.protocol === 'https:' ? https : http)({
      host: address, family, port: target.port || (target.protocol === 'https:' ? 443 : 80), path: `${target.pathname}${target.search}`, method: 'POST', agent: false, signal: AbortSignal.timeout(timeoutMs),
      ...(target.protocol === 'https:' && !isIP(host) && { servername: host }),
      headers: { host: target.host, 'content-type': 'application/json; charset=utf-8', 'content-length': Buffer.byteLength(body), 'user-agent': 'PLM-Webhook/1', 'x-plm-delivery': id, 'x-plm-signature': signatureOf(secret, body, seconds) },
    }, response => { response.destroy(); done({ status: response.statusCode ?? 0 }); });   // die Antwort selbst interessiert niemanden
    call.on('error', e => done(e.name === 'AbortError' || e.name === 'TimeoutError' ? fail(`Keine Antwort in ${timeoutMs / 1000} Sekunden.`, `No response within ${timeoutMs / 1000} seconds.`) : /CERT|SELF_SIGNED|ALTNAME|ISSUER/.test((e as { code?: string }).code ?? '') ? fail('Das Zertifikat der Adresse ist ungültig.', 'The certificate of this address is not valid.') : fail('Die Adresse ist nicht erreichbar.', 'The address cannot be reached.')));
    call.end(body);
  });
};
