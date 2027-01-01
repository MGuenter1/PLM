// Anmeldung am Server. Sie läuft über /auth/* und gehört nicht zum Vertrag.
import type { Auth, Person, SignInWays } from '../session.tsx';
import { ClientError, isProblem, offline } from './error.ts';

async function ask<T>(path: string, body?: object): Promise<T> {
  const response = await fetch(path, body ? { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}).catch(() => null), data = await response?.json().catch(() => null) as unknown;
  if (!response?.ok) throw new ClientError(isProblem(data) ? data : offline());
  return data as T;
}
export const createAuth = (): Auth => {
  const ways = () => ask<SignInWays>('/auth/session');
  return {
    users: async () => (await ways()).mode === 'choose' ? ask<Person[]>('/auth/users') : [],
    signIn: async userId => { await ask('/auth/login', { userId }); },
    signOut: async everywhere => { await ask('/auth/logout', { everywhere: !!everywhere }); },
    accounts: {
      ways, own: async () => (await ways()).mode === 'choose' ? { password: false, company: false } : ask('/auth/me'),
      login: async (email, password) => { await ask('/auth/login', { email, password }); },
      invite: secret => ask('/auth/invite', { secret }),
      setPassword: async (by, password) => { await ask('/auth/password', { ...by, password }); },
      confirm: async password => (await ask<{ token: string }>('/auth/confirm', { password })).token,
      companyUrl: ({ to = '/', confirm }) => `/auth/oidc/start?${new URLSearchParams(confirm ? { confirm: '1' } : { to })}`,
    },
  };
};
