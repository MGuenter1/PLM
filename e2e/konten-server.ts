// Server mit echter Anmeldung für den Browsertest: eigene Konten und ein nachgestelltes Firmenkonto. Daten liegen nur im Arbeitsspeicher.
import { createServer } from 'node:http';
import { ensureAdmin } from '@plm/core';
import { buildServer } from '@plm/server';
import { accountAuth } from '@plm/server/accounts';
import { companyLogin } from '@plm/server/oidc';
import { buildTemplates, startSystem } from '@plm/testdata/testing';
import { startProvider } from '../apps/server/test/anbieter.ts';

const PORT = 4177, home = `http://127.0.0.1:${PORT}`;
await buildTemplates();
const provider = await startProvider(4178), s = await startSystem({ freshProof: true });
provider.next = { sub: 'kai', name: 'Kai Konzern', email: 'kai@firma.example', groups: ['Pruefung'] };
const company = companyLogin({ issuer: provider.issuer, clientId: provider.clientId, clientSecret: provider.clientSecret, redirectUrl: `${home}/auth/oidc/callback`, label: 'Musterfirma' });
const auth = await accountAuth({ db: s.db, onPerson: s.app.reloadAccess, secret: 'nur-fuer-den-browsertest-0123456789', publicUrl: home, company, groupRoles: { Pruefung: ['approver', 'designer', 'bom'] } });
const server = await buildServer({ app: s.app, db: s.db, files: s.files, auth, web: 'apps/web/dist', publicUrl: home });
// Der Test holt sich hier, was im Betrieb `admin.ts` ausgibt, und ein Teil, das auf die Freigabe wartet
createServer((request, reply) => {
  const email = new URL(request.url!, home).searchParams.get('email')!;
  void (async () => {
    const { secret, userId } = await ensureAdmin(s.db, email, 'Chris Beispiel'), caller = { userId: s.user['dev:alle'] }, [area] = await s.db.query<{ id: number }>("select id from area where key = 'getriebe'");
    await s.db.query("insert into role_assignment (user_id, role_key) values ($1, 'approver') on conflict do nothing", [userId]);
    const { part, revision } = await s.app.call('partCreate', { body: { classKey: 'drehteil', areaId: area!.id, name: `Welle für ${email}`, attrs: { durchmesser: 20, laenge: 90, werkstoff: 'c45_c', masse: 0.25 } } }, caller);
    await s.app.call('revisionTransition', { id: revision.id, body: { version: 1, to: 'in_review' } }, caller);
    reply.end(JSON.stringify({ link: `${home}/einladung#${secret}`, partId: part.id }));
  })().catch((e: unknown) => { console.error(e); reply.statusCode = 500; reply.end(); });
}).listen(4179, '127.0.0.1');
await server.listen({ port: PORT, host: '127.0.0.1' });
console.log('Bereit', home);
