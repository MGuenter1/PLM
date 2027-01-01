// Fachlogik kennt weder Node noch Browser. Deshalb wird packages/core ohne DOM und ohne Node-Typen geprüft.
// Hier steht das Wenige, das es in beiden Umgebungen gleich gibt. Mehr kommt nur mit gutem Grund hinzu.
interface ReadableStream<R = unknown> { getReader(): { read(): Promise<{ done: boolean; value: R | undefined }>; releaseLock(): void; cancel(reason?: unknown): Promise<void> } }
interface AbortSignal { readonly aborted: boolean; readonly reason: unknown }
interface Blob { readonly size: number; readonly type: string; arrayBuffer(): Promise<ArrayBuffer>; slice(start?: number, end?: number): Blob }
interface HTMLCanvasElement { width: number; height: number }
type KeyUse = 'encrypt' | 'decrypt' | 'sign' | 'verify' | 'deriveBits';
interface CryptoKey { readonly type: string }
declare const crypto: {
  randomUUID(): string; getRandomValues(into: Uint8Array): Uint8Array;
  readonly subtle: {
    digest(how: 'SHA-256', data: Uint8Array): Promise<ArrayBuffer>; importKey(form: 'raw', key: Uint8Array, how: object | string, extractable: boolean, uses: KeyUse[]): Promise<CryptoKey>;
    sign(how: string, key: CryptoKey, data: Uint8Array): Promise<ArrayBuffer>; encrypt(how: object, key: CryptoKey, data: Uint8Array): Promise<ArrayBuffer>; decrypt(how: object, key: CryptoKey, data: Uint8Array): Promise<ArrayBuffer>;
  };
};
declare const performance: { now(): number };
declare const console: { log(...a: unknown[]): void; warn(...a: unknown[]): void; error(...a: unknown[]): void };
declare function setTimeout(run: () => void, ms?: number): unknown;
declare function clearTimeout(id: unknown): void;
declare class TextEncoder { encode(text: string): Uint8Array }
declare class TextDecoder { constructor(label?: string, options?: { fatal?: boolean }); decode(bytes: Uint8Array): string }
declare class URL { constructor(text: string); readonly protocol: string; readonly hostname: string; readonly username: string; readonly password: string; readonly href: string }
