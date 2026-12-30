/// <reference types="node" />
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BASELINE_IDS, COMMIT, RUNTIME, stageFixture } from '../__tests__/helpers/ota-archive-fixtures';
import { SOURCE_WORKFLOW } from './ota-stable-github';
import { parseStageReceipt } from './ota-archive';
import { MOBILE_DEPLOY_JOBS } from './release-ota-deploy-jobs';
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
const noApi = async () => {
  throw new Error('A successful run needs no job listing.');
};
const publication = await trustedMainPublication(noApi, run, repository);
const dispatch = await trustedMainPublication(noApi, direct, repository);
const diagnostic = {
  id: 314,
  name: `ota-diagnostics-android-${COMMIT}-1`,
  expired: false,
  expires_at: '2100-01-01T00:00:00Z',
  size_in_bytes: 100,
  workflow_run: { id: run.id, head_sha: COMMIT, head_branch: 'main' },
};

/** The failed web job is what makes the run red in every one of these. */
function deployJobs(conclusions: Record<string, string | null> = {}) {
  const results: Record<string, string | null> = { 'deploy-web-railway': 'failure', ...conclusions };
  return ['deploy-web-railway', ...MOBILE_DEPLOY_JOBS].map((name, index) => ({
    id: index + 1,
    run_id: run.id,
    run_attempt: run.run_attempt,
    head_sha: COMMIT,
    name,
    status: 'completed',
    conclusion: name in results ? results[name] : 'success',
  }));
}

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

  it('finds a failed deployment that shipped its mobile update and reports an overlap', async () => {
    const failed = { ...run, conclusion: 'failure' };
    const search = (runs: unknown[], jobs: unknown[]) => async (path: string) => {
      if (path.includes('/jobs?')) {
        return { total_count: jobs.length, jobs };
      }
      const found = path.includes('production-deploy') ? runs : [];
      return { workflow_runs: found, total_count: found.length };
    };
    await expect(discoverSourceRun(search([failed], deployJobs()), createdAt)).resolves.toBe(74);
    await expect(
      discoverSourceRun(search([failed], deployJobs({ 'promote-mobile-ota': 'skipped' })), createdAt),
    ).rejects.toThrow('none');
    await expect(discoverSourceRun(search([{ ...run, id: 75 }, failed], deployJobs()), createdAt)).rejects.toThrow(
      '75, 74',
    );
    await expect(
      discoverSourceRun(search([{ ...run, conclusion: 'cancelled' }], deployJobs()), createdAt),
    ).rejects.toThrow('none');
  });

  it('accepts a failed deployment only when every mobile job passed', async () => {
    const failed = { ...run, conclusion: 'failure' };
    const check = (jobs: unknown[], total = jobs.length, input: unknown = failed) =>
      trustedMainPublication(async () => ({ total_count: total, jobs }), input, repository);
    await expect(check(deployJobs())).resolves.toMatchObject({ staged: true, run: { runId: 74, headSha: COMMIT } });
    for (const name of MOBILE_DEPLOY_JOBS) {
      for (const conclusion of ['failure', 'skipped', 'cancelled', null]) {
        await expect(check(deployJobs({ [name]: conclusion }))).rejects.toThrow('promoted its mobile OTA');
      }
      await expect(check(deployJobs().filter((job) => job.name !== name))).rejects.toThrow('promoted its mobile OTA');
    }
    const jobs = deployJobs();
    await expect(check([...jobs, { ...jobs[1], id: 99 }])).rejects.toThrow('promoted its mobile OTA');
    await expect(check(jobs, jobs.length + 1)).rejects.toThrow('Incomplete job listing');
    for (const patch of [{ run_id: 75 }, { run_attempt: 2 }, { head_sha: RUNTIME }, { id: 2 }]) {
      await expect(check([{ ...jobs[0], ...patch }, ...jobs.slice(1)])).rejects.toThrow('does not belong');
    }
    for (const patch of [{ conclusion: 'cancelled' }, { conclusion: 'timed_out' }, { status: 'in_progress' }]) {
      await expect(check(jobs, jobs.length, { ...failed, ...patch })).rejects.toThrow('promoted its mobile OTA');
    }
    await expect(check(jobs, jobs.length, { ...direct, conclusion: 'failure' })).rejects.toThrow(
      'successful direct OTA dispatch',
    );
  });

  it('names the mobile jobs the deployment workflow really runs', () => {
    const workflow = (name: string) =>
      readFileSync(new URL(`../../.github/workflows/${name}`, import.meta.url), 'utf8');
    const deploy = workflow('production-deploy.yml');
    const stage = workflow('mobile-ota-production.yml');
    for (const name of MOBILE_DEPLOY_JOBS.filter((job) => !job.includes(' / '))) {
      expect(deploy).toContain(`\n  ${name}:\n`);
    }
    expect(deploy).toMatch(
      /\n {2}stage-mobile-ota:\n[\s\S]*?uses: \.\/\.github\/workflows\/mobile-ota-production\.yml/,
    );
    expect(stage).toContain("format('stage {0}', matrix.platform)");
    expect(stage).toContain('\n  assemble-stage:\n');
  });

  it('requires the main push deployment or direct main OTA dispatch and validates archive provenance', async () => {
    for (const patch of [
      { event: 'pull_request' },
      { head_branch: 'topic' },
      { path: 'unrelated' },
      { head_repository: { full_name: 'fork/boardsesh' } },
      { ...direct, event: 'schedule' },
    ]) {
      await expect(trustedMainPublication(noApi, { ...run, ...patch }, repository)).rejects.toThrow();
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
