/// <reference types="node" />

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

interface WorkflowStep {
  name?: string;
  env?: Record<string, string>;
  with?: { script?: string };
}
interface WorkflowJob {
  permissions?: Record<string, string>;
  outputs?: Record<string, string>;
  needs?: string[];
  steps: WorkflowStep[];
}
const workflow = parse(
  readFileSync(resolve(import.meta.dirname, '../.github/workflows/mobile-ota-preview.yml'), 'utf8'),
) as { jobs: Record<string, WorkflowJob> };
const mainSha = 'a'.repeat(40);
const trainSha = 'b'.repeat(40);
const headSha = 'c'.repeat(40);
const branch = 'pr-7';
const task = 'ota-preview-pr-7';
const releaseRuntime = '137b88c15bce367d3b4ecd906fce65a775b07bfa';
const releaseTag = `release/ios-v2.8.1-${releaseRuntime.slice(0, 12)}`;
const releaseSha = 'e'.repeat(40);
const releaseContext = () => ({ ...baseContext(), version: 3, releaseTag, releaseSha, releaseRuntime });
const baseContext = () => ({ version: 2, mainSha, sourceBaseRef: 'main', sourceBaseSha: mainSha });
const previousDeployment = () => ({
  id: 123,
  sha: headSha,
  task,
  environment: 'pr-preview',
  description: `OTA preview ${branch}`,
  transient_environment: true,
  production_environment: false,
  payload: { otaPreviewBases: baseContext() },
});

async function executeStep(
  job: string,
  name: string,
  github: unknown,
  env: Record<string, string>,
  eventName = 'pull_request',
  getOctokit = vi.fn<(token: string) => unknown>(),
) {
  const step = workflow.jobs[job].steps.find((step) => step.name === name);
  const script = step?.with?.script;
  if (!script) {
    throw new Error(`Missing executable workflow step: ${name}`);
  }
  const outputs = new Map<string, unknown>();
  const core = {
    setOutput: (key: string, output: unknown) => outputs.set(key, output),
    setFailed: (message: string) => {
      throw new Error(message);
    },
    info: vi.fn(),
    notice: vi.fn(),
    warning: vi.fn(),
  };
  // Execute the workflow implementation so context reconciliation cannot drift from its tests.
  // oxlint-disable-next-line no-implied-eval
  const run = new Function(
    'github',
    'context',
    'core',
    'process',
    'getOctokit',
    `return (async () => {\n${script}\n})();`,
  ) as (github: unknown, context: unknown, core: unknown, process: unknown, getOctokit: unknown) => Promise<void>;
  await run(
    github,
    { repo: { owner: 'boardsesh', repo: 'boardsesh' }, serverUrl: 'https://github.com', runId: 4567, eventName },
    core,
    { env: { METADATA_OPERATION: step?.env?.METADATA_OPERATION, ...env } },
    getOctokit,
  );
  return outputs;
}

function fixture(
  options: {
    previous?: unknown;
    status?: string | null;
    main?: string;
    train?: string;
    sourceBaseRef?: string;
    sourceBaseSha?: string;
    nativeReset?: boolean;
    releaseTag?: string;
    releaseCommitSha?: string;
    releaseCommitMessage?: string;
    baseCommitMessage?: string;
    ancestry?: string;
    annotated?: boolean;
  } = {},
) {
  const selectedMain = options.main ?? mainSha;
  const selectedTrain = options.train ?? trainSha;
  const latest = options.previous === undefined ? previousDeployment() : options.previous;
  const git = {
    getRef: vi.fn(async () => ({
      data: { object: { type: options.annotated ? 'tag' : 'commit', sha: options.releaseCommitSha ?? releaseSha } },
    })),
    getTag: vi.fn(async () => ({ data: { object: { type: 'commit', sha: options.releaseCommitSha ?? releaseSha } } })),
  };
  const repos = {
    getCommit: vi.fn(async ({ ref }: { ref: string }) => ({
      data: {
        commit: {
          message:
            ref === options.sourceBaseSha && (options.sourceBaseRef ?? '').startsWith('codex/ios-store-')
              ? (options.baseCommitMessage ?? `Native-Version: 2.8.1\nNative-iOS-Fingerprint: ${releaseRuntime}`)
              : (options.releaseCommitMessage ?? `Native-iOS-Fingerprint: ${releaseRuntime}`),
        },
      },
    })),
    compareCommitsWithBasehead: vi.fn(async () => ({ data: { status: options.ancestry ?? 'ahead' } })),
    getBranch: vi.fn(async ({ branch: ref }: { branch: string }) => {
      if (ref === 'release/next' && selectedTrain === '') {
        throw Object.assign(new Error('Train absent'), { status: 404 });
      }
      return { data: { commit: { sha: ref === 'main' ? selectedMain : selectedTrain } } };
    }),
    listDeployments: vi.fn(async () => ({ data: latest === null ? [] : [latest] })),
    listDeploymentStatuses: vi.fn(async () => ({
      data: options.status === null ? [] : [{ state: options.status ?? 'success' }],
    })),
  };
  const pulls = {
    get: vi.fn(async () => ({
      data: {
        state: 'open',
        head: { sha: headSha },
        base: { sha: options.sourceBaseSha ?? selectedMain, ref: options.sourceBaseRef ?? 'main' },
      },
    })),
  };
  const run = (eventName = 'pull_request') =>
    executeStep(
      'gate',
      'Pin the main preview base',
      { rest: { repos, pulls, git } },
      {
        PR_NUMBER: '7',
        HEAD_SHA: headSha,
        PR_NATIVE_RESET: String(options.nativeReset ?? false),
        REQUESTED_RELEASE_TAG: options.releaseTag ?? '',
      },
      eventName,
    );
  return { repos, pulls, git, run };
}

describe('preview base-context reconciliation', () => {
  it('keeps a successful same-revision retry available when its bases are identical', async () => {
    const { run, repos } = fixture();
    expect((await run()).get('needs_reset')).toBe('false');
    expect(repos.listDeployments).toHaveBeenCalledWith(
      expect.objectContaining({ environment: 'pr-preview', task, per_page: 1 }),
    );
    expect(repos.listDeploymentStatuses).toHaveBeenCalledWith(
      expect.objectContaining({ deployment_id: 123, per_page: 1 }),
    );
  });

  it('offers a successful unchanged-base preview to the reuse verifier only for automatic events', async () => {
    const previous = { ...previousDeployment(), sha: 'd'.repeat(40) };
    const automatic = await fixture({ previous }).run('pull_request');
    expect(JSON.parse(String(automatic.get('reuse_candidate')))).toEqual({ deployment: previous, status: 'success' });
    expect((await fixture({ previous }).run('workflow_dispatch')).get('reuse_candidate')).toBe('');
  });

  it.each([{ status: 'failure' }, { nativeReset: true }, { main: 'd'.repeat(40) }])(
    'does not offer unsafe publication context for reuse: %j',
    async (change) => {
      expect((await fixture(change).run()).get('reuse_candidate')).toBe('');
    },
  );

  it.each(['pull_request', 'workflow_dispatch'])(
    'resets each new JS-only revision on %s before a conflict or failed upload can retain older variants',
    async (eventName) => {
      const previous = { ...previousDeployment(), sha: 'd'.repeat(40) };
      expect((await fixture({ previous }).run(eventName)).get('needs_reset')).toBe('true');
    },
  );

  it.each(['pull_request', 'workflow_dispatch'])(
    'resets changed bases on %s, including a JS push replacing a pending refresh',
    async (eventName) => {
      const { run } = fixture({ main: 'd'.repeat(40) });
      expect((await run(eventName)).get('needs_reset')).toBe('true');
    },
  );
  it.each([{ sourceBaseRef: 'release/next' }, { sourceBaseSha: 'e'.repeat(40) }])(
    'resets when the PR base changes: %j',
    async (change) => {
      expect((await fixture(change).run()).get('needs_reset')).toBe('true');
    },
  );
  it('resets a historical dual-base preview even when main did not move', async () => {
    const previous = previousDeployment();
    Object.assign(previous.payload.otaPreviewBases, { version: 1, trainSha });
    expect((await fixture({ previous }).run()).get('needs_reset')).toBe('true');
  });
  it('still resets native PR revisions even when base metadata matches', async () => {
    expect((await fixture({ nativeReset: true }).run()).get('needs_reset')).toBe('true');
  });
  it.each(['failure', 'error', 'in_progress', 'queued', 'pending', 'inactive', null])(
    'does not reuse an earlier %s attempt that may have changed only some runtime rows',
    async (status) => {
      expect((await fixture({ status }).run()).get('needs_reset')).toBe('true');
    },
  );
  it.each([
    null,
    { ...previousDeployment(), payload: {} },
    { ...previousDeployment(), payload: '{malformed' },
    { ...previousDeployment(), payload: { otaPreviewBases: { ...baseContext(), version: 1, trainSha } } },
    { ...previousDeployment(), description: 'OTA preview pr-8' },
    { ...previousDeployment(), task: 'ota-preview-pr-8' },
    { ...previousDeployment(), production_environment: true },
    { ...previousDeployment(), transient_environment: false },
    { ...previousDeployment(), sha: undefined },
    { ...previousDeployment(), sha: 'missing' },
  ])('resets missing, legacy or invalid previous metadata: %j', async (previous) => {
    expect((await fixture({ previous }).run()).get('needs_reset')).toBe('true');
  });
  it('accepts the GitHub API string form of a valid deployment payload', async () => {
    const previous = { ...previousDeployment(), payload: JSON.stringify(previousDeployment().payload) };
    expect((await fixture({ previous }).run()).get('needs_reset')).toBe('false');
  });
  it('fails closed when deployment history cannot be read', async () => {
    const { run, repos } = fixture();
    repos.listDeployments.mockRejectedValueOnce(new Error('History unavailable'));
    await expect(run()).rejects.toThrow('History unavailable');
  });

  it.each([false, true])('pins the approved iOS release before publication (annotated=%s)', async (annotated) => {
    const { run, git, repos } = fixture({ releaseTag, annotated });
    const outputs = await run('workflow_dispatch');
    expect(git.getRef).toHaveBeenCalledWith(expect.objectContaining({ ref: `tags/${releaseTag}` }));
    expect(repos.getCommit).toHaveBeenCalledWith(expect.objectContaining({ ref: releaseSha }));
    expect(repos.compareCommitsWithBasehead).toHaveBeenCalledWith(
      expect.objectContaining({ basehead: `${releaseSha}...${mainSha}` }),
    );
    expect(outputs.get('main_sha')).toBe(mainSha);
    expect(outputs.get('release_tag')).toBe(releaseTag);
    expect(outputs.get('release_sha')).toBe(releaseSha);
    expect(outputs.get('release_runtime')).toBe(releaseRuntime);
    expect(outputs.get('needs_reset')).toBe('true');
    expect(outputs.get('reuse_candidate')).toBe('');
  });

  it.each([
    'main',
    'refs/tags/' + releaseTag,
    'release/android-v2.8.1-137b88c15bce',
    'release/ios-v2.8.1-137B88C15BCE',
  ])('rejects a non-approved iOS tag selector (%s)', async (selectedTag) => {
    const { run, git } = fixture({ releaseTag: selectedTag });
    await expect(run('workflow_dispatch')).rejects.toThrow('Expected an approved iOS release tag.');
    expect(git.getRef).not.toHaveBeenCalled();
  });

  it.each([
    { releaseCommitMessage: 'No native fingerprint' },
    { releaseCommitMessage: `Native-iOS-Fingerprint: ${'f'.repeat(40)}` },
    { releaseCommitMessage: `Native-iOS-Fingerprint: ${releaseRuntime}\nNative-iOS-Fingerprint: ${releaseRuntime}` },
    { ancestry: 'diverged' },
  ])('rejects unproven release provenance (%j)', async (change) => {
    await expect(fixture({ releaseTag, ...change }).run('workflow_dispatch')).rejects.toThrow();
  });

  it('keeps a pinned release target when the PR head changes automatically', async () => {
    const previous = { ...previousDeployment(), sha: 'd'.repeat(40), payload: { otaPreviewBases: releaseContext() } };
    const outputs = await fixture({ previous }).run();
    expect(outputs.get('release_tag')).toBe(releaseTag);
    expect(outputs.get('needs_reset')).toBe('true');
    expect(outputs.get('reuse_candidate')).toBe('');
  });

  it('refuses a moved inherited release tag', async () => {
    const previous = { ...previousDeployment(), payload: { otaPreviewBases: releaseContext() } };
    await expect(fixture({ previous, releaseCommitSha: 'f'.repeat(40) }).run()).rejects.toThrow(
      'Pinned release tag moved',
    );
  });

  it('returns to main only when an explicit dispatch omits the release target', async () => {
    const previous = { ...previousDeployment(), payload: { otaPreviewBases: releaseContext() } };
    const { run, git } = fixture({ previous });
    const outputs = await run('workflow_dispatch');
    expect(outputs.get('release_tag')).toBe('');
    expect(outputs.get('needs_reset')).toBe('true');
    expect(git.getRef).not.toHaveBeenCalled();
  });

  it('pins a frozen store PR base on its first automatic preview without a prior release record', async () => {
    const { run, git, repos } = fixture({
      previous: null,
      sourceBaseRef: 'codex/ios-store-2.8.1',
      sourceBaseSha: releaseSha,
    });
    const outputs = await run();
    expect(repos.getCommit).toHaveBeenCalledWith(expect.objectContaining({ ref: releaseSha }));
    expect(git.getRef).toHaveBeenCalledWith(expect.objectContaining({ ref: `tags/${releaseTag}` }));
    expect(outputs.get('release_tag')).toBe(releaseTag);
    expect(outputs.get('release_sha')).toBe(releaseSha);
    expect(outputs.get('release_runtime')).toBe(releaseRuntime);
    expect(outputs.get('needs_reset')).toBe('true');
    expect(outputs.get('reuse_candidate')).toBe('');
  });

  it.each([
    `Native-Version: 2.8.2\nNative-iOS-Fingerprint: ${releaseRuntime}`,
    `Native-iOS-Fingerprint: ${releaseRuntime}`,
    'Native-Version: 2.8.1',
    `Native-Version: 2.8.1\nNative-Version: 2.8.1\nNative-iOS-Fingerprint: ${releaseRuntime}`,
    `Native-Version: 2.8.1\nNative-iOS-Fingerprint: ${releaseRuntime}\nNative-iOS-Fingerprint: ${releaseRuntime}`,
  ])('refuses a frozen store base with mismatched or incomplete release trailers (%s)', async (baseCommitMessage) => {
    const { run, git } = fixture({
      sourceBaseRef: 'codex/ios-store-2.8.1',
      sourceBaseSha: releaseSha,
      baseCommitMessage,
    });
    await expect(run()).rejects.toThrow('Frozen iOS preview base does not attest');
    expect(git.getRef).not.toHaveBeenCalled();
  });

  it('refuses a frozen store base whose approved release tag resolves elsewhere', async () => {
    const { run } = fixture({
      sourceBaseRef: 'codex/ios-store-2.8.1',
      sourceBaseSha: releaseSha,
      releaseCommitSha: 'f'.repeat(40),
    });
    await expect(run()).rejects.toThrow('Approved iOS release tag must match the frozen PR base');
  });

  it('lets an explicit empty dispatch select main even when the PR targets a frozen store base', async () => {
    const { run, git, repos } = fixture({ sourceBaseRef: 'codex/ios-store-2.8.1', sourceBaseSha: releaseSha });
    const outputs = await run('workflow_dispatch');
    expect(outputs.get('release_tag')).toBe('');
    expect(git.getRef).not.toHaveBeenCalled();
    expect(repos.getCommit).not.toHaveBeenCalled();
  });

  it('records the pinned release context on the preview deployment', async () => {
    const repos = {
      createDeployment: vi.fn(async () => ({ data: { id: 456 } })),
      createDeploymentStatus: vi.fn(async () => ({})),
    };
    await executeStep(
      'publish',
      'Start deployment (preview building)',
      { rest: { repos } },
      {
        PR_NUMBER: '7',
        BRANCH: branch,
        HEAD_SHA: headSha,
        MAIN_SHA: mainSha,
        SOURCE_BASE_REF: 'main',
        SOURCE_BASE_SHA: mainSha,
        RELEASE_TAG: releaseTag,
        RELEASE_SHA: releaseSha,
        RELEASE_RUNTIME: releaseRuntime,
      },
    );
    expect(repos.createDeployment).toHaveBeenCalledWith(
      expect.objectContaining({
        payload: { otaPreviewRunId: 4567, otaPreviewBases: releaseContext() },
      }),
    );
  });

  it('passes the release pin to both candidate phases and the sandbox handoff', () => {
    for (const stepName of [
      'Rebase and compare the pinned main preview candidate',
      'Publish compatible preview runtime variants',
    ]) {
      const candidate = workflow.jobs.publish.steps.find((step) => step.name === stepName);
      expect(candidate?.env?.RELEASE_TAG).toBe('${{ needs.gate.outputs.release_tag }}');
      expect(candidate?.env?.RELEASE_SHA).toBe('${{ needs.gate.outputs.release_sha }}');
      expect(candidate?.env?.RELEASE_RUNTIME).toBe('${{ needs.gate.outputs.release_runtime }}');
    }
    const handoff = workflow.jobs.handoff.steps.find((step) => step.name === 'Hand the publish to a sandbox branch');
    expect(handoff?.env?.RELEASE_TAG).toBe("${{ inputs.release_tag || '' }}");
    expect(handoff?.with?.script).toContain("release_tag: process.env.RELEASE_TAG || ''");
  });

  it('records exactly the pinned bases on the per-PR deployment after reset', async () => {
    const repos = {
      createDeployment: vi.fn(async (_input: unknown) => ({ data: { id: 456 } })),
      createDeploymentStatus: vi.fn(async (_input: unknown) => ({})),
    };
    await executeStep(
      'publish',
      'Start deployment (preview building)',
      { rest: { repos } },
      {
        PR_NUMBER: '7',
        BRANCH: branch,
        HEAD_SHA: headSha,
        MAIN_SHA: mainSha,
        SOURCE_BASE_REF: 'main',
        SOURCE_BASE_SHA: mainSha,
      },
    );
    expect(repos.createDeployment).toHaveBeenCalledWith(
      expect.objectContaining({
        ref: headSha,
        task,
        payload: { otaPreviewRunId: 4567, otaPreviewBases: baseContext() },
      }),
    );
    expect(workflow.jobs.gate.permissions?.deployments).toBe('read');
    expect(workflow.jobs.gate.outputs?.needs_reset).toBe('${{ steps.pin.outputs.needs_reset }}');
    expect(workflow.jobs.publish.needs).toContain('reset');
  });
});

describe('preview metadata when the GitHub App runs out of quota', () => {
  const exhausted = (status = 403) =>
    Object.assign(new Error('API rate limit exceeded for installation ID 123.'), {
      status,
      response: { headers: { 'x-ratelimit-remaining': '0' } },
    });
  const finalize = 'Finalize authoritative deployment state';
  const published = { DEPLOYMENT_ID: '456', PUBLISHED: 'true', CANDIDATE_OUTCOME: 'success' };

  it.each([403, 429])('records a completed publication when the App returns HTTP %i', async (status) => {
    const appWrite = vi.fn().mockRejectedValue(exhausted(status));
    const jobWrite = vi.fn().mockResolvedValue({});
    const getOctokit = vi.fn().mockReturnValue({ rest: { repos: { createDeploymentStatus: jobWrite } } });
    await executeStep(
      'publish',
      finalize,
      { rest: { repos: { createDeploymentStatus: appWrite } } },
      { ...published, FALLBACK_TOKEN: 'job-token' },
      'workflow_dispatch',
      getOctokit,
    );
    expect(getOctokit).toHaveBeenCalledExactlyOnceWith('job-token');
    expect(jobWrite).toHaveBeenCalledExactlyOnceWith({
      owner: 'boardsesh',
      repo: 'boardsesh',
      deployment_id: 456,
      state: 'success',
      description: 'OTA runtime variants ready',
      log_url: 'https://github.com/boardsesh/boardsesh/actions/runs/4567',
    });
  });

  it('records the build using the job token when the App could not create the deployment', async () => {
    const appCreate = vi.fn().mockRejectedValue(exhausted());
    const appWrite = vi.fn();
    const jobCreate = vi.fn().mockResolvedValue({ data: { id: 456 } });
    const jobWrite = vi.fn().mockResolvedValue({});
    const getOctokit = vi.fn().mockReturnValue({
      rest: { repos: { createDeployment: jobCreate, createDeploymentStatus: jobWrite } },
    });
    const outputs = await executeStep(
      'publish',
      'Start deployment (preview building)',
      { rest: { repos: { createDeployment: appCreate, createDeploymentStatus: appWrite } } },
      { PR_NUMBER: '7', BRANCH: branch, HEAD_SHA: headSha, FALLBACK_TOKEN: 'job-token' },
      'workflow_dispatch',
      getOctokit,
    );
    expect(jobCreate).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ref: headSha, task }));
    expect(jobWrite).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ deployment_id: 456, state: 'in_progress' }),
    );
    expect(appWrite).not.toHaveBeenCalled();
    expect(outputs.get('deployment_id')).toBe('456');
  });

  it('still rejects a superseded PR head when the freshness check needs the job token', async () => {
    const appRead = vi.fn().mockRejectedValue(exhausted());
    const jobRead = vi.fn().mockResolvedValue({ data: { state: 'open', head: { sha: 'd'.repeat(40) } } });
    const getOctokit = vi.fn().mockReturnValue({ rest: { pulls: { get: jobRead } } });
    await expect(
      executeStep(
        'publish',
        'Reject a stale prepared publish',
        { rest: { pulls: { get: appRead } } },
        { PR_NUMBER: '7', HEAD_SHA: headSha, FALLBACK_TOKEN: 'job-token' },
        'workflow_dispatch',
        getOctokit,
      ),
    ).rejects.toThrow('Preview publish is stale');
    expect(jobRead).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ pull_number: 7 }));
  });

  it.each([
    ['no App token', exhausted(), ''],
    ['a permissions error', Object.assign(new Error('Resource not accessible'), { status: 403 }), 'job-token'],
    [
      'a secondary rate limit',
      Object.assign(new Error('You have exceeded a secondary rate limit.'), {
        status: 429,
        response: { headers: { 'x-ratelimit-remaining': '0', 'retry-after': '60' } },
      }),
      'job-token',
    ],
    ['an ambiguous write', Object.assign(new Error('Bad gateway'), { status: 502 }), 'job-token'],
  ])('does not replay a deployment status write after %s', async (_label, error, fallbackToken) => {
    const appWrite = vi.fn().mockRejectedValue(error);
    const getOctokit = vi.fn();
    await expect(
      executeStep(
        'publish',
        finalize,
        { rest: { repos: { createDeploymentStatus: appWrite } } },
        { ...published, FALLBACK_TOKEN: fallbackToken },
        'workflow_dispatch',
        getOctokit,
      ),
    ).rejects.toBe(error);
    expect(appWrite).toHaveBeenCalledTimes(1);
    expect(getOctokit).not.toHaveBeenCalled();
  });
});
