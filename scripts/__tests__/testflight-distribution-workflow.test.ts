import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { NATIVE_WORKFLOWS, nativeRecoveryDecision } from '../lib/native-release';

type WorkflowStep = {
  name?: string;
  'continue-on-error'?: boolean;
  id?: string;
  uses?: string;
  run?: string;
  if?: string;
  with?: Record<string, unknown>;
  env?: Record<string, unknown>;
};
type Workflow = {
  name: string;
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  concurrency: Record<string, unknown>;
  jobs: Record<
    string,
    { if?: string; env?: Record<string, string>; 'runs-on': string; 'timeout-minutes': number; steps: WorkflowStep[] }
  >;
};
function workflow(name: string): Workflow {
  return parse(readFileSync(`.github/workflows/${name}`, 'utf8')) as Workflow;
}

const native = workflow('ios-testflight-rn.yml');
const nativeSteps = native.jobs['build-and-upload'].steps;

describe('TestFlight runner recovery', () => {
  const retry = nativeSteps.find((step) => step.id === 'slow_runner')!;
  const sourceSha = 'a'.repeat(40);

  function simulate(podSeconds: number, gemSeconds: number, dispatchStatus = 0) {
    const directory = mkdtempSync(join(tmpdir(), 'testflight-retry-'));
    const output = join(directory, 'output');
    try {
      writeFileSync(output, '');
      const script = `
        gh() { printf '%s\\n' "$*" >&2; return "$DISPATCH_STATUS"; }
        ${retry.run}
      `;
      const result = spawnSync('/bin/bash', ['-e', '-c', script], {
        encoding: 'utf8',
        env: {
          PATH: '/nonexistent',
          POD_SECONDS: String(podSeconds),
          GEM_SECONDS: String(gemSeconds),
          DISPATCH_STATUS: String(dispatchStatus),
          GITHUB_OUTPUT: output,
          GITHUB_REPOSITORY: 'owner/repo',
          NATIVE_SOURCE_SHA: sourceSha,
          BUILD_NUMBER_OFFSET: '120000',
        },
      });
      return { status: result.status, command: result.stderr.trim(), output: readFileSync(output, 'utf8').trim() };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  it('checks both installs before credentials and never requeues forced builds, reruns or a replacement', () => {
    expect(native.on).toMatchObject({
      workflow_dispatch: { inputs: { slow_runner_retry: { type: 'boolean', default: false } } },
    });
    for (const id of ['pods', 'gems']) {
      const install = nativeSteps.find((step) => step.id === id)!;
      expect(nativeSteps.indexOf(install)).toBeLessThan(nativeSteps.indexOf(retry));
      expect(install.run).toContain('echo "seconds=$SECONDS" >> "$GITHUB_OUTPUT"');
    }
    expect(nativeSteps.indexOf(retry)).toBeLessThan(
      nativeSteps.findIndex((step) => step.name === 'Setup App Store Connect API key'),
    );
    expect(retry.if).toBe("${{ !inputs.force_native && !inputs.slow_runner_retry && github.run_attempt == '1' }}");
    expect(retry.env).toMatchObject({
      GH_TOKEN: '${{ github.token }}',
      POD_SECONDS: '${{ steps.pods.outputs.seconds }}',
      GEM_SECONDS: '${{ steps.gems.outputs.seconds }}',
    });
    expect(native.jobs['build-and-upload'].env?.BUILD_NUMBER_OFFSET).toBe(
      "${{ inputs.build_number_offset || '100000' }}",
    );
    expect(retry['continue-on-error']).toBeUndefined();
    expect(nativeSteps.find((step) => step.name === 'Notify deployments channel of failure')?.if).toBe(
      "failure() && steps.slow_runner.outputs.queued != 'true'",
    );
  });

  it('blocks a failed-job rerun from signing with a pre-replacement gate decision', () => {
    expect(native.jobs.gate).toMatchObject({ outputs: { attempt: '${{ github.run_attempt }}' } });
    expect(native.jobs['build-and-upload'].if).toBe(
      "needs.gate.outputs.should_build == 'true' && github.ref == 'refs/heads/main' && " +
        '(inputs.force_native || needs.gate.outputs.attempt == github.run_attempt)',
    );
  });

  it.each([
    [199, 53],
    [209, 115],
    [235, 74],
  ])('keeps the Mac for installs of %is and %is', (pods, gems) => {
    expect(simulate(pods, gems)).toEqual({ status: 0, command: '', output: '' });
  });

  it.each([
    [210, 75],
    [235, 115],
  ])('stops before signing after queuing one gated retry for %is and %is', (pods, gems) => {
    expect(simulate(pods, gems)).toEqual({
      status: 1,
      command: `workflow run ios-testflight-rn.yml --repo owner/repo --ref main -f source_sha=${sourceSha} -f force_native=false -f slow_runner_retry=true -f build_number_offset=120000`,
      output: 'queued=true',
    });
  });

  it('keeps building on the current Mac if GitHub rejects the dispatch', () => {
    expect(simulate(235, 115, 1)).toMatchObject({
      status: 0,
      command: expect.stringContaining('workflow run'),
      output: '',
    });
  });

  it('can retry a timed-out archive at the next check without duplicating an upload or queued build', () => {
    const timeoutMinutes = native.jobs['build-and-upload']['timeout-minutes'];
    expect(timeoutMinutes).toBe(150);
    const upload = nativeSteps.find((step) => step.id === 'testflight_upload');
    expect(upload?.name).toBe(NATIVE_WORKFLOWS.find((job) => job.platform === 'ios')!.uploadStep);

    const stamp = {
      sha: 'a'.repeat(40),
      sourceSha: 'b'.repeat(40),
      ios: 'c'.repeat(40),
      android: 'd'.repeat(40),
      version: '3.0.0',
    };
    const timedOut = {
      id: 1,
      title: `ios:${stamp.sha}`,
      status: 'completed',
      conclusion: 'cancelled',
      createdAt: '2026-12-28T03:08:45Z',
    };
    const input = {
      platform: 'ios' as const,
      stamp,
      taggedBuilds: [],
      runs: [timedOut],
      now: Date.parse(timedOut.createdAt) + timeoutMinutes * 60_000,
    };
    expect(nativeRecoveryDecision(input).action).toBe('dispatch');
    expect(nativeRecoveryDecision({ ...input, uploadAttempted: true }).action).toBe('inspect');
    const retry = { ...timedOut, id: 2, status: 'queued', conclusion: null };
    expect(nativeRecoveryDecision({ ...input, runs: [timedOut, retry] }).action).toBe('wait');
  });
});

describe('external TestFlight distribution workflow', () => {
  const followup = workflow('ios-testflight-distribute.yml');
  const steps = followup.jobs.distribute.steps;

  it('is handed each upload by dispatch, without holding the build lock', () => {
    // GitHub sends no workflow_run for a run GITHUB_TOKEN started, and Main Native
    // Release dispatches recovery builds that way.
    expect(followup.on).not.toHaveProperty('workflow_run');
    expect(followup.concurrency).toMatchObject({ 'cancel-in-progress': false, queue: 'max' });
    expect(followup.concurrency.group).not.toBe(native.concurrency.group);
    expect(followup.jobs.distribute['runs-on']).toBe('ubuntu-latest');
    expect(followup.jobs.distribute['timeout-minutes']).toBeGreaterThanOrEqual(75);
    expect(followup.jobs.distribute.if).toBe(
      "(github.event_name == 'workflow_dispatch' || github.event_name == 'schedule') && github.ref == 'refs/heads/main'",
    );
    expect(nativeSteps.some((step) => step.run?.includes('distribute_testflight'))).toBe(false);
  });

  it('dispatches distribution only after the exact receipt is published, and never fails the build', () => {
    const receipt = nativeSteps.findIndex(
      (step) => step.with?.name === 'ios-testflight-build-${{ github.run_attempt }}',
    );
    const handOff = nativeSteps.findIndex((step) => step.run?.includes('ios-testflight-distribute.yml'));
    expect(handOff).toBeGreaterThan(receipt);
    expect(nativeSteps[handOff]).toMatchObject({
      if: "steps.testflight_upload.outcome == 'success' && steps.testflight_receipt.outcome == 'success'",
      'continue-on-error': true,
      env: { GH_TOKEN: '${{ github.token }}' },
    });
    expect(nativeSteps[handOff].run).toContain('--ref main');
    expect(nativeSteps[handOff].run).toContain('source_run_id="$GITHUB_RUN_ID"');
  });

  it('waits for a dispatched source run to finish before resolving it', () => {
    const wait = steps.findIndex((step) => step.name === 'Wait for the native build run to finish');
    const resolve = steps.findIndex((step) => step.id === 'source');
    expect(wait).toBeGreaterThan(-1);
    expect(wait).toBeLessThan(resolve);
    expect(steps[wait].if).toBe("github.event_name == 'workflow_dispatch'");
    expect(steps[wait].env?.SOURCE_RUN_ID).toBe('${{ inputs.source_run_id }}');
    expect(steps[wait].run).toContain('^[1-9][0-9]*$');
    expect(steps[wait].run).toContain('if [ "$status" = completed ]; then exit 0; fi');
    expect(steps[resolve].env?.SOURCE_RUN_ID).toBe(
      '${{ inputs.source_run_id || steps.selection.outputs.source_run_id }}',
    );
  });

  it('checks quickly after upload and retains the full 30-minute wait for a slow build', () => {
    const wait = steps.find((step) => step.name === 'Wait for the native build run to finish')!;
    const script = `
      gh() { if (( elapsed >= finished )); then echo completed; else echo in_progress; fi; }
      sleep() { elapsed=$((elapsed + $1)); }
      elapsed=0
      trap 'echo "$elapsed"' EXIT
      ${wait.run}
    `;
    const simulate = (finished: number) => {
      const result = spawnSync('bash', ['-c', script], {
        env: { SOURCE_RUN_ID: '123', GITHUB_REPOSITORY: 'boardsesh/boardsesh', finished: String(finished) },
        encoding: 'utf8',
      });
      return { status: result.status, elapsed: Number(result.stdout.trim().split('\n').at(-1)) };
    };
    expect(simulate(0)).toEqual({ status: 0, elapsed: 0 });
    expect(simulate(6)).toEqual({ status: 0, elapsed: 10 });
    expect(simulate(1799)).toEqual({ status: 0, elapsed: 1800 });
    expect(simulate(1801)).toEqual({ status: 1, elapsed: 1800 });
  });

  it('installs just the root tooling once for TestFlight distribution', () => {
    const setup = steps.find((step) => step.uses?.startsWith('voidzero-dev/setup-vp@'));
    expect(setup?.with?.['run-install']).toBe(false);
    expect(steps.filter((step) => step.run?.startsWith('vp install')).map((step) => step.run)).toEqual([
      'vp install --filter boardsesh-monorepo... --frozen-lockfile',
    ]);
  });

  it('reconciles never-attempted or deferred uploaded binaries and retains terminal outcomes', () => {
    expect(followup.on.schedule).toEqual([{ cron: '23 * * * *' }]);
    const selection = steps.find((step) => step.id === 'selection');
    expect(selection).toMatchObject({
      if: "github.event_name == 'schedule'",
      run: 'vp exec tsx scripts/testflight-distribution.ts select',
    });
    expect(steps.find((step) => step.id === 'source')?.if).toContain("steps.selection.outputs.selected == 'true'");
    const record = steps.find((step) => step.run === 'vp exec tsx scripts/testflight-distribution.ts record');
    expect(record?.if).toBe(
      "always() && steps.build.outcome == 'success' && steps.build.outputs.should_distribute == 'true'",
    );
    expect(record?.env?.SOURCE_RUN_ATTEMPT).toBe('${{ steps.source.outputs.source_run_attempt }}');
    expect(steps.find((step) => step.uses === 'actions/upload-artifact@v4')?.with?.path).toContain(
      'testflight-result/',
    );
  });

  it('checks the binary source schema before tester distribution', () => {
    const schema = steps.findIndex((step) => step.run === 'node scripts/mobile-ota-schema-ready.mjs');
    const distribution = steps.findIndex((step) => step.run === 'bundle exec fastlane ios distribute_testflight');
    expect(schema).toBeGreaterThan(-1);
    expect(schema).toBeLessThan(distribution);
    expect(steps[schema].env?.GITHUB_SHA).toBe('${{ steps.build.outputs.source_sha }}');
    expect(steps[schema].if).toContain("steps.build.outputs.source_ref == 'main'");
  });

  it('reports a wrong-branch manual dispatch as an error without exposing store credentials', () => {
    const rejected = followup.jobs['reject-untrusted-dispatch'];
    expect(rejected.if).toBe("github.event_name == 'workflow_dispatch' && github.ref != 'refs/heads/main'");
    expect(rejected.steps[0].run).toContain('::error::Dispatch this workflow from main.');
    expect(rejected.steps[0].run).toContain('exit 1');
    expect(rejected).not.toHaveProperty('environment');
    expect(rejected.steps[0].env).toBeUndefined();
  });

  it('shares one preparation deadline while reserving time for Apple processing', () => {
    const deadline = steps.findIndex((step) => step.name === 'Bound TestFlight preparation across GitHub reads');
    expect(deadline).toBe(1);
    expect(steps[0].name).toBe('Wait for the native build run to finish');
    expect(steps[deadline].run).toContain('TESTFLIGHT_PREPARATION_DEADLINE_MS=');
    expect(steps[deadline].run).toContain('65 * 60 * 1000');
    expect(steps[deadline].run).toContain('"$GITHUB_ENV"');
    expect(followup.jobs.distribute['timeout-minutes']).toBe(30 + 65 + 45 + 10);
  });

  it('freezes the prior native build before upload and publishes the receipt only after upload', () => {
    const capture = nativeSteps.findIndex((step) => step.id === 'testflight_receipt');
    const upload = nativeSteps.findIndex((step) => step.id === 'testflight_upload');
    const receipt = nativeSteps.findIndex(
      (step) => step.with?.name === 'ios-testflight-build-${{ github.run_attempt }}',
    );
    expect(capture).toBeGreaterThan(-1);
    expect(capture).toBeLessThan(upload);
    expect(receipt).toBeGreaterThan(upload);
    expect(nativeSteps[receipt].if).toContain("steps.testflight_upload.outcome == 'success'");
    expect(nativeSteps.find((step) => step.uses === 'actions/checkout@v4')?.with?.['fetch-depth']).toBe(0);
  });

  it('pins trusted tooling and validates source provenance before downloading the exact artifact', () => {
    expect(steps.find((step) => step.uses === 'actions/checkout@v4')?.with).toMatchObject({
      ref: '${{ github.workflow_sha }}',
      'persist-credentials': false,
      'fetch-depth': 0,
    });
    const resolve = steps.findIndex((step) => step.id === 'source');
    const download = steps.findIndex((step) => step.uses === 'actions/download-artifact@v4');
    expect(resolve).toBeLessThan(download);
    expect(steps[download].with).toMatchObject({
      'artifact-ids': '${{ steps.source.outputs.artifact_id }}',
      'run-id': '${{ steps.source.outputs.source_run_id }}',
      'github-token': '${{ github.token }}',
    });
    expect(followup.permissions).toEqual({ contents: 'read', actions: 'read', 'pull-requests': 'read' });
  });

  it('validates build identity and renders notes before using App Store credentials', () => {
    const validate = steps.findIndex((step) => step.id === 'build');
    const notes = steps.findIndex((step) => step.run?.includes('scripts/testflight-notes.ts'));
    const key = steps.findIndex((step) => step.name === 'Set up App Store Connect API key');
    const distribution = steps.findIndex((step) => step.run === 'bundle exec fastlane ios distribute_testflight');
    expect(validate).toBeLessThan(notes);
    expect(notes).toBeLessThan(key);
    expect(key).toBeLessThan(distribution);
    expect(steps[distribution].env).toMatchObject({
      RELEASE_VERSION: '${{ steps.build.outputs.version }}',
      IOS_BUILD_NUMBER: '${{ steps.build.outputs.build_number }}',
    });
    expect(steps[distribution].if).toBe("steps.build.outputs.should_distribute == 'true'");
    for (const step of steps.slice(validate + 1, distribution + 1)) {
      expect(step.if).toContain("steps.build.outputs.should_distribute == 'true'");
    }
    expect(steps.at(-1)).toMatchObject({ if: 'always()', run: 'rm -f "$RUNNER_TEMP/testflight-auth.p8"' });
  });
});
