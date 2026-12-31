// Dieselben Tests gegen ein echtes PostgreSQL 19. Ohne PLM_TEST_PG startet das Skript dafür einen Docker-Container.
import { execFileSync, spawnSync } from 'node:child_process';

const NAME = 'plm-test-pg', PORT = 5439;
let url = process.env.PLM_TEST_PG;
if (!url) {
  const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim();
  if (!docker('ps', '-q', '-f', `name=^${NAME}$`)) {
    docker('run', '-d', '--rm', '--name', NAME, '-p', `127.0.0.1:${PORT}:5432`, '-e', 'POSTGRES_PASSWORD=test', 'postgres:19', '-c', 'fsync=off', '-c', 'max_connections=300');
    console.log('PostgreSQL 19 gestartet, Container', NAME);
  }
  for (let i = 0; ; i++) {
    if (spawnSync('docker', ['exec', NAME, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']).status === 0) break;
    if (i > 120) throw new Error('PostgreSQL ist nicht erreichbar');
    await new Promise(done => setTimeout(done, 500));
  }
  url = `postgres://postgres:test@127.0.0.1:${PORT}/postgres`;
}
const run = spawnSync('npx', ['vitest', 'run', ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, PLM_TEST_PG: url } });
process.exit(run.status ?? 1);
