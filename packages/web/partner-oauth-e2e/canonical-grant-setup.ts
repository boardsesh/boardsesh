import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import type { FullConfig } from '@playwright/test';
import { startPartnerStack } from './global-setup';
import { inheritedEnvironment } from './server-environment';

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
    // Run under tsx: the shared migration script uses import.meta.url, which
    // Playwright cannot load in this CommonJS global setup.
    execFileSync('vp', ['exec', 'tsx', 'partner-oauth-e2e/prepare-canonical-grant.ts', project], {
      cwd: resolve(root, 'packages/web'),
      env: environment,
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
