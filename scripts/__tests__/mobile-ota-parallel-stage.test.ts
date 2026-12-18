/// <reference types="node" />

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { runInNewContext } from 'node:vm';
import { parse } from 'yaml';

const workflow = readFileSync('.github/workflows/mobile-ota-production.yml', 'utf8');
const { jobs } = parse(workflow);
const publish = jobs.publish;
const assemble = jobs['assemble-stage'];

const commitHash = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
const gitDirectory = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { encoding: 'utf8' }).trim();

function acceptedReceipt(platform: string) {
  const bundleSha256 = createHash('sha256').update(platform).digest('hex');
  return {
    commitHash,
    platform,
    branch: 'pr-staging',
    mapsAccepted: true,
    runtimeVersion: platform + '-runtime',
    bundleSha256,
    fileHashes: {
      'bundle.js': bundleSha256,
      'bundle.js.map': createHash('sha256')
        .update(platform + '-map')
        .digest('hex'),
    },
  };
}

function recordStage(directory: string) {
  const record = assemble.steps.find(
    (step: { name?: string }) => step.name === 'Record staged export fingerprints and hashes',
  );
  return spawnSync('bash', ['-c', record.run], {
    cwd: directory,
    encoding: 'utf8',
    env: { ...process.env, GIT_DIR: gitDirectory, GITHUB_SHA: commitHash },
  });
}

describe('isolated OTA staging', () => {
  it('runs both stages independently but keeps the direct publish lane serial', () => {
    expect(publish.strategy['fail-fast']).toBe(false);
    expect(publish.strategy.matrix.platform).toContain(
      `inputs.stage_for_production_deploy && '["ios","android"]' || '["direct"]'`,
    );
    expect(publish.env.INPUT_PLATFORM).toContain('inputs.stage_for_production_deploy && matrix.platform');
    expect(publish.env.INPUT_PLATFORM).toContain("github.event.inputs.platform || 'all'");
    expect(publish.name).toContain("|| 'publish'");
    expect(publish.steps.find((step: { id: string }) => step.id === 'metro_cache').env.METRO_INPUTS_HASH).toContain(
      'matrix.platform',
    );
  });

  it('pins one changelog and waits for both successful matrix jobs before assembling', () => {
    expect(jobs['resolve-staging-runtimes'].outputs.changelog).toContain('steps.changelog.outputs.artifact-id');
    expect(workflow).toContain('artifact-ids: ${{ needs.resolve-staging-runtimes.outputs.changelog }}');
    expect(assemble.needs).toBe('publish');
    expect(assemble.if).toBe('inputs.stage_for_production_deploy');
    for (const platform of ['ios', 'android']) {
      expect(publish.outputs[platform + '_archive']).toContain('steps.archive.outputs.' + platform);
      expect(workflow).toContain('artifact-ids: ${{ needs.publish.outputs.' + platform + '_archive }}');
    }
    expect(assemble.steps.at(-1).with.name).toBe('mobile-ota-stage');
  });

  it('keeps diagnostic artifacts distinct and packs only a verified receipt for the selected runner', () => {
    const retain = publish.steps.find((step: { name?: string }) => step.name === 'Retain OTA diagnostic exports');
    expect(retain.with.name).toContain('${{ matrix.platform }}');
    const pack = publish.steps.find((step: { id?: string }) => step.id === 'pack');
    const upload = publish.steps.find((step: { id?: string }) => step.id === 'staged');
    expect(upload.if).toContain("steps.pack.outcome == 'success'");
    for (const platform of ['ios', 'android']) {
      for (const outcome of ['success', 'skipped', 'failure']) {
        const allowed = runInNewContext(pack.if, {
          inputs: { stage_for_production_deploy: true },
          matrix: { platform },
          steps: {
            verify_sourcemaps_ios: { outcome: platform === 'ios' ? outcome : 'success' },
            verify_sourcemaps_android: { outcome: platform === 'android' ? outcome : 'success' },
          },
        });
        expect(allowed).toBe(outcome === 'success');
      }
    }
  });

  it('keeps the critical administrator promotion free of installs and the Sentry token', () => {
    const pipeline = parse(readFileSync('.github/workflows/production-deploy.yml', 'utf8'));
    const steps = pipeline.jobs['promote-mobile-ota'].steps;
    const ordinary = "needs.detect-changes.outputs.critical_ota != 'true'";
    expect(steps.find((step: { uses?: string }) => step.uses?.startsWith('voidzero-dev/setup-vp@'))).toMatchObject({
      if: ordinary,
      with: { cache: false },
    });
    expect(steps.find((step: { run?: string }) => step.run === 'vp install --frozen-lockfile').if).toBe(ordinary);
    const tokenSteps = steps.filter((step: { env?: Record<string, string> }) => step.env?.SENTRY_AUTH_TOKEN);
    expect(tokenSteps).toMatchObject([{ id: 'promote', if: ordinary }]);
  });

  it.each([
    ['12', '13', 0],
    ['12', '12', 1],
    ['', '13', 1],
    ['12', '', 1],
    ['12,14', '13', 1],
  ] as const)('checks archive IDs %s and %s before downloading', (ios, android, status) => {
    const step = assemble.steps.find(
      (candidate: { name?: string }) => candidate.name === 'Require both platform archive IDs',
    );
    const result = spawnSync('bash', ['-c', step.run], { env: { ...process.env, IOS_ID: ios, ANDROID_ID: android } });
    expect(result.status).toBe(status);
  });

  it.each(['ios', 'android', 'missing digest', null])(
    'checks both original digests before extraction (%s)',
    (fault) => {
      const directory = mkdtempSync(join(tmpdir(), 'ota-transfer-'));
      try {
        const pack = publish.steps.find((step: { id?: string }) => step.id === 'pack');
        const verify = assemble.steps.find(
          (step: { name?: string }) => step.name === 'Verify platform archives before extracting',
        );
        const digests: Record<string, string> = {};
        for (const platform of ['ios', 'android']) {
          const runner = join(directory, platform);
          const output = join(runner, 'outputs');
          for (const path of ['ota-stage', 'packages/mobile/dist', 'packages/mobile/src/data']) {
            mkdirSync(join(runner, path), { recursive: true });
          }
          const diagnostics = join(runner, 'packages/mobile/diagnostic-artifacts', platform);
          mkdirSync(diagnostics, { recursive: true });
          writeFileSync(join(diagnostics, 'receipt.json'), JSON.stringify(acceptedReceipt(platform)));
          for (const target of ['ios', 'android']) {
            writeFileSync(join(runner, 'ota-stage', target + '-runtime'), target + '-runtime');
          }
          writeFileSync(join(runner, 'ota-stage/baseline.json'), '{}');
          writeFileSync(join(runner, 'ota-stage/early-baseline.json'), '{}');
          writeFileSync(join(runner, 'packages/mobile/dist/bundle.js'), platform);
          writeFileSync(join(runner, 'packages/mobile/dist/bundle.js.map'), platform + '-map');
          writeFileSync(
            join(runner, 'packages/mobile/dist/metadata.json'),
            JSON.stringify({ fileMetadata: { [platform]: { bundle: 'bundle.js' } } }),
          );
          writeFileSync(join(runner, 'packages/mobile/src/data/changelog.generated.json'), '{}');
          writeFileSync(join(runner, 'CHANGELOG.md'), 'Release');
          const packed = spawnSync('bash', ['-c', pack.run], {
            cwd: runner,
            encoding: 'utf8',
            env: { ...process.env, INPUT_PLATFORM: platform, RUNNER_TEMP: runner, GITHUB_OUTPUT: output },
          });
          expect(packed.status, packed.stderr).toBe(0);
          const [key, digest] = readFileSync(output, 'utf8').trim().split('=');
          expect(key).toBe(platform + '_digest');
          expect(publish.outputs[key]).toContain('steps.pack.outputs.' + key);
          expect(verify.env[key.toUpperCase()]).toContain('needs.publish.outputs.' + key);
          digests[key.toUpperCase()] = digest;
          if (fault === platform) {
            appendFileSync(join(runner, 'export.tar'), 'changed');
          }
        }
        if (fault === 'missing digest') {
          digests.ANDROID_DIGEST = '';
        }
        const verified = spawnSync('bash', ['-c', verify.run], {
          cwd: directory,
          encoding: 'utf8',
          env: { ...process.env, ...digests, RUNNER_TEMP: directory },
        });
        expect(verified.status, verified.stderr).toBe(fault ? 1 : 0);
        expect(existsSync(join(directory, 'ota-stage/ios/bundle.js'))).toBe(!fault);
        expect(existsSync(join(directory, 'ota-android/android/bundle.js'))).toBe(!fault);
        if (!fault) {
          const merge = assemble.steps.find((step: { name?: string }) =>
            step.name?.startsWith('Require the same frozen'),
          );
          const merged = spawnSync('bash', ['-c', merge.run], { cwd: directory, encoding: 'utf8' });
          expect(merged.status, merged.stderr).toBe(0);
          const recorded = recordStage(directory);
          expect(recorded.status, recorded.stderr).toBe(0);
          const receipt = JSON.parse(readFileSync(join(directory, 'ota-stage/receipt.json'), 'utf8'));
          for (const platform of ['ios', 'android']) {
            const accepted = acceptedReceipt(platform);
            expect(receipt.platforms[platform]).toEqual({
              runtimeVersion: accepted.runtimeVersion,
              bundleSha256: accepted.bundleSha256,
              fileHashes: accepted.fileHashes,
            });
            const path = join(directory, 'ota-stage', platform + '-receipt.json');
            for (const invalid of [
              { mapsAccepted: false },
              { branch: 'production' },
              { platform: 'other' },
              { commitHash: 'other' },
              { runtimeVersion: 'other' },
              { bundleSha256: 'other' },
              { fileHashes: {} },
            ]) {
              writeFileSync(path, JSON.stringify({ ...accepted, ...invalid }));
              const rejected = recordStage(directory);
              expect(rejected.status).not.toBe(0);
              expect(rejected.stderr).toContain('Invalid staging receipt for ' + platform);
            }
            writeFileSync(path, JSON.stringify(accepted));
          }
        }
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it.each([
    'ios-runtime',
    'android-runtime',
    'baseline.json',
    'early-baseline.json',
    'changelog.generated.json',
    'CHANGELOG.md',
    null,
  ])('blocks mismatched staging inputs (%s)', (mismatch) => {
    const directory = mkdtempSync(join(tmpdir(), 'ota-assembly-'));
    try {
      for (const folder of ['ota-stage', 'ota-android']) {
        mkdirSync(join(directory, folder, folder === 'ota-stage' ? 'ios' : 'android'), { recursive: true });
        for (const file of [
          'ios-runtime',
          'android-runtime',
          'baseline.json',
          'early-baseline.json',
          'changelog.generated.json',
          'CHANGELOG.md',
        ]) {
          writeFileSync(
            join(directory, folder, file),
            folder === 'ota-android' && mismatch === file ? 'different' : 'same',
          );
        }
      }
      writeFileSync(join(directory, 'ota-android/android-receipt.json'), '{}');
      const step = assemble.steps.find((candidate: { name?: string }) =>
        candidate.name?.startsWith('Require the same frozen'),
      );
      const result = spawnSync('bash', ['-c', step.run], { cwd: directory });
      expect(result.status).toBe(mismatch ? 1 : 0);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
