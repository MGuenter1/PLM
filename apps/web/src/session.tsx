import { createContext, useContext, useEffect, useMemo, useSyncExternalStore, type AnchorHTMLAttributes, type ReactNode } from 'react';
import { useQuery, type UseQueryOptions } from '@tanstack/react-query';
import type { Client, Config, Input, Output, Problem, RouteName } from '@plm/contracts';
import { lookup } from '@plm/core/attributes';
import type { Locale } from '@plm/core/naming';
import { ClientError } from './client/error.ts';
import type { Place, Router } from './router.ts';
import { de, type TextKey } from './texts/de.ts';
import { en } from './texts/en.ts';

export type Translate = (key: TextKey, values?: Record<string, string | number>) => string;
export const translator = (locale: Locale): Translate => { const texts = locale === 'en' ? en : de; return (key, values) => values ? texts[key].replace(/\{(\w+)\}/g, (_, name: string) => String(values[name] ?? '')) : texts[key]; };

export interface Person { id: number; name: string; roles: string[] }
/** Wie sich jemand anmeldet, ist je Umfeld verschieden: Sitzung auf dem Server, Auswahl in der Vorschau. */
export interface Auth { /** Auswahl ohne Kennwort, im Betrieb leer */ users(): Promise<Person[]>; signIn(userId: number): Promise<void>; signOut?(everywhere?: boolean): Promise<void>; /** Konten mit Kennwort oder Firmenkonto, fehlt in der Vorschau */ accounts?: Accounts }
/** `company` ist der Name am Knopf für das Firmenkonto, `note` ein Grund, warum es dort eben nicht geklappt hat. */
export interface SignInWays { mode: 'choose' | 'account'; local?: boolean; company?: string; note?: { de: string; en?: string } }
export interface Accounts {
  ways(): Promise<SignInWays>; /** was die angemeldete Person benutzen kann */ own(): Promise<{ password: boolean; company: boolean; email?: string }>;
  login(email: string, password: string): Promise<void>; invite(secret: string): Promise<{ name: string; email: string | null }>; setPassword(by: { secret: string } | { current: string }, password: string): Promise<void>;
  /** Nachweis für eine Freigabe */ confirm(password: string): Promise<string>; companyUrl(o: { to?: string; confirm?: boolean }): string;
}
export interface Preview { kept: boolean; reset(): Promise<void> }
export interface Session { client: Client; auth: Auth; router: Router; preview?: Preview | undefined; config: Config; look: ReturnType<typeof lookup>; locale: Locale; t: Translate; /** Beschriftung in der gewählten Sprache */ label(text: { de: string; en?: string | undefined } | undefined): string }

const Context = createContext<Session | null>(null);
export function SessionProvider({ children, config, ...rest }: Omit<Session, 'look' | 'locale' | 't' | 'label'> & { children: ReactNode }) {
  const { client, auth, router, preview } = rest;
  const session = useMemo((): Session => { const locale = config.me.locale; return { client, auth, router, preview, config, locale, look: lookup(config), t: translator(locale), label: text => !text ? '' : locale === 'en' && text.en ? text.en : text.de }; }, [client, auth, router, preview, config]);
  return <Context value={session}>{children}</Context>;
}
export function useSession(): Session { const s = useContext(Context); if (!s) throw new Error('Sitzung fehlt'); return s; }
export const usePlace = (router: Router): Place => useSyncExternalStore(router.subscribe, router.get);

/** Ruft eine lesende Route. Der erste Teil des Schlüssels sagt, welche Live-Meldung die Antwort veralten lässt. */
export function useCall<N extends RouteName>(topic: 'part' | 'config' | 'job' | 'notification', name: N, input: Input<N>, options: Omit<UseQueryOptions<Output<N>, ClientError>, 'queryKey' | 'queryFn'> = {}) {
  const { client } = useSession();
  return useQuery<Output<N>, ClientError>({ queryKey: [topic, name, input], queryFn: ({ signal }) => client.call(name, input, { signal }), ...options });
}
export const problemOf = (error: unknown): Problem | null => error instanceof ClientError ? error.problem : null;

/** Bereiche, in denen diese Person Bauteile ändern darf */
export const editAreas = ({ config }: Pick<Session, 'config'>) => config.areas.filter(a => a.active && config.me.grants.some(g => (g.areaId === null || g.areaId === a.id) && g.permissions.includes('part.edit')));

export function Link({ to, query = {}, onClick, ...rest }: { to: string[]; query?: Record<string, string> } & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'>) {
  const { router } = useSession(), place: Place = { path: to, query };
  return <a {...rest} href={router.href(place)} onClick={event => {
    onClick?.(event);
    if (event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    router.go(place);
  }} />;
}
/** Titel im Reiter des Browsers. Jede Seite setzt ihn, damit offene Reiter und der Verlauf unterscheidbar sind. */
export function useTitle(title: string | undefined): void { useEffect(() => { document.title = title ? `${title} · PLM` : 'PLM'; }, [title]); }
