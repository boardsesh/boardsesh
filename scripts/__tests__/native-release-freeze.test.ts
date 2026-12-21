/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface Step {
  name?: string;
  id?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
}

function jobSteps(workflow: string, job: string): Step[] {
  const source = readFileSync(`.github/workflows/${workflow}.yml`, 'utf8');
  return parse(source).jobs[job].steps;
}

const coordinator = jobSteps('mobile-native-release', 'coordinate');
const command = coordinator.find((step) => step.id === 'native')!;

function plan(action: string, frozen: boolean, apply = false) {
  // Execute the workflow's actual shell branch, recording the CLI args without Git or store access.
  return spawnSync('bash', ['-e', '-c', 'node() { echo "$@"; }\n' + command.run], {
    env: {
      NODE_ENV: 'test',
      ACTION: action,
      NATIVE_FROZEN: String(frozen),
      APPLY_BASELINE: String(apply),
      TARGET_VERSION: '2.9.1',
      EXPECTED_STAMP_SHA: 'stamp',
      BASELINE_SHA: 'source',
    },
    encoding: 'utf8',
  });
}

describe('native release freeze', () => {
  it('keeps scheduled recovery and push events read-only while still resolving main', () => {
    expect(command.env?.NATIVE_FROZEN).toBe("${{ vars.MOBILE_NATIVE_FREEZE == 'true' }}");
    expect(coordinator.find((step) => step.id === 'push_token')?.if).toContain("vars.MOBILE_NATIVE_FREEZE != 'true'");
    expect(plan('coordinate', true).stdout.trim()).toMatch(/coordinate --dry-run$/);
    expect(plan('coordinate', false).stdout.trim()).toMatch(/mobile-native-release[.]ts coordinate$/);
    expect(plan('plan', true).stdout.trim()).toMatch(/coordinate --dry-run$/);
    const drift = coordinator.find((step) => step.name?.includes('Report native drift'));
    expect(drift?.if).toContain("steps.native.outputs.changed == 'true'");
    expect(drift?.run).toContain('exit 1');
  });

  it.each(['baseline', 'restore-version'])('allows %s planning and blocks writes', (action) => {
    expect(plan(action, true).status).toBe(0);
    const blocked = plan(action, true, true);
    expect(blocked.status).toBe(1);
    expect(blocked.stdout).not.toContain('mobile-native-release.ts');
    expect(plan(action, false, true).stdout).toContain('--apply');
  });

  it.each(['ios-testflight-rn', 'android-apk-rn'])('blocks even a forced %s upload before signing', (workflow) => {
    const steps = jobSteps(workflow, 'gate');
    const check = steps.find((step) => step.name === 'Enforce native build freeze')!;
    expect(steps.findIndex((step) => step.id === 'fp')).toBeGreaterThanOrEqual(0);
    expect(steps.indexOf(check)).toBeGreaterThan(steps.findIndex((step) => step.id === 'fp'));
    expect(check.if).toBe("vars.MOBILE_NATIVE_FREEZE == 'true' && steps.fp.outputs.should_build == 'true'");
    expect(check.run).toContain('exit 1');
  });

  it('posts a failing check before failing the PR job, including an unavailable comparison', () => {
    const steps = jobSteps('mobile-ota-check', 'ota-check');
    const publish = steps.find((step) => step.name === 'Publish the check-run')!;
    expect(steps.find((step) => step.id === 'ota')?.env?.MOBILE_NATIVE_FREEZE).toBe(
      "${{ vars.MOBILE_NATIVE_FREEZE == 'true' }}",
    );
    expect(publish.env?.CHECK_CONCLUSION).toContain(
      "vars.MOBILE_NATIVE_FREEZE == 'true' && steps.base.outputs.ref == 'main' && 'failure'",
    );
    expect(publish.with?.script).toMatch(/await github\.rest\.checks\.create[\s\S]+core\.setFailed/);
  });
});
