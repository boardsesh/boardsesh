import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { prepareMigrations } from './dev-db-discover';
import { inheritedEnvironment } from '../packages/web/partner-oauth-e2e/server-environment';

async function prepare(): Promise<void> {
  const project = process.argv[2] ?? '';
  if (!/^partner-grant-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(project)) {
    throw new Error('Expected the disposable grant fixture’s Compose project name.');
  }
  const root = resolve(__dirname, '..');
  const environment = inheritedEnvironment(process.env) as NodeJS.ProcessEnv;
  const compose = ['--context', 'default', 'compose', '--project-name', project, '-f', 'docker-compose.yml'];
  const published = execFileSync('docker', [...compose, 'port', 'postgres', '5432'], {
    cwd: root,
    env: environment,
    encoding: 'utf8',
  });
  const port = /^127\.0\.0\.1:(\d+)$/.exec(published.trim())?.[1];
  if (!port) {
    throw new Error('The grant database must belong to this project and be bound to loopback.');
  }
  // The seeded image contains loginless synthetic social accounts from before
  // normalized email was required. Prepare them only inside this new volume.
  execFileSync(
    'docker',
    [...compose, 'exec', '-T', 'postgres', 'psql', '-X', '-v', 'ON_ERROR_STOP=1', '-U', 'postgres', '-d', 'main'],
    {
      cwd: root,
      env: environment,
      input: readFileSync(resolve(root, 'packages/web/e2e/fixtures/normalize-legacy-social-seeds.sql')),
      stdio: ['pipe', 'inherit', 'inherit'],
    },
  );
  const databaseUrl = `postgresql://postgres:password@127.0.0.1:${port}/main`;
  const dbDirectory = resolve(root, 'packages/db');
  // Use the seeded dev image's existing Drizzle ledger, just as db:up does.
  // Its default cutoff bootstrap uses port 5432; this project owns another port.
  await prepareMigrations(
    { source: 'local-standalone', host: '127.0.0.1', label: project, connectionString: databaseUrl },
    {
      installCutoffHelper: () =>
        execFileSync('vp', ['exec', 'tsx', 'scripts/bootstrap-sync-deletions-cutoff-development.ts', '--apply'], {
          cwd: dbDirectory,
          env: {
            ...environment,
            SYNC_CUTOFF_DEVELOPMENT_BOOTSTRAP: 'true',
            SYNC_CUTOFF_ADMIN_DATABASE_URL: databaseUrl,
          },
          stdio: 'inherit',
        }),
    },
  );
  execFileSync('vp', ['exec', 'tsx', 'scripts/ensure-dev-job-queue-schema.ts'], {
    cwd: dbDirectory,
    env: { ...environment, DATABASE_URL: databaseUrl },
    stdio: 'inherit',
  });
}
prepare().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
