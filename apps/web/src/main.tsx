// Start auf dem Server: Daten über HTTP, Adressen wie /bauteile/17
import { startApp } from './app.tsx';
import { createHttpClient } from './client/http.ts';
import { pathRouter } from './router.ts';
import type { Auth, Person } from './session.tsx';

const post = async (path: string, body: object = {}) => { const r = await fetch(path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); if (!r.ok) throw new Error(String(r.status)); };
const auth: Auth = { users: async () => await (await fetch('/auth/users')).json() as Person[], signIn: userId => post('/auth/login', { userId }), signOut: () => post('/auth/logout') };
startApp({ client: createHttpClient(), auth, router: pathRouter() }, document.getElementById('root')!);
