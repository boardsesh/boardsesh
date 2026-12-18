/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const workflow = readFileSync('.github/workflows/mobile-ota-production.yml', 'utf8');
const { jobs } = parse(workflow);
const publish = jobs.publish;
const assemble = jobs['assemble-stage'];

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
