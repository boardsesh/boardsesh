/// <reference types="node" />
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASELINE_IDS, COMMIT, RUNTIME, stageFixture } from '../__tests__/helpers/ota-archive-fixtures';
import { SOURCE_WORKFLOW } from './ota-stable-github';
import { parseStageReceipt } from './ota-archive';
import { sha256HexToBase64Url } from './ota-boot-check';
import {
  discoverSourceRun,
  selectSourceArchive,
  trustedMainPublication,
  verifySourceArchive,
} from './release-ota-source-artifact';

const repository = 'boardsesh/boardsesh';
const run = {
  id: 74,
  run_attempt: 1,
  path: SOURCE_WORKFLOW,
  head_branch: 'main',
  head_sha: COMMIT,
  repository: { full_name: repository },
  head_repository: { full_name: repository },
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  run_started_at: '2026-12-20T21:29:28Z',
  updated_at: '2026-12-20T21:41:42Z',
};
const createdAt = '2026-12-20T21:39:58.000Z';
const direct = { ...run, path: '.github/workflows/mobile-ota-production.yml', event: 'workflow_dispatch' };
const publication = trustedMainPublication(run, repository);
const dispatch = trustedMainPublication(direct, repository);
const diagnostic = {
  id: 314,
  name: `ota-diagnostics-android-${COMMIT}-1`,
  expired: false,
  expires_at: '2100-01-01T00:00:00Z',
  size_in_bytes: 100,
  workflow_run: { id: run.id, head_sha: COMMIT, head_branch: 'main' },
};

describe('bootstrap only from verified main exports', () => {
  it('uses the manifest timestamp as a hint and refuses ambiguous or incomplete searches', async () => {
    const listing = { workflow_runs: [run], total_count: 1 };
    const search = async (path: string) =>
      path.includes('production-deploy') ? listing : { workflow_runs: [], total_count: 0 };
    await expect(discoverSourceRun(search, createdAt)).resolves.toBe(74);
    await expect(discoverSourceRun(async () => listing, createdAt)).rejects.toThrow('SOURCE_RUN_ID');
    await expect(discoverSourceRun(async () => ({ ...listing, total_count: 5 }), createdAt)).rejects.toThrow(
      'Incomplete',
    );
  });

  it('requires the main push deployment or direct main OTA dispatch and validates archive provenance', () => {
    for (const patch of [
      { conclusion: 'failure' },
      { event: 'pull_request' },
      { head_branch: 'topic' },
      { path: 'unrelated' },
      { head_repository: { full_name: 'fork/boardsesh' } },
      { ...direct, event: 'schedule' },
    ]) {
      expect(() => trustedMainPublication({ ...run, ...patch }, repository)).toThrow();
    }
    const archive = (artifact: unknown, workflow = publication) =>
      selectSourceArchive({ total_count: 1, artifacts: [artifact] }, workflow, 'android');
    expect(archive(diagnostic)).toEqual({ artifactId: 314, isStage: false });
    const stage = { ...diagnostic, name: 'mobile-ota-stage' };
    expect(archive(stage).isStage).toBe(true);
    expect(() => archive(stage, dispatch)).toThrow();
    expect(() => archive({ ...diagnostic, expired: true })).toThrow();
    expect(() => archive({ ...diagnostic, name: `ota-diagnostics-ios-${COMMIT}-1` })).toThrow();
    expect(() => archive({ ...diagnostic, workflow_run: { ...diagnostic.workflow_run, head_sha: RUNTIME } })).toThrow();
  });

  it('selects the shared direct diagnostics only for a direct main dispatch', () => {
    const artifact = { ...diagnostic, name: `ota-diagnostics-direct-${COMMIT}-1` };
    const listing = { total_count: 1, artifacts: [artifact] };
    for (const platform of ['ios', 'android'] as const) {
      expect(selectSourceArchive(listing, dispatch, platform)).toEqual({ artifactId: 314, isStage: false });
      expect(() => selectSourceArchive(listing, publication, platform)).toThrow('No retained');
    }
    expect(() => selectSourceArchive({ ...listing, artifacts: [diagnostic] }, dispatch, 'android')).toThrow(
      'No retained',
    );
  });

  it('checks all live content and the exact update for both the stage and diagnostic archive', async () => {
    const { root, androidExport, receiptPath, hashes } = stageFixture();
    const live = { createdAt, updateId: BASELINE_IDS.android, bundleHash: sha256HexToBase64Url(hashes.android) };
    const manifest = {
      id: live.updateId,
      launchAsset: { hash: live.bundleHash },
      runtimeVersion: RUNTIME,
      assets: [
        {
          hash: createHash('sha256')
            .update(Buffer.from([1, 2, 3]))
            .digest('base64url'),
        },
      ],
      extra: {
        branch: 'production',
        expoClient: JSON.parse(readFileSync(join(androidExport, 'expoConfig.json'), 'utf8')),
      },
    };
    const expected = {
      platform: 'android' as const,
      runtime: RUNTIME,
      live,
      updatesUrl: 'https://updates.boardsesh.com/manifest',
      fetchImpl: async () => Response.json(manifest),
    };
    await verifySourceArchive(root, true, publication, expected);
    for (const change of [
      { id: BASELINE_IDS.ios },
      { assets: [] },
      { extra: { branch: 'production', expoClient: {} } },
    ]) {
      await expect(
        verifySourceArchive(root, true, publication, {
          ...expected,
          fetchImpl: async () => Response.json({ ...manifest, ...change }),
        }),
      ).rejects.toThrow();
    }
    const receipt = parseStageReceipt(JSON.parse(readFileSync(receiptPath, 'utf8')) as unknown);
    renameSync(androidExport, join(root, 'export'));
    mkdirSync(androidExport);
    renameSync(join(root, 'export'), join(androidExport, 'export'));
    const diagnosticReceipt = {
      ...receipt.platforms.android,
      platform: 'android',
      commitHash: COMMIT,
      mapsAccepted: true,
      branch: 'pr-staging',
    };
    const save = (patch: Record<string, unknown>) =>
      writeFileSync(join(androidExport, 'receipt.json'), JSON.stringify({ ...diagnosticReceipt, ...patch }));
    save({});
    await verifySourceArchive(root, false, publication, expected);
    await expect(verifySourceArchive(root, false, dispatch, expected)).rejects.toThrow('branch');
    save({ branch: 'production' });
    await verifySourceArchive(root, false, dispatch, expected);
    await expect(verifySourceArchive(root, false, dispatch, { ...expected, platform: 'ios' })).rejects.toThrow();
    save({ branch: 'production', platform: 'ios' });
    await expect(verifySourceArchive(root, false, dispatch, expected)).rejects.toThrow('platform');
    for (const patch of [
      { bundleSha256: hashes.ios },
      { platform: 'ios' },
      { runtimeVersion: COMMIT },
      { mapsAccepted: false },
      { commitHash: RUNTIME },
      { branch: 'pr-42' },
    ]) {
      save(patch);
      await expect(verifySourceArchive(root, false, publication, expected)).rejects.toThrow();
    }
  });
});
