/// <reference types="node" />

import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vite-plus/test';
import { parse } from 'yaml';

type Step = { name?: string; run?: string; env?: Record<string, string>; 'continue-on-error'?: boolean };
const workflow = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as {
  jobs: Record<string, { steps: (Step & { with?: { filters?: string } })[]; services?: Record<string, unknown> }>;
};
const job = workflow.jobs['db-migrations']!;
const step = job.steps.find(
  (candidate) => candidate.name === 'Verify once-off MoonBoard import admission, writer and artifact safety',
)!;
const filters = parse(
  workflow.jobs.changes!.steps.find((candidate) => candidate.with?.filters)?.with?.filters ?? '',
) as { dbMigrations: string[] };
const suites = [
  'packages/db/src/moonboard/__tests__/logbook.test.ts',
  'packages/db/src/moonboard/__tests__/lists.test.ts',
  'packages/db/src/moonboard/__tests__/migration.test.ts',
  'packages/db/src/moonboard/__tests__/dedup-alias-repair.test.ts',
  'packages/db/src/moonboard/__tests__/requests.test.ts',
  'packages/db/scripts/moonboard-logbook-identity.test.ts',
  'scripts/__tests__/pack-moonboard-import.test.mjs',
];

describe('once-off MoonBoard CI coverage', () => {
  it('runs native node:test suites explicitly with a disposable local test database', () => {
    expect(job.services?.postgres).toBeDefined();
    expect(step).toBeDefined();
    expect(step['continue-on-error']).toBeUndefined();
    const target = new URL(step.env!.MOONBOARD_TEST_DATABASE_URL!);
    expect(target.hostname).toBe('127.0.0.1');
    expect(target.pathname).toBe('/moonboard_user_import_test');
    expect(target.search).toBe('');
    expect(step.env).toMatchObject({
      PGHOST: target.hostname,
      PGPORT: target.port,
      PGDATABASE: target.pathname.slice(1),
    });
    expect(step.run).toContain('createdb "$PGDATABASE"');
    expect(step.run).toContain('vp exec node --import tsx --test');
    for (const suite of suites) {
      expect(step.run).toContain(suite);
    }
    // Every MoonBoard writer suite needs the test database, or its tests skip.
    for (const file of readdirSync('packages/db/src/moonboard/__tests__').filter((name) => name.endsWith('.test.ts'))) {
      expect(step.run).toContain(`packages/db/src/moonboard/__tests__/${file}`);
    }
    expect(step.run).not.toContain('--changed');
    expect(step.run).not.toContain('SKIP');
  });
  it('selects the native suites for importer, parity and packer changes and runs this contract unfiltered', () => {
    expect(filters.dbMigrations).toEqual(
      expect.arrayContaining([
        'packages/db/src/moonboard/**',
        'packages/db/scripts/moonboard-logbook-identity.test.ts',
        'packages/shared-schema/src/moonboard-import.ts',
        'scripts/pack-moonboard-import.mjs',
        'scripts/__tests__/pack-moonboard-import.test.mjs',
        'scripts/__tests__/ci-moonboard-migration-workflow.test.ts',
      ]),
    );
    expect(step.run).toContain(
      'vp test run --project scripts --reporter=agent scripts/__tests__/ci-moonboard-migration-workflow.test.ts',
    );
  });
});
