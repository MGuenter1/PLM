// Zufall und Prüfsummen für Zugänge. In der Datenbank steht von einem Geheimnis nur die Prüfsumme.
export const toHex = (bytes: Uint8Array): string => Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
/** 256 Bit Zufall. Der Vorsatz macht einen Schlüssel erkennbar, falls er versehentlich irgendwo landet. */
export const randomSecret = (prefix = ''): string => prefix + toHex(crypto.getRandomValues(new Uint8Array(32)));
/** Für zufällige Geheimnisse genügt eine schnelle Prüfsumme. Kennwörter brauchen eine langsame, siehe `apps/server/src/password.ts`. */
export const hashSecret = async (text: string): Promise<string> => toHex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))));
