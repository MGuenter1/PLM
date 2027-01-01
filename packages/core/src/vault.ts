// Was nur mit dem Schlüssel des Servers geht: das Protokoll siegeln und gespeicherte Geheimnisse verschlüsseln.
// Ohne Schlüssel, etwa in der Vorschau, sind Siegel einfache Prüfsummen und nichts wird verschlüsselt.
import { ProblemError } from './problem.ts';
import { toHex } from './secret.ts';

export interface Vault { /** Kennung des Schlüssels, `null` ohne Schlüssel. Verrät nichts über ihn. */ keyId: string | null; seal(text: string): Promise<string>; lock(text: string): Promise<string>; open(stored: string): Promise<string> }
const PREFIX = 'enc1:', bytes = (text: string) => new TextEncoder().encode(text);
const fromHex = (text: string) => Uint8Array.from(text.match(/../g) ?? [], x => parseInt(x, 16));
const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(text)));

export async function createVault(secret?: string): Promise<Vault> {
  if (!secret) return { keyId: null, seal: async text => toHex(await digest(text)), lock: async text => text, open: async text => text };
  // Je Zweck ein eigener Schlüssel, abgeleitet aus dem einen Geheimnis des Servers
  const root = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const derive = async (purpose: string) => new Uint8Array(await crypto.subtle.sign('HMAC', root, bytes(`plm/${purpose}`)));
  const mac = await crypto.subtle.importKey('raw', await derive('siegel'), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const aes = await crypto.subtle.importKey('raw', await derive('geheimnis'), 'AES-GCM', false, ['encrypt', 'decrypt']);
  return {
    keyId: toHex(await derive('kennung')).slice(0, 16),
    seal: async text => toHex(new Uint8Array(await crypto.subtle.sign('HMAC', mac, bytes(text)))),
    async lock(text) {
      const iv = crypto.getRandomValues(new Uint8Array(12));
      return `${PREFIX}${toHex(iv)}:${toHex(new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aes, bytes(text))))}`;
    },
    async open(stored) {
      if (!stored.startsWith(PREFIX)) return stored;   // vor AP14 gespeichert
      const [iv = '', data = ''] = stored.slice(PREFIX.length).split(':');
      try { return new TextDecoder().decode(new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromHex(iv) }, aes, fromHex(data)))); }
      catch { throw new ProblemError('validation', { text: { de: 'Das gespeicherte Geheimnis passt nicht zum Schlüssel dieses Servers (PLM_SECRET). Bitte neu anlegen.', en: 'The stored secret does not match the key of this server (PLM_SECRET). Please create it again.' } }); }
    },
  };
}
