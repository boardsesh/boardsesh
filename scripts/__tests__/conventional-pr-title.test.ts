import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { parse } from 'yaml';

type Workflow = {
  on: unknown;
  permissions: unknown;
  jobs: Record<
    string,
    {
      if?: string;
      'runs-on': string;
      steps: Array<{
        if?: string;
        run?: string;
        'continue-on-error'?: boolean;
        env?: Record<string, string>;
        with?: Record<string, unknown>;
      }>;
    }
  >;
};

it('requires a conventional PR title on every edit, including forks and bots', () => {
  const titleCheck = parse(readFileSync('.github/workflows/conventional-pr-title.yml', 'utf8')) as Workflow;
  expect(titleCheck.on).toEqual({
    pull_request: { types: ['opened', 'edited', 'synchronize', 'reopened', 'ready_for_review'] },
  });
  expect(titleCheck.permissions).toEqual({ contents: 'read' });
  const job = titleCheck.jobs['conventional-pr-title'];
  expect(job.if).toBeUndefined();
  expect(job['runs-on']).toBe('ubuntu-latest');
  const step = job.steps.find((entry) => entry.run?.includes('--pr-title'));
  if (!step?.run) {
    throw new Error('Missing PR title validation step');
  }
  expect(step.if).toBeUndefined();
  expect(step['continue-on-error']).toBeUndefined();
  expect(step.env?.PR_TITLE).toBe('${{ github.event.pull_request.title }}');
  expect(step.run).toBe('node scripts/check-commit-message.ts --pr-title "$PR_TITLE"');
  // A new import must also be present in the dependency-free sparse checkout.
  const files = job.steps[0].with?.['sparse-checkout'];
  if (typeof files !== 'string') {
    throw new Error('Missing PR title checkout paths');
  }
  mkdirSync('.boardsesh', { recursive: true });
  const checkout = mkdtempSync(resolve('.boardsesh/title-check-'));
  onTestFinished(() => rmSync(checkout, { recursive: true, force: true }));
  for (const path of files.trim().split('\n')) {
    const source = path.replace(/^\//, '');
    const destination = resolve(checkout, source);
    if (!destination.startsWith(checkout + sep)) {
      throw new Error('Invalid PR title checkout path');
    }
    mkdirSync(dirname(destination), { recursive: true });
    writeFileSync(destination, readFileSync(source));
  }
  for (const [title, status] of [
    ['feat(mcp): plan a workout', 0],
    ['Merge branch main', 1],
    ['--range', 1],
    ['plain title', 1],
  ] as const) {
    const result = spawnSync('bash', ['-c', step.run], { cwd: checkout, env: { ...process.env, PR_TITLE: title } });
    expect(result.status).toBe(status);
  }
});
