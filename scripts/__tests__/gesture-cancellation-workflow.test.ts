/// <reference types="node" />

import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const runner = 'scripts/check-gesture-cancellation-native.ts';
const fixture = 'scripts/__tests__/fixtures/gesture-cancellation.kt';
const workflow = parse(readFileSync('.github/workflows/android-pr-rn.yml', 'utf8')) as {
  on: { pull_request: { paths: string[] } };
  jobs: Record<string, { steps: { name?: string; run?: string }[] }>;
};
const action = parse(readFileSync('.github/actions/mobile-native-gate/action.yml', 'utf8')) as {
  runs: { steps: { name?: string; run?: string }[] };
};
const decide = action.runs.steps.find((step) => step.name === 'Decide whether to build')!.run!;

describe('Android gesture native regression coverage', () => {
  it('runs the installed Kotlin fixture explicitly in the native test job', () => {
    expect(workflow.jobs['robolectric-tests'].steps).toContainEqual({
      name: 'Run the installed RNGH cancellation regression',
      run: `vp exec tsx ${runner}`,
    });
  });

  it.each([runner, fixture])('starts the workflow for a change to %s', (path) => {
    expect(workflow.on.pull_request.paths).toContain(path);
  });

  it.each([runner, fixture])('forces the native job for a fingerprint-neutral change to %s', (path) => {
    const scratch = mkdtempSync(join(tmpdir(), 'boardsesh-gesture-native-gate-'));
    const output = join(scratch, 'output');
    try {
      // Execute the actual composite's decision script. Git reports exactly one
      // changed file; a guard that falls through to the native-input screen skips.
      execFileSync(
        'bash',
        [
          '-c',
          `
        git() {
          case "$1" in
            fetch) return 0 ;;
            rev-parse) printf 'base-sha\\n' ;;
            diff)
              for argument in "$@"; do
                if [ "$argument" = "$TEST_CHANGED_PATH" ]; then
                  printf '%s\\n' "$TEST_CHANGED_PATH"
                  return 0
                fi
              done ;;
          esac
        }
        ${decide}
      `,
        ],
        {
          env: {
            ...process.env,
            PLATFORM: 'android',
            EVENT: 'pull_request',
            BASE_REF: 'main',
            GITHUB_OUTPUT: output,
            TEST_CHANGED_PATH: path,
          },
          encoding: 'utf8',
          timeout: 10_000,
        },
      );
      expect(readFileSync(output, 'utf8')).toContain('should_build=true');
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  });
});
