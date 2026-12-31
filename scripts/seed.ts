// Füllt eine leere Datenbank mit künstlichen Teilen, zum Entwickeln und Messen.
// PLM_DATABASE_URL=postgres://… npm run seed -- 100000
import { migrate } from '@plm/db';
import { installCatalog } from '@plm/db/catalog';
import { readMigrations } from '@plm/db/migrations';
import { openPg } from '@plm/db/pg';
import { diskFiles } from '../apps/server/src/stores.ts';
import { generateParts } from '@plm/testdata/generator';
import { diskAssets } from '@plm/testdata/disk-assets';
import { installSg200 } from '@plm/testdata/sg200';

const url = process.env.PLM_DATABASE_URL, parts = Number(process.argv[2] ?? 1000);
if (!url || !Number.isInteger(parts) || parts < 1 || parts > 1_000_000) throw new Error('Aufruf: PLM_DATABASE_URL=postgres://… npm run seed -- <Anzahl von 1 bis 1000000>');
const db = openPg({ url });
await migrate(db, readMigrations());
await installCatalog(db);
if (!(await db.query('select 1 as ok from part limit 1')).length) await installSg200(db, { assets: await diskAssets(), files: diskFiles(process.env.PLM_DATA_DIR ?? '.data') });
if ((await db.query("select 1 as ok from part where number = '200000'")).length) throw new Error('Diese Datenbank enthält schon künstliche Teile. Bitte eine leere verwenden.');
const { tops, ...made } = await generateParts(db, { parts, onProgress: console.log });
await db.exec('analyze');
console.log({ ...made, oberste: tops.length });
await db.close();
