/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';
import { parse } from 'yaml';

interface WorkflowStep {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, string>;
  if?: string;
}
interface WorkflowJob {
  'runs-on': string;
  'timeout-minutes': number;
  steps: WorkflowStep[];
  needs?: string | string[];
  environment?: string;
  if?: string;
  strategy?: { 'max-parallel'?: number | string };
}
const workflow = parse(readFileSync('.github/workflows/mobile-screenshots-ios.yml', 'utf8')) as {
  on: { workflow_dispatch: { inputs: Record<string, { default: unknown }> } };
  jobs: Record<string, WorkflowJob>;
  concurrency: { group: string };
};
const directories: string[] = [];
// Resolve the runner-compatible Bash before the discovery fixture replaces PATH.
// macOS's /bin/bash predates mapfile; local runs can select modern Bash via PATH.
const bashLookup = spawnSync('bash', ['-c', 'printf "%s" "$BASH"'], { encoding: 'utf8' });
if (bashLookup.status !== 0 || !bashLookup.stdout) {
  throw new Error(`Workflow Bash is unavailable: ${bashLookup.stderr}`);
}
const workflowBash = bashLookup.stdout;
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { recursive: true, force: true })));

function compute(overrides: NodeJS.ProcessEnv = {}) {
  const directory = mkdtempSync(join(tmpdir(), 'cpp-workflow-'));
  directories.push(directory);
  const output = join(directory, 'outputs');
  const script = workflow.jobs.setup.steps.find(
    ({ name }) => name === 'Validate CPP selection and compute matrix',
  )?.run;
  if (!script) {
    throw new Error('CPP matrix step is missing');
  }
  const result = spawnSync('bash', ['-c', script], {
    encoding: 'utf8',
    env: {
      ...process.env,
      CPP_TARGET: 'all',
      CPP_ACTION: 'capture',
      CPP_IPAD_XLARGE: 'false',
      CPP_APPROVED_VERSIONS: '',
      CPP_KEYWORD_IDS: '',
      DEVICE_SELECTION: 'common',
      CONTENT_BASELINE: 'compare',
      FIXTURES_MODE: 'replay',
      LOCALES: '',
      UPLOAD_DEFAULT: 'false',
      PUBLISH_BASELINE: 'false',
      FIXTURE_SNAPSHOT: '',
      CPP_SCENARIO: '',
      CPP_RECORD_RUN_ID: '',
      FLOW: 'app-store',
      GATE: 'full',
      RENDER_MODE: '',
      BOARDS: '',
      FROZEN_NOW: '',
      EVENT_NAME: 'workflow_dispatch',
      GITHUB_REF: 'refs/heads/main',
      GITHUB_OUTPUT: output,
      ...overrides,
    },
  });
  return { ...result, output };
}

describe('CPP workflow isolation and matrix', () => {
  it.each([
    { recordRun: '123', setup: 'success', capture: 'skipped', expected: true },
    { recordRun: '', setup: 'success', capture: 'success', expected: true },
    { recordRun: '', setup: 'success', capture: 'failure', expected: false },
    { recordRun: '123', setup: 'failure', capture: 'skipped', expected: false },
  ])('evaluates the real candidate dependency condition %j', ({ recordRun, setup, capture, expected }) => {
    const condition = workflow.jobs['cpp-prepare-record']
      .if!.replace(/^\$\{\{\s*|\s*\}\}$/g, '')
      .replaceAll('needs.cpp-capture.', 'needs.capture.');
    expect(
      runInNewContext(condition, {
        cancelled: () => false,
        needs: { setup: { result: setup }, capture: { result: capture } },
        inputs: { cpp_record_run_id: recordRun, fixtures: 'record', cpp_target: 'moonboard' },
      }),
    ).toBe(expected);
  });
  it('reuses only one unchanged English record target and verifies sources before credentials', () => {
    const result = compute({
      CPP_TARGET: 'moonboard',
      CPP_RECORD_RUN_ID: '38447346114',
      CPP_ACTION: 'capture',
      FIXTURES_MODE: 'record',
      LOCALES: 'en-US',
    });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(JSON.parse(readFileSync(result.output, 'utf8').trim().slice('matrix='.length)).include).toHaveLength(4);
    for (const name of ['ios-build', 'cpp-bootstrap', 'cpp-capture']) {
      expect(workflow.jobs[name].if).toContain("(inputs.cpp_record_run_id || '') == ''");
    }
    const steps = workflow.jobs['cpp-prepare-record'].steps;
    const credentialIndex = steps.findIndex((step) => step.env?.SCREENSHOT_USER_PASSWORD !== undefined);
    for (const name of [
      'Verify and download retained native records before credentials',
      'Merge immutable CPP recording shards',
      'Validate retained newest merged source before credentials',
    ]) {
      expect(steps.findIndex((step) => step.name === name)).toBeLessThan(credentialIndex);
    }
    expect(workflow.jobs['cpp-prepare-record'].if).toContain("needs.setup.result == 'success'");
    expect(workflow.jobs['cpp-prepare-record'].if).toContain("(inputs.cpp_record_run_id || '') != ''");
    expect(workflow.jobs['cpp-finalize'].if).toContain("needs.cpp-capture.result == 'success'");
    expect(steps.find((step) => step.name === 'Download real recorded CPP shards')?.if).toContain(
      "(inputs.cpp_record_run_id || '') == ''",
    );
    expect(steps.find((step) => step.name === 'Prepare immutable CPP candidate')?.run).toContain(
      '$CPP_TARGET.provenance.json',
    );
  });
  it.each([
    { CPP_RECORD_RUN_ID: '12; bad' },
    { CPP_TARGET: 'all' },
    { CPP_TARGET: 'none' },
    { FIXTURES_MODE: 'replay' },
    { CPP_ACTION: 'stage-assets' },
    { EVENT_NAME: 'workflow_run' },
    { LOCALES: '' },
    { LOCALES: 'es' },
    { FLOW: 'onboarding' },
    { GATE: 'probe' },
    { RENDER_MODE: 'aura' },
    { BOARDS: 'MoonBoard' },
    { FROZEN_NOW: '2026-10-01' },
    { CPP_SCENARIO: '{}' },
    { FIXTURE_SNAPSHOT: 'https://example.test' },
    { UPLOAD_DEFAULT: 'true' },
    { PUBLISH_BASELINE: 'true' },
  ])('rejects contradictory retained-record input %j', (overrides) => {
    const result = compute({
      CPP_TARGET: 'moonboard',
      CPP_RECORD_RUN_ID: '38447346114',
      CPP_ACTION: 'capture',
      FIXTURES_MODE: 'record',
      LOCALES: 'en-US',
      ...overrides,
    });
    expect(result.status).not.toBe(0);
  });
  it('limits paid capture capacity to explicit main dispatches for iPads', () => {
    expect(compute({ CPP_IPAD_XLARGE: 'true', GITHUB_REF: 'refs/heads/MAIN' }).status).not.toBe(0);
    expect(compute({ CPP_IPAD_XLARGE: 'true' }).status).toBe(0);
    expect(workflow.on.workflow_dispatch.inputs.cpp_ipad_xlarge.default).toBe(false);
    const capture = workflow.jobs['cpp-capture'];
    expect(capture['timeout-minutes']).toBe(90);
    const runner = (slug: string, enabled: boolean, ref = 'refs/heads/main', event = 'workflow_dispatch') =>
      runInNewContext(capture['runs-on'].slice(3, -2), {
        matrix: { device: { slug } },
        github: { ref, event_name: event },
        inputs: { cpp_ipad_xlarge: enabled },
        startsWith: (name: string, prefix: string) => name.startsWith(prefix),
      });
    for (const slug of ['ipad-pro-11-inch-m5', 'ipad-pro-13-inch-m5']) {
      expect(runner(slug, false)).toBe('xcode-27');
      expect(runner(slug, true)).toBe('xcode-27-xlarge');
      expect(runner(slug, true, 'refs/heads/feature')).toBe('xcode-27');
      expect(runner(slug, true, 'refs/heads/main', 'workflow_run')).toBe('xcode-27');
    }
    expect(runner('iphone-16-pro-max', true)).toBe('xcode-27');
    expect(runner('iphone-16-pro', true)).toBe('xcode-27');
  });
  it('serializes only CPP record shards sharing an owned session and preserves eight parallel replay shards', () => {
    expect(workflow.jobs['cpp-capture'].strategy?.['max-parallel']).toBe(
      "${{ inputs.fixtures == 'record' && 1 || 8 }}",
    );
  });
  it.each([4, 3, 0, 5])('discovers exactly four genuine shard manifests without rg (downloaded: %i)', (count) => {
    const directory = mkdtempSync(join(tmpdir(), 'cpp-manifest-discovery-'));
    directories.push(directory);
    const binaries = join(directory, 'bin');
    const recordings = join(directory, 'cpp-recordings');
    mkdirSync(binaries);
    mkdirSync(recordings);
    for (const name of ['find', 'sort', 'jq', 'mkdir']) {
      const binary = spawnSync(workflowBash, ['-c', `command -v ${name}`], { encoding: 'utf8' });
      if (binary.status !== 0) {
        throw new Error(`Required discovery test dependency missing: ${name}`);
      }
      symlinkSync(binary.stdout.trim(), join(binaries, name));
    }
    const callsFile = join(directory, 'producer-calls');
    // Only downstream producers are mocked. Discovery, ordering, jq's matrix
    // count and the guard execute the exact checked-in workflow shell script.
    writeFileSync(join(binaries, 'vp'), '#!/bin/bash\nprintf "%s\\0" __CPP_CALL__ "$@" >> "$CPP_TEST_CALLS"\n', {
      mode: 0o755,
    });
    const shardNames = ['z-phone', 'a tablet', 'b tablet\n', '.hidden-shard', 'extra-shard'];
    const expectedDirectories = shardNames.slice(0, count).map((name) => join(recordings, name));
    for (const shard of expectedDirectories) {
      mkdirSync(shard);
      writeFileSync(join(shard, 'manifest.json'), '{}');
      writeFileSync(join(shard, 'other-file.json'), '{}');
      mkdirSync(join(shard, 'nested'));
      // A directory with this name must never count as a recorded manifest.
      mkdirSync(join(shard, 'nested', 'manifest.json'));
    }
    const script = workflow.jobs['cpp-prepare-record'].steps.find(
      ({ name }) => name === 'Merge immutable CPP recording shards',
    )?.run;
    if (!script) {
      throw new Error('CPP preparation step missing');
    }
    const env = {
      ...process.env,
      PATH: binaries,
      RUNNER_TEMP: directory,
      CPP_TARGET: 'kilter',
      CPP_MATRIX: JSON.stringify({ include: Array.from({ length: 4 }, (_, index) => ({ device: index })) }),
      GITHUB_STEP_SUMMARY: join(directory, 'summary'),
      CPP_TEST_CALLS: callsFile,
    };
    expect(spawnSync(workflowBash, ['-c', 'command -v rg'], { env }).status).toBe(1);
    const result = spawnSync(workflowBash, ['-c', script], { encoding: 'utf8', env });
    if (count !== 4) {
      expect(result.status).not.toBe(0);
      expect(result.stdout).toContain('Recorded CPP artifacts do not cover every requested shard.');
      expect(() => readFileSync(callsFile)).toThrow();
      return;
    }
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const calls = readFileSync(callsFile, 'utf8')
      .split('__CPP_CALL__\0')
      .slice(1)
      .map((call) => call.split('\0').slice(0, -1));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toEqual([
      'run',
      'mobile:screenshot-fixtures-merge',
      '--',
      '--out',
      join(directory, 'cpp-merged'),
      '--on-conflict',
      'newest',
      ...expectedDirectories.sort(),
    ]);
    expect(result.stderr).not.toContain('command not found');
  });
  it('expands four targets, four app locales, and four devices into 64 unique capture shards', () => {
    const result = compute();
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const matrix = JSON.parse(readFileSync(result.output, 'utf8').trim().slice('matrix='.length)) as {
      include: Array<{ target: string; locale: string; device: { slug: string } }>;
    };
    expect(matrix.include).toHaveLength(64);
    expect(new Set(matrix.include.map(({ target, locale, device }) => `${target}/${locale}/${device.slug}`)).size).toBe(
      64,
    );
    expect(matrix.include.filter(({ target }) => target === 'spray')).toHaveLength(16);
  });

  it('narrows capture-only English runs without losing either phone or iPad size', () => {
    const result = compute({ CPP_TARGET: 'moonboard', LOCALES: 'en-US' });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const matrix = JSON.parse(readFileSync(result.output, 'utf8').trim().slice('matrix='.length));
    expect(matrix.include).toHaveLength(4);
    expect(
      matrix.include.every(
        (entry: { target: string; locale: string }) => entry.target === 'moonboard' && entry.locale === 'en-US',
      ),
    ).toBe(true);
  });

  it('stages all four targets through the full native replay matrix', () => {
    const result = compute({ CPP_ACTION: 'stage-assets' });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const matrix = JSON.parse(readFileSync(result.output, 'utf8').trim().slice('matrix='.length)) as {
      include: Array<{ target: string; locale: string; device: { slug: string } }>;
    };
    expect(matrix.include).toHaveLength(64);
    expect(new Set(matrix.include.map(({ target, locale, device }) => `${target}/${locale}/${device.slug}`)).size).toBe(
      64,
    );
  });

  const approved = { kilter: 'k-1', tension: 't-2', moonboard: 'm-3', spray: 's-4' };
  const stage = { CPP_ACTION: 'stage-assets', CPP_APPROVED_VERSIONS: JSON.stringify(approved) };
  it.each(['all', ...Object.keys(approved)])('binds approved versions to exactly the %s replay targets', (target) => {
    const versions = target === 'all' ? approved : { [target]: approved[target as keyof typeof approved] };
    const result = compute({ ...stage, CPP_TARGET: target, CPP_APPROVED_VERSIONS: JSON.stringify(versions) });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    const { include } = JSON.parse(readFileSync(result.output, 'utf8').trim().slice('matrix='.length)) as {
      include: { target: string }[];
    };
    expect(new Set(include.map((row) => row.target))).toEqual(new Set(Object.keys(versions)));
    expect(include).toHaveLength(Object.keys(versions).length * 16);
  });

  it.each([
    { CPP_ACTION: 'plan' },
    { CPP_ACTION: 'create' },
    { CPP_ACTION: 'capture' },
    { CPP_ACTION: 'upload' },
    { CPP_ACTION: 'submit' },
    { CPP_ACTION: 'capture', CPP_TARGET: 'none' },
    { CPP_TARGET: 'none' },
    { CPP_TARGET: 'kilter' },
    { CPP_APPROVED_VERSIONS: '{"kilter":"k-1"}' },
    { EVENT_NAME: 'workflow_run' },
    { GITHUB_REF: 'refs/heads/topic' },
    { FIXTURES_MODE: 'record' },
    { LOCALES: 'en-US' },
    { FLOW: 'onboarding' },
    { GATE: 'probe' },
    { DEVICE_SELECTION: 'phones' },
    { CONTENT_BASELINE: 'floor-only' },
    { RENDER_MODE: 'aura' },
    { BOARDS: 'kilter' },
    { FROZEN_NOW: '2026-12-13' },
    { CPP_KEYWORD_IDS: '{}' },
    { CPP_SCENARIO: '{}' },
    { CPP_RECORD_RUN_ID: '42' },
    { FIXTURE_SNAPSHOT: 'https://example.test' },
    { UPLOAD_DEFAULT: 'true' },
    { PUBLISH_BASELINE: 'true' },
  ])('rejects approved version staging outside the full manual replay contract %j', (overrides) => {
    expect(compute({ ...stage, ...overrides }).status).not.toBe(0);
  });

  it.each([
    ' ',
    'invalid',
    '[]',
    '{}',
    'null',
    '{"kilter":"k-1","kilter":"k-2"}',
    '{"kilter":"k-1"} {"kilter":"k-2"}',
    '{"kilter":"k-1","other":"o-2"}',
    '{"kilter":42}',
    '{"kilter":""}',
    '{"kilter":["k-1"]}',
    '{"kilter":{"id":"k-1"}}',
    '{"kilter":"$(exit 0)"}',
  ])('rejects malformed or ambiguous approved version input %s', (versions) => {
    expect(compute({ ...stage, CPP_TARGET: 'kilter', CPP_APPROVED_VERSIONS: versions }).status).not.toBe(0);
  });

  it('rejects an approved resource reused across pages', () => {
    const versions = JSON.stringify({ ...approved, moonboard: approved.kilter });
    expect(compute({ ...stage, CPP_APPROVED_VERSIONS: versions }).status).not.toBe(0);
  });

  it('passes approval data through environment variables to the finalizer only and suppresses keyword defaults', () => {
    const selection = workflow.jobs.setup.steps.find(
      ({ name }) => name === 'Validate CPP selection and compute matrix',
    );
    const writers = Object.values(workflow.jobs).flatMap((job) =>
      job.steps.filter((step) => step.with?.['approved-versions']),
    );
    const writer = workflow.jobs['cpp-finalize'].steps.find(({ uses }) => uses === './.github/actions/asc-cpp');
    expect(writers).toEqual([writer]);
    expect(selection?.env?.CPP_APPROVED_VERSIONS).toBe("${{ inputs.cpp_approved_versions || '' }}");
    expect(writer?.with?.['approved-versions']).toBe(selection?.env?.CPP_APPROVED_VERSIONS);
    const keywordInput = writer!.with!['keyword-ids'].replace(/^\$\{\{\s*|\s*\}\}$/g, '');
    const vars = { ASC_CPP_KEYWORD_IDS_JSON: 'repository-default' };
    expect(runInNewContext(keywordInput, { inputs: {}, vars })).toBe('repository-default');
    expect(
      runInNewContext(keywordInput, { inputs: { cpp_approved_versions: stage.CPP_APPROVED_VERSIONS }, vars }),
    ).toBe('');
    const action = parse(readFileSync('.github/actions/asc-cpp/action.yml', 'utf8')) as {
      inputs: Record<string, { default: string }>;
      runs: { steps: WorkflowStep[] };
    };
    const lane = action.runs.steps.find(({ name }) => name === 'Run CPP lane');
    expect(action.inputs['approved-versions'].default).toBe('');
    expect(lane?.env?.ASC_CPP_APPROVED_VERSIONS_JSON).toBe('${{ inputs.approved-versions }}');
    for (const script of [selection?.run, lane?.run]) {
      expect(script).not.toContain('${{ inputs.');
    }
  });

  it.each([
    { CPP_TARGET: 'none' },
    { GITHUB_REF: 'refs/heads/feature' },
    { EVENT_NAME: 'workflow_run' },
    { FIXTURES_MODE: 'record' },
    { FIXTURES_MODE: 'live' },
    { LOCALES: 'en-US' },
    { UPLOAD_DEFAULT: 'true' },
    { PUBLISH_BASELINE: 'true' },
  ])('rejects staging without a trusted main full replay selection: %j', (overrides) => {
    const result = compute({ CPP_ACTION: 'stage-assets', ...overrides });
    expect(result.status).not.toBe(0);
  });

  it('checks staging source SHA and main before requesting Apple credentials', () => {
    const steps = workflow.jobs['cpp-finalize'].steps;
    const guardIndex = steps.findIndex(({ name }) => name === 'Verify trusted source for CPP asset staging');
    expect(guardIndex).toBeGreaterThanOrEqual(0);
    expect(guardIndex).toBeLessThan(steps.findIndex(({ uses }) => uses === './.github/actions/asc-cpp'));
    const script = steps[guardIndex].run!;
    const sourceSha = spawnSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim();
    const runGuard = (overrides: NodeJS.ProcessEnv = {}) =>
      spawnSync('bash', ['-c', script], {
        encoding: 'utf8',
        env: {
          ...process.env,
          SOURCE_SHA: sourceSha,
          GITHUB_EVENT_NAME: 'workflow_dispatch',
          GITHUB_REF: 'refs/heads/main',
          ...overrides,
        },
      });
    const successful = runGuard();
    expect(successful.status, successful.stdout + successful.stderr).toBe(0);
    expect(runGuard({ SOURCE_SHA: 'different-commit' }).status).not.toBe(0);
    expect(runGuard({ GITHUB_REF: 'refs/heads/feature' }).status).not.toBe(0);
    expect(runGuard({ GITHUB_EVENT_NAME: 'workflow_run' }).status).not.toBe(0);
  });

  it.each([
    { CPP_ACTION: 'submit', LOCALES: 'en-US' },
    { CPP_ACTION: 'upload', FIXTURES_MODE: 'live' },
    { CPP_TARGET: 'all', FIXTURES_MODE: 'record' },
    { FIXTURE_SNAPSHOT: 'https://example.com/candidate.json' },
    { CPP_TARGET: 'kilter', UPLOAD_DEFAULT: 'true' },
    { CPP_TARGET: 'kilter', PUBLISH_BASELINE: 'true' },
    { CPP_TARGET: '../default', CPP_ACTION: 'submit' },
    { LOCALES: 'en-US,en-US' },
  ])('refuses a partial, mixed, or unsafe publication: %j', (overrides) => {
    const result = compute(overrides);
    expect(result.status).not.toBe(0);
  });

  it('prepares a real scenario once before record shards and preserves manual scenario overrides', () => {
    const result = compute({ CPP_TARGET: 'spray', FIXTURES_MODE: 'record', LOCALES: 'en-US' });
    expect(result.status, result.stdout + result.stderr).toBe(0);
    expect(workflow.jobs['cpp-capture'].needs).toEqual(['setup', 'ios-build', 'cpp-bootstrap']);
    const bootstrapSteps = workflow.jobs['cpp-bootstrap'].steps;
    const seed = bootstrapSteps.find(({ name }) => name === 'Prepare genuine private demo boards and session');
    expect(seed?.run).toContain('--apply --seed-demo-content');
    expect(seed?.run).toContain('--accepted-source-hashes');
    expect(seed?.env?.SCREENSHOT_USER_PASSWORD).toContain('secrets.SCREENSHOT_USER_PASSWORD');
    expect(bootstrapSteps.filter(({ uses }) => uses === './.github/actions/asc-cpp')).toHaveLength(0);
    expect(workflow.concurrency.group).toContain("inputs.fixtures == 'record'");
  });

  it('packages only successful genuine record shards into an offline candidate', () => {
    const candidate = workflow.jobs['cpp-prepare-record'];
    expect(candidate.needs).toEqual(['setup', 'cpp-capture']);
    expect(candidate.if).toContain("needs.cpp-capture.result == 'success'");
    expect(candidate.if).toContain("inputs.fixtures == 'record'");
    const pack = candidate.steps.find(({ name }) => name === 'Merge immutable CPP recording shards');
    expect(pack?.run).toContain('"${#manifests[@]}" -ne "$expected"');
    const prepare = candidate.steps.find(({ name }) => name === 'Prepare immutable CPP candidate');
    expect(prepare?.run).toContain('--cpp --refresh-photo-urls');
    expect(prepare?.run).toContain('screenshot-fixtures-publish.ts --archive');
    expect(candidate.steps.some(({ uses }) => uses === './.github/actions/asc-cpp')).toBe(false);
    expect(candidate.environment).toBeUndefined();
  });

  it('keeps default listing baseline publication in its original finalize job', () => {
    const names = workflow.jobs['ios-finalize'].steps.map(({ name }) => name);
    expect(names).toContain('Publish screenshot baseline');
    expect(names).toContain('Upload screenshots artifact');
    expect(workflow.jobs['cpp-finalize'].steps.map(({ name }) => name)).not.toContain('Publish screenshot baseline');
    expect(workflow.jobs['cpp-finalize'].needs).toEqual(['setup', 'cpp-capture']);
  });

  it('validates export pixels before the protected App Store action and serializes CPP writers', () => {
    const steps = workflow.jobs['cpp-finalize'].steps;
    expect(
      steps.findIndex(({ name }) => name === 'Validate every CPP export before requesting Apple credentials'),
    ).toBeLessThan(steps.findIndex(({ uses }) => uses === './.github/actions/asc-cpp'));
    expect(workflow.jobs['cpp-finalize'].environment).toBe('Production');
    expect(workflow.jobs['cpp-plan'].environment).toBe('Production');
    expect(workflow.concurrency.group).toContain("inputs.cpp_action == 'upload'");
    expect(workflow.concurrency.group).toContain("inputs.cpp_action == 'submit'");
    expect(workflow.concurrency.group).toContain("inputs.cpp_action == 'stage-assets'");
    expect(workflow.jobs['cpp-finalize'].if).toContain("inputs.cpp_action == 'stage-assets'");
  });
});
