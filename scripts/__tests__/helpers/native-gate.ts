import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect } from 'vitest';
import { parse } from 'yaml';

const repoRoot = resolve(import.meta.dirname, '../../..');
const nativeAction = parse(readFileSync(join(repoRoot, '.github/actions/mobile-native-gate/action.yml'), 'utf8')) as {
  runs: { steps: { id?: string; run?: string }[] };
};

export function nativeGateDecision(changedPath: string, platform = 'ios'): string {
  const directory = mkdtempSync(join(tmpdir(), 'ios-native-gate-'));
  try {
    const gitPath = join(directory, 'git');
    // Only git discovery is stubbed: execute the actual action's decision script,
    // including its pathspecs and platform condition, without network or installs.
    writeFileSync(
      gitPath,
      `#!/bin/bash
case "$1" in
  fetch) exit 0 ;;
  rev-parse) echo fixture-base ;;
  diff)
    while [ "$#" -gt 0 ] && [ "$1" != -- ]; do shift; done
    shift
    for pathspec in "$@"; do
      case "$CI_GATE_CHANGED_FILE" in
        $pathspec|"$pathspec"/*) echo "$CI_GATE_CHANGED_FILE"; exit 0 ;;
      esac
    done
    ;;
  *) echo "Unexpected git invocation: $*" >&2; exit 1 ;;
esac
`,
    );
    chmodSync(gitPath, 0o755);
    const decisionScript = nativeAction.runs.steps.find((step) => step.id === 'decide')?.run;
    expect(decisionScript).toBeDefined();
    const outputPath = join(directory, 'output');
    const result = spawnSync('bash', ['-c', decisionScript!], {
      cwd: directory,
      env: {
        ...process.env,
        PATH: `${directory}:${process.env.PATH}`,
        CI_GATE_CHANGED_FILE: changedPath,
        GITHUB_OUTPUT: outputPath,
        EVENT: 'pull_request',
        PLATFORM: platform,
        BASE_REF: 'main',
      },
      encoding: 'utf8',
      timeout: 5_000,
    });
    expect(result.error).toBeUndefined();
    expect(result.status, `${result.stdout}\n${result.stderr}`).toBe(0);
    return readFileSync(outputPath, 'utf8').trim();
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
