import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { parse as parseYaml } from 'yaml';

const repositoryRoot = resolve(import.meta.dirname, '../..');
const mobileRequire = createRequire(resolve(repositoryRoot, 'packages/mobile/package.json'));
const nativeRoot = dirname(mobileRequire.resolve('react-native/package.json'));
const scratchRoot = resolve(repositoryRoot, '.boardsesh/tmp');
let scratchDirectory: string;
let executable: string;

describe('React Native text-cache producer concurrency', () => {
  beforeAll(() => {
    mkdirSync(scratchRoot, { recursive: true });
    scratchDirectory = mkdtempSync(resolve(scratchRoot, 'text-cache-lock-'));
    executable = resolve(scratchDirectory, 'text-cache-lock');
    const compilation = spawnSync(
      process.env.CXX ?? 'c++',
      [
        '-std=c++20',
        '-pthread',
        '-I',
        resolve(nativeRoot, 'ReactCommon'),
        resolve(import.meta.dirname, 'fixtures/react-native-text-cache-lock.cpp'),
        '-o',
        executable,
      ],
      { encoding: 'utf8', timeout: 30_000 },
    );
    expect(compilation.error, compilation.stderr).toBeUndefined();
    expect(compilation.status, compilation.stderr).toBe(0);
  }, 35_000);

  afterAll(() => {
    if (scratchDirectory) {
      rmSync(scratchDirectory, { recursive: true, force: true });
    }
  });

  it.each([
    ['notification', 'lets a producer wait for another thread reading the cache'],
    ['winner', 'keeps a concurrent insertion and refreshes its LRU position'],
    ['exception', 'skips generators on hits and recovers after a generator throws'],
    ['eviction', 'copies returned values before concurrent eviction can invalidate them'],
    ['release', 'releases a discarded native wrapper after unlocking'],
  ])('%s: %s', (scenario) => {
    const execution = spawnSync(executable, [scenario], { encoding: 'utf8', timeout: 3_000 });
    expect(execution.error, `${scenario}: ${execution.error?.message}`).toBeUndefined();
    expect(execution.status, execution.stderr).toBe(0);
    expect(execution.stdout).toContain(`${scenario} passed`);
  });
});

it('runs the installed-header regression for native patch and C++ fixture changes in CI', () => {
  type WorkflowStep = { name?: string; run?: string; with?: { filters?: string } };
  const workflow = parseYaml(readFileSync(resolve(repositoryRoot, '.github/workflows/ci.yml'), 'utf8')) as {
    jobs: {
      changes: { steps: WorkflowStep[] };
      lint: { if: string; steps: WorkflowStep[] };
    };
  };
  const filterSource = workflow.jobs.changes.steps.find((step) => step.with?.filters)?.with?.filters;
  const filters = parseYaml(filterSource!) as { mobile: string[] };
  expect(filters.mobile).toContain('patches/**');
  expect(filters.mobile).toContain('scripts/__tests__/fixtures/react-native-text-cache-lock.cpp');
  expect(filters.mobile).toContain('scripts/__tests__/react-native-text-cache-lock.test.ts');
  expect(workflow.jobs.lint.if).toContain("needs.changes.outputs.mobile == 'true'");
  const nativeRegression = workflow.jobs.lint.steps.find(
    (step) => step.name === 'Test installed React Native text cache concurrency',
  );
  expect(nativeRegression?.run).toContain('scripts/__tests__/react-native-text-cache-lock.test.ts');
  expect(nativeRegression?.run).not.toContain('--changed');
});
