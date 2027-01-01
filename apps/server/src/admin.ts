// Erstes Konto und Notzugang: legt die Person mit Administration in allen Bereichen an oder entsperrt sie und nennt einen einmaligen Link zum Festlegen des Kennworts.
//   node apps/server/src/admin.ts <E-Mail> [Name]
import { ensureAdmin } from '@plm/core';
import { migrate } from '@plm/db';
import { installCatalog } from '@plm/db/catalog';
import { readMigrations } from '@plm/db/migrations';
import { openPg } from '@plm/db/pg';
import { readSignIn } from './settings.ts';

const [email = '', ...name] = process.argv.slice(2), fail = (text: string): never => { console.error(text); process.exit(1); };
if (!/^[^\s@]+@[^\s@]+$/.test(email)) fail('Aufruf: node apps/server/src/admin.ts <E-Mail> [Name]');
if (!process.env.PLM_DATABASE_URL) fail('PLM_DATABASE_URL fehlt.');
const { publicUrl, local } = readSignIn(process.env, text => console.error(text)), db = openPg({ url: process.env.PLM_DATABASE_URL!, max: 2 });
try {
  await migrate(db, readMigrations());
  await installCatalog(db);
  const made = await ensureAdmin(db, email, name.join(' '));
  console.log(`${made.created ? 'Konto angelegt' : 'Konto gefunden'}: ${email}, Administration in allen Bereichen.`);
  console.log(local ? `Kennwort festlegen, der Link gilt einmal und bis ${new Date(made.expiresAt).toLocaleString('de-DE')}:\n${publicUrl}/einladung#${made.secret}` : 'Kennwörter sind abgeschaltet (PLM_LOCAL_LOGIN=0). Die Person meldet sich mit dem Firmenkonto zu dieser E-Mail-Adresse an.');
} finally { await db.close(); }
