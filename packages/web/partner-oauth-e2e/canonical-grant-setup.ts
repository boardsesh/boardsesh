import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { FullConfig } from '@playwright/test';
import { startPartnerStack } from './global-setup';
import { inheritedEnvironment } from './server-environment';
import { prepareMigrations } from '../../../scripts/dev-db-discover';

// The credential fixture changes database grants and cluster-wide LOGINs. Give
// this run a new Compose project and volume, even if a dev database is running.
const portOverrides = `services:
  postgres:
    ports: !override ["127.0.0.1::5432"]
  redis:
    ports: !override ["127.0.0.1::6379"]
`;

export default async function setup(config: FullConfig) {
  const root = resolve(__dirname, '../../..');
  const project = `partner-grant-${randomUUID()}`;
  const environment = inheritedEnvironment(process.env) as NodeJS.ProcessEnv;
  const compose = (...args: string[]) =>
    execFileSync(
      'docker',
      ['--context', 'default', 'compose', '--project-name', project, '-f', 'docker-compose.yml', '-f', '-', ...args],
      {
        cwd: root,
        env: environment,
        input: portOverrides,
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'inherit'],
      },
    );
  function port(service: string, containerPort: string): string {
    const mapping = /^127\.0\.0\.1:(\d+)$/.exec(compose('port', service, containerPort).trim());
    if (!mapping) throw new Error(`The disposable ${service} port must be bound to loopback.`);
    return mapping[1];
  }

  try {
    compose('up', '--detach', '--wait', 'postgres', 'redis');
    const databaseUrl = `postgresql://postgres:password@127.0.0.1:${port('postgres', '5432')}/main`;
    const redisUrl = `redis://127.0.0.1:${port('redis', '6379')}`;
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
    const stop = await startPartnerStack(config, { databaseUrl, redisUrl });
    return async () => {
      try {
        await stop();
      } finally {
        compose('down', '--volumes');
      }
    };
  } catch (error) {
    compose('down', '--volumes');
    throw error;
  }
}
