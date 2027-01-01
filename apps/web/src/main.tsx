// Start auf dem Server: Daten über HTTP, Adressen wie /bauteile/17
import { signedOut, startApp } from './app.tsx';
import { createAuth } from './client/auth.ts';
import { createHttpClient } from './client/http.ts';
import { pathRouter } from './router.ts';

startApp({ client: createHttpClient({ onSignedOut: signedOut }), auth: createAuth(), router: pathRouter() }, document.getElementById('root')!);
