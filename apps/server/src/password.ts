// Kennwörter: gespeichert wird nur das Ergebnis von scrypt, mit eigenem Salz je Konto. Werte nach der Empfehlung von OWASP.
import { randomBytes, scrypt, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import { ProblemError } from '@plm/core';

const N = 2 ** 15, R = 8, P = 3, LENGTH = 32, MIN = 12, MAX = 200, PARALLEL = 2, WAITING = 100;
const COMMON = ['passwort', 'password', 'kennwort', 'qwertz', 'qwerty', '123456', 'abcdef', 'geheim', 'willkommen', 'welcome'];

// Jede Prüfung braucht 32 MB und rund 100 ms. Ohne Grenze könnten viele Anmeldungen zugleich den Server lahmlegen.
let running = 0;
const queue: (() => void)[] = [];
async function derive(password: string, salt: Buffer, length: number, o: ScryptOptions): Promise<Buffer> {
  if (running >= PARALLEL) { if (queue.length >= WAITING) throw new ProblemError('too_many'); await new Promise<void>(go => { queue.push(go); }); } else running++;
  try { return await new Promise<Buffer>((done, fail) => { scrypt(password.normalize('NFKC'), salt, length, { ...o, maxmem: 256 * 1024 * 1024 }, (error, key) => { if (error) fail(error); else done(key); }); }); }
  finally { const next = queue.shift(); if (next) next(); else running--; }
}

export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  return ['scrypt', N, R, P, salt.toString('base64url'), (await derive(password, salt, LENGTH, { N, r: R, p: P })).toString('base64url')].join('$');
}
const DUMMY = ['scrypt', N, R, P, randomBytes(16).toString('base64url'), randomBytes(LENGTH).toString('base64url')].join('$');
/** Ohne Konto wird trotzdem gerechnet: die Dauer verrät nicht, ob es die Adresse gibt. */
export async function checkPassword(password: string, stored: string | undefined): Promise<boolean> {
  const [, n, r, p, salt = '', hash = ''] = (stored ?? DUMMY).split('$'), wanted = Buffer.from(hash, 'base64url');
  const got = await derive(password.slice(0, MAX), Buffer.from(salt, 'base64url'), wanted.length, { N: Number(n), r: Number(r), p: Number(p) });
  return timingSafeEqual(got, wanted) && stored !== undefined;
}

/** Länge schützt mehr als Sonderzeichen. Abgelehnt wird nur, was sich leicht erraten lässt. */
export function demandGood(password: string, about: readonly (string | null)[]): void {
  const wrong = (code: string, de: string, en: string) => new ProblemError('validation', { text: { de, en }, fields: [{ path: 'password', code, message: { de, en } }] });
  if ([...password].length < MIN) throw wrong('min_length', `Das Kennwort braucht mindestens ${MIN} Zeichen. Gut sind mehrere Wörter hintereinander.`, `The password needs at least ${MIN} characters. Several words in a row work well.`);
  if (password.length > MAX) throw wrong('max_length', `Höchstens ${MAX} Zeichen.`, `At most ${MAX} characters.`);
  const text = password.toLowerCase(), own = about.flatMap(a => a?.toLowerCase().split(/[\s@.]+/) ?? []).filter(w => w.length >= 4);
  // Was nach dem Streichen leicht zu ratender Teile übrig bleibt, muss noch lang genug sein
  let rest = text;
  for (const word of [...COMMON, ...own]) rest = rest.replaceAll(word, '');
  if (rest.length < 6 || new Set(text).size < 5) throw wrong('weak', 'Dieses Kennwort ist leicht zu erraten. Bitte ein anderes wählen.', 'This password is easy to guess. Please choose another one.');
}
