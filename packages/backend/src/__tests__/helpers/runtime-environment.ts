import { vi } from 'vite-plus/test';

export const RAILWAY_DATABASE_URL = 'postgresql://postgres:pw@postgres.railway.internal:5432/railway';

/**
 * Give this process the environment `resolveSentryEnvironment()` reads.
 *
 * Vitest sets VITEST=true and points DATABASE_URL at the localhost test database,
 * so a test restates the runtime it means rather than inheriting the runner's.
 * The baseline is the production shape, NODE_ENV unset included, so a case that
 * forgets to name its database can't quietly inherit the runner's localhost URL
 * and pass a "not production" assertion for the wrong reason.
 *
 * Undo it with `vi.unstubAllEnvs()`.
 */
export function stubRuntime(overrides: Record<string, string> = {}): void {
  const runtime = {
    NODE_ENV: '',
    SENTRY_ENVIRONMENT: '',
    VITEST: '',
    GITHUB_ACTIONS: '',
    DATABASE_URL: RAILWAY_DATABASE_URL,
    ...overrides,
  };
  for (const [name, value] of Object.entries(runtime)) {
    vi.stubEnv(name, value);
  }
}
