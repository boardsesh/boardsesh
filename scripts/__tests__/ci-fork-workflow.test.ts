/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { delimiter, dirname, join, resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import { categorize } from '../lib/changelog-transform';

type WorkflowStep = {
  name?: string;
  id?: string;
  uses?: string;
  if?: string;
  run?: string;
  'continue-on-error'?: boolean;
  with?: Record<string, string | boolean>;
  env?: Record<string, string>;
};
type Workflow = {
  on: { workflow_run?: { workflows: string[]; types: string[] }; pull_request?: { types: string[] } };
  permissions: Record<string, string>;
  concurrency?: { group: string; 'cancel-in-progress': boolean };
  jobs: Record<
    string,
    { if?: string; needs?: string[]; outputs?: Record<string, string>; 'runs-on': string; steps: WorkflowStep[] }
  >;
};
const ci = parse(readFileSync('.github/workflows/ci.yml', 'utf8')) as Workflow;
const publisher = parse(readFileSync('.github/workflows/publish-test-reports.yml', 'utf8')) as Workflow;
const { parseStringPromise } = require('xml2js') as {
  parseStringPromise: (xml: string) => Promise<{
    testsuites: { $: { tests: string; failures: string; errors: string }; testsuite?: unknown[] };
  }>;
};

function publisherStep(idOrName: string): WorkflowStep {
  const step = publisher.jobs.publish.steps.find((entry) => entry.id === idOrName || entry.name === idOrName);
  if (!step) throw new Error(`Missing publisher step ${idOrName}`);
  return step;
}

function fixture(headRepository = 'contributor/boardsesh') {
  const run = {
    id: 123,
    event: 'pull_request',
    conclusion: 'success',
    repository: { full_name: 'boardsesh/boardsesh' },
    head_repository: { full_name: headRepository },
    head_branch: 'fix/contribution',
    head_sha: 'tested-head',
    head_commit: { id: 'tested-head' },
    pull_requests: [],
  };
  const pullRequest = {
    number: 6255,
    state: 'open',
    base: { repo: { full_name: 'boardsesh/boardsesh' } },
    head: { repo: { full_name: headRepository }, ref: 'fix/contribution', sha: 'tested-head' },
  };
  const associated = [pullRequest];
  const artifacts = [{ id: 101, name: 'test-results-default-1', expired: false, created_at: '2026-12-07T02:00:00Z' }];
  const outputs = new Map<string, string | number | boolean>();
  const context = { repo: { owner: 'boardsesh', repo: 'boardsesh' }, runId: 456, payload: { workflow_run: run } };
  const core = {
    notice: vi.fn(),
    setOutput: vi.fn((key: string, output: string | number | boolean) => outputs.set(key, output)),
  };
  const github = {
    rest: {
      repos: { listPullRequestsAssociatedWithCommit: 'associated' },
      actions: { listWorkflowRunArtifacts: 'artifacts' },
      pulls: { get: vi.fn(async () => ({ data: pullRequest })) },
      checks: {
        create: vi.fn(async (input: { head_sha: string; status: string; conclusion: string }) => ({
          data: { head_sha: input.head_sha, status: input.status, conclusion: input.conclusion },
        })),
        update: vi.fn(),
      },
    },
    paginate: vi.fn(async (endpoint: string) => (endpoint === 'associated' ? associated : artifacts)),
  };
  return { run, pullRequest, associated, artifacts, context, core, github, outputs };
}

async function executeScript(id: string, inputs: ReturnType<typeof fixture>): Promise<void> {
  const script = publisherStep(id).with?.script;
  if (typeof script !== 'string') throw new Error(`No script for ${id}`);
  // Execute the actual workflow code against GitHub mocks, so regressions in
  // its fork lookup and stale-head predicates change these results.
  // oxlint-disable-next-line no-implied-eval
  const execute = new Function('github', 'context', 'core', `return (async () => {${script}\n})();`) as (
    github: unknown,
    context: unknown,
    core: unknown,
  ) => Promise<void>;
  await execute(inputs.github, inputs.context, inputs.core);
}

afterEach(() => vi.unstubAllEnvs());

describe('fork-safe CI reporting', () => {
  it.each(['contributor/boardsesh', 'boardsesh/boardsesh'])(
    'resolves %s with no PR in the event payload',
    async (repository) => {
      const inputs = fixture(repository);
      await executeScript('inspect', inputs);
      expect(inputs.outputs.get('pr-number')).toBe(6255);
      expect(inputs.github.paginate).toHaveBeenCalledWith('associated', {
        owner: 'boardsesh',
        repo: 'boardsesh',
        commit_sha: 'tested-head',
        per_page: 100,
      });
      expect(inputs.github.paginate).toHaveBeenCalledWith('artifacts', {
        owner: 'boardsesh',
        repo: 'boardsesh',
        run_id: 123,
        per_page: 100,
      });
    },
  );

  it('publishes results even when CI failed', async () => {
    const inputs = fixture();
    inputs.run.conclusion = 'failure';
    await executeScript('inspect', inputs);
    expect(inputs.outputs.get('pr-number')).toBe(6255);
    expect(publisher.jobs.publish.if).not.toContain("conclusion == 'success'");
    expect(publisherStep('Parse CI test results').with?.['fail-on-error']).toBe('false');
  });

  it.each(['sha', 'ref', 'repository', 'closed', 'base'])('rejects a PR with mismatched %s', async (mismatch) => {
    const inputs = fixture();
    if (mismatch === 'sha') inputs.pullRequest.head.sha = 'new-head';
    if (mismatch === 'ref') inputs.pullRequest.head.ref = 'other-branch';
    if (mismatch === 'repository') inputs.pullRequest.head.repo.full_name = 'other/boardsesh';
    if (mismatch === 'closed') inputs.pullRequest.state = 'closed';
    if (mismatch === 'base') inputs.pullRequest.base.repo.full_name = 'other/boardsesh';
    await executeScript('inspect', inputs);
    expect(inputs.outputs.size).toBe(0);
    expect(inputs.github.paginate).toHaveBeenCalledTimes(1);
  });

  it.each(['none', 'ambiguous'])('does not guess when matching PRs are %s', async (matching) => {
    const inputs = fixture();
    if (matching === 'none') inputs.associated.length = 0;
    else inputs.associated.push({ ...inputs.pullRequest, number: 6256 });
    await executeScript('inspect', inputs);
    expect(inputs.outputs.size).toBe(0);
  });

  it.each(['foreign repository', 'different report commit'])('rejects %s before querying GitHub', async (mismatch) => {
    const inputs = fixture();
    if (mismatch === 'foreign repository') inputs.run.repository.full_name = 'other/boardsesh';
    else inputs.run.head_commit.id = 'other-commit';
    await executeScript('inspect', inputs);
    expect(inputs.outputs.size).toBe(0);
    expect(inputs.github.paginate).not.toHaveBeenCalled();
  });

  it.each(['absent', 'unrelated'])('skips %s test artifacts', async (artifactCase) => {
    const inputs = fixture();
    if (artifactCase === 'absent') inputs.artifacts.length = 0;
    if (artifactCase === 'unrelated') inputs.artifacts[0].name = 'build-output';
    await executeScript('inspect', inputs);
    expect(inputs.outputs.size).toBe(0);
  });

  it.each([false, true])(
    'selects newest reports by creation time, preserving untouched shards (reversed=%s)',
    async (reversed) => {
      const inputs = fixture();
      inputs.artifacts.splice(
        0,
        inputs.artifacts.length,
        { id: 16025970069, name: 'test-results-backend-1', expired: false, created_at: '2026-12-07T03:02:45Z' },
        { id: 16025763647, name: 'test-results-backend-1', expired: false, created_at: '2026-12-07T03:27:38Z' },
        { id: 103, name: 'test-results-default-1', expired: false, created_at: '2026-12-07T02:00:00Z' },
      );
      if (reversed) inputs.artifacts.reverse();
      await executeScript('inspect', inputs);
      expect(inputs.outputs.get('artifact-ids')).toBe('16025763647,103');
      expect(inputs.outputs.get('pr-number')).toBe(6255);
    },
  );

  it('rejects equally newest same-name reports instead of guessing by ID', async () => {
    const inputs = fixture();
    inputs.artifacts.push({ ...inputs.artifacts[0], id: 102 });
    await expect(executeScript('inspect', inputs)).rejects.toThrow(/Ambiguous/);
    expect(inputs.outputs.size).toBe(0);
  });

  it.each(['2026-02-30T02:00:00Z', 'yesterday', '2026-12-07', '2026-12-07T02:00:00+00:00', ''])(
    'rejects malformed creation metadata: %s',
    async (timestamp) => {
      const inputs = fixture();
      inputs.artifacts[0].created_at = timestamp;
      await expect(executeScript('inspect', inputs)).rejects.toThrow(/artifact metadata/);
      expect(inputs.outputs.size).toBe(0);
    },
  );

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1])('rejects an invalid artifact ID: %s', async (id) => {
    const inputs = fixture();
    inputs.artifacts[0].id = id;
    await expect(executeScript('inspect', inputs)).rejects.toThrow(/artifact metadata/);
    expect(inputs.outputs.size).toBe(0);
  });

  it.each([false, true])(
    'fails when the newest report expired, even with an older passing report (%s)',
    async (older) => {
      const inputs = fixture();
      inputs.artifacts[0].expired = true;
      if (older)
        inputs.artifacts.push({ ...inputs.artifacts[0], id: 99, expired: false, created_at: '2026-12-07T01:00:00Z' });
      await expect(executeScript('inspect', inputs)).rejects.toThrow(/expired/);
      expect(inputs.outputs.size).toBe(0);
    },
  );

  it.each(['open', 'closed', 'advanced', 'other repository', 'other branch'])(
    'rechecks the %s PR after downloading',
    async (state) => {
      const inputs = fixture();
      vi.stubEnv('PR_NUMBER', '6255');
      if (state === 'closed') inputs.pullRequest.state = 'closed';
      if (state === 'advanced') inputs.pullRequest.head.sha = 'new-head';
      if (state === 'other repository') inputs.pullRequest.head.repo.full_name = 'other/boardsesh';
      if (state === 'other branch') inputs.pullRequest.head.ref = 'other-branch';
      await executeScript('current', inputs);
      expect(inputs.outputs.get('publish')).toBe(state === 'open');
      expect(inputs.github.rest.pulls.get).toHaveBeenCalledWith({
        owner: 'boardsesh',
        repo: 'boardsesh',
        pull_number: 6255,
      });
    },
  );

  it('runs only after PR CI and skips canceled runs', () => {
    expect(publisher.on.workflow_run).toEqual({ workflows: ['CI'], types: ['completed'] });
    expect(publisher.jobs.publish.if).toBe(
      "github.event.workflow_run.event == 'pull_request' && github.event.workflow_run.conclusion != 'cancelled'",
    );
    expect(publisher.jobs.publish['runs-on']).toBe('ubuntu-latest');
    expect(publisher.permissions).toEqual({
      actions: 'read',
      contents: 'read',
      checks: 'write',
      'pull-requests': 'write',
    });
    expect(ci.permissions).toEqual({ contents: 'read', 'pull-requests': 'read', packages: 'read' });
    expect(ci.jobs['test-report']).toBeUndefined();
  });

  it('serializes same-head reports without an older head canceling a newer publisher', () => {
    expect(publisher.concurrency?.group).toContain('${{ github.event.workflow_run.head_sha }}');
    expect(publisher.concurrency?.['cancel-in-progress']).toBe(false);
  });

  it('checks out trusted code and isolates downloaded XML from the checkout', () => {
    const checkout = publisher.jobs.publish.steps.find((step) => step.uses === 'actions/checkout@v6');
    expect(checkout?.with).toEqual({ ref: '${{ github.sha }}', 'persist-credentials': false });
    const download = publisherStep('Download all test results from CI');
    expect(download.uses).toBeUndefined();
    expect(download.run).toBe('python3 scripts/ci-test-artifacts.py');
    expect(download.env).toEqual({
      ARTIFACT_IDS: '${{ steps.inspect.outputs.artifact-ids }}',
      GH_TOKEN: '${{ github.token }}',
    });
    const report = publisherStep('Parse CI test results');
    expect(report.with?.path).toBe('${{ runner.temp }}/ci-test-results/**/*.xml');
    expect(report.if).toBe("steps.current.outputs.publish == 'true'");
    expect(publisher.jobs.publish.steps.filter((step) => step.run !== undefined)).toEqual([download]);
  });
});

type ArchiveMember = { name: string; contents: string; mode?: number };
const artifactScratch: string[] = [];
afterEach(() => {
  for (const directory of artifactScratch.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function downloadFixture(archives: Record<string, ArchiveMember[]>, ids: string) {
  mkdirSync('.boardsesh', { recursive: true });
  const scratch = mkdtempSync(resolve('.boardsesh/ci-artifacts-'));
  artifactScratch.push(scratch);
  const fixtures = join(scratch, 'archives');
  const bin = join(scratch, 'bin');
  mkdirSync(fixtures);
  mkdirSync(bin);
  const created = spawnSync(
    'python3',
    [
      '-c',
      `
import json, pathlib, sys, zipfile
root=pathlib.Path(sys.argv[1])
for artifact_id, members in json.loads(sys.argv[2]).items():
    with zipfile.ZipFile(root / (artifact_id + '.zip'), 'w') as archive:
        for member in members:
            entry=zipfile.ZipInfo(member['name'])
            entry.external_attr=member.get('mode', 0o100644)<<16
            archive.writestr(entry, member['contents'])
`,
      fixtures,
      JSON.stringify(archives),
    ],
    { encoding: 'utf8' },
  );
  if (created.status !== 0) throw new Error(created.stderr);
  const gh = join(bin, 'gh');
  writeFileSync(
    gh,
    `#!/usr/bin/env python3
import os, pathlib, shutil, sys
if sys.argv[1] != 'api': sys.exit(8)
artifact_id=sys.argv[2].split('/')[-2]
# At most the currently downloading archive may occupy scratch space.
for archive in pathlib.Path(os.environ['RUNNER_TEMP']).glob('ci-test-artifacts-*/*.zip'):
    if archive.stem != artifact_id: sys.exit(9)
with (pathlib.Path(os.environ['ARTIFACT_FIXTURES']) / (artifact_id + '.zip')).open('rb') as archive:
    shutil.copyfileobj(archive, sys.stdout.buffer)
`,
  );
  chmodSync(gh, 0o755);
  const result = spawnSync('python3', ['scripts/ci-test-artifacts.py'], {
    encoding: 'utf8',
    timeout: 10_000,
    env: {
      ...process.env,
      ARTIFACT_IDS: ids,
      ARTIFACT_FIXTURES: fixtures,
      GITHUB_REPOSITORY: 'boardsesh/boardsesh',
      RUNNER_TEMP: scratch,
      PATH: `${bin}${delimiter}${process.env.PATH}`,
    },
  });
  const output = join(scratch, 'ci-test-results');
  return {
    result,
    names: readdirSync(output),
    reports: readdirSync(output).map((name) => readFileSync(join(output, name), 'utf8')),
    scratch,
  };
}

describe('exact-ID test report downloads', () => {
  it('downloads a newer lower ID and retains every same-path XML without running other ZIP members', () => {
    const { result, names, reports, scratch } = downloadFixture(
      {
        '16025763647': [
          { name: 'test-results/junit.xml', contents: '<testsuite failures="0"/>' },
          { name: 'other/junit.xml', contents: '<testsuite failures="1"/>' },
          { name: '../ignored.sh', contents: 'exit 99', mode: 0o100755 },
        ],
        '103': [{ name: 'test-results/junit.xml', contents: '<testsuite skipped="2"/>' }],
        '16025970069': [{ name: 'test-results/junit.xml', contents: 'STALE REPORT' }],
      },
      '16025763647,103',
    );
    expect(result.status).toBe(0);
    expect(names).toEqual(['000001.xml', '000002.xml', '000003.xml']);
    expect(reports).toEqual(['<testsuite failures="0"/>', '<testsuite failures="1"/>', '<testsuite skipped="2"/>']);
    expect(readdirSync(scratch)).not.toContain('ignored.sh');
    expect(readdirSync(scratch).some((name) => name.startsWith('ci-test-artifacts-'))).toBe(false);
  });

  it.each(['../escape.xml', '/escape.xml', `nested${String.fromCharCode(92)}escape.xml`])(
    'rejects an unsafe XML path: %s',
    (name) => {
      const { result, names } = downloadFixture({ '101': [{ name, contents: '<testsuite/>' }] }, '101');
      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain('Unsafe XML member');
      expect(names).toEqual([]);
    },
  );

  it.each([0o120777, 0o010644])('rejects non-regular XML members with mode %s', (mode) => {
    const { result, names } = downloadFixture({ '101': [{ name: 'report.xml', contents: '/outside', mode }] }, '101');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Unsafe XML member');
    expect(names).toEqual([]);
  });

  it('fails when any selected artifact is unavailable instead of reporting a partial shard set', () => {
    const { result } = downloadFixture({ '101': [{ name: 'report.xml', contents: '<testsuite/>' }] }, '101,102');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('Cannot download selected test artifact 102');
  });

  it('fails when a selected artifact contains no XML reports', () => {
    const { result } = downloadFixture({ '101': [{ name: 'readme.txt', contents: 'no report' }] }, '101');
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain('contains no regular XML');
  });
});

describe('completed test report publication', () => {
  function reports(passed = '10', failed = '0', skipped = '2') {
    vi.stubEnv('PR_NUMBER', '6255');
    vi.stubEnv('REPORT_OUTCOME', 'success');
    vi.stubEnv('REPORT_CONCLUSION', Number(failed) > 0 ? 'failure' : 'success');
    vi.stubEnv('REPORT_PASSED', passed);
    vi.stubEnv('REPORT_FAILED', failed);
    vi.stubEnv('REPORT_SKIPPED', skipped);
    return fixture();
  }

  it.each(['0', '3'])('creates one completed check with %s failures and actual counts', async (failed) => {
    const inputs = reports('10', failed, '2');
    await executeScript('publish', inputs);
    expect(inputs.github.rest.checks.create).toHaveBeenCalledExactlyOnceWith({
      owner: 'boardsesh',
      repo: 'boardsesh',
      name: 'CI Tests Report',
      head_sha: 'tested-head',
      status: 'completed',
      conclusion: failed === '0' ? 'success' : 'failure',
      details_url: 'https://github.com/boardsesh/boardsesh/actions/runs/456',
      output: {
        title: `10 passed, ${failed} failed, 2 skipped.`,
        summary: `10 passed, ${failed} failed, 2 skipped.\n\n[Full test report](https://github.com/boardsesh/boardsesh/actions/runs/456).`,
      },
    });
    expect(inputs.github.rest.checks.update).not.toHaveBeenCalled();
    expect(inputs.outputs.get('message')).toContain(`10 passed, ${failed} failed, 2 skipped.`);
  });

  it('accepts a report containing only skipped tests without inventing passes', async () => {
    const inputs = reports('0', '0', '4');
    await executeScript('publish', inputs);
    expect(inputs.outputs.get('message')).toContain('0 passed, 0 failed, 4 skipped.');
  });

  it.each(['', '-1', '1.5', 'NaN', '1e2', '1000000001', '9007199254740992'])(
    'rejects missing or malformed JUnit counts: %s',
    async (count) => {
      const inputs = reports(count);
      await expect(executeScript('publish', inputs)).rejects.toThrow(/JUnit count/);
      expect(inputs.github.rest.pulls.get).not.toHaveBeenCalled();
      expect(inputs.github.rest.checks.create).not.toHaveBeenCalled();
    },
  );

  it('reports the actual empty Vitest XML as neutral without inventing passing tests', async () => {
    // Exact XML from both changed-file shards in CI run 43947606632.
    const xml = readFileSync('scripts/__tests__/fixtures/ci-report-zero-tests.xml', 'utf8');
    const { testsuites } = await parseStringPromise(xml);
    expect(testsuites.$).toMatchObject({ tests: '0', failures: '0', errors: '0' });
    expect(testsuites.testsuite).toBeUndefined();
    const inputs = reports('0', '0', '0');
    await executeScript('publish', inputs);
    expect(inputs.github.rest.checks.create).toHaveBeenCalledExactlyOnceWith({
      owner: 'boardsesh',
      repo: 'boardsesh',
      name: 'CI Tests Report',
      head_sha: 'tested-head',
      status: 'completed',
      conclusion: 'neutral',
      details_url: 'https://github.com/boardsesh/boardsesh/actions/runs/456',
      output: {
        title: 'No tests ran. 0 passed, 0 failed, 0 skipped.',
        summary:
          'No tests ran. 0 passed, 0 failed, 0 skipped.\n\n[Full test report](https://github.com/boardsesh/boardsesh/actions/runs/456).',
      },
    });
    expect(inputs.github.rest.checks.update).not.toHaveBeenCalled();
    expect(inputs.outputs.get('message')).toContain('No tests ran. 0 passed, 0 failed, 0 skipped.');
  });

  it.each(['failure', 'timed_out', 'cancelled', 'skipped', 'neutral', ''])(
    'rejects zero tests from %s source CI',
    async (conclusion) => {
      const inputs = reports('0', '0', '0');
      inputs.run.conclusion = conclusion;
      await expect(executeScript('publish', inputs)).rejects.toThrow('requires successful source CI');
      expect(inputs.github.rest.pulls.get).not.toHaveBeenCalled();
      expect(inputs.github.rest.checks.create).not.toHaveBeenCalled();
    },
  );

  it.each(['failure', 'neutral', ''])('rejects a zero-test parser conclusion of %s', async (conclusion) => {
    const inputs = reports('0', '0', '0');
    vi.stubEnv('REPORT_CONCLUSION', conclusion);
    await expect(executeScript('publish', inputs)).rejects.toThrow('conclusion/count mismatch');
    expect(inputs.github.rest.checks.create).not.toHaveBeenCalled();
  });

  it('does not turn malformed XML into a neutral report', async () => {
    const inputs = reports('0', '0', '0');
    await expect(parseStringPromise('<testsuites><broken></testsuites>')).rejects.toThrow();
    vi.stubEnv('REPORT_OUTCOME', 'failure');
    await expect(executeScript('publish', inputs)).rejects.toThrow('parsing did not succeed');
    expect(inputs.github.rest.checks.create).not.toHaveBeenCalled();
  });

  it.each(['failure', 'skipped', 'cancelled'])('cannot publish after parser outcome %s', async (outcome) => {
    const inputs = reports();
    vi.stubEnv('REPORT_OUTCOME', outcome);
    await expect(executeScript('publish', inputs)).rejects.toThrow('parsing did not succeed');
    expect(inputs.github.rest.checks.create).not.toHaveBeenCalled();
  });

  it.each(['', 'success', 'neutral'])('rejects a conclusion inconsistent with failures: %s', async (conclusion) => {
    const inputs = reports('4', '1', '0');
    vi.stubEnv('REPORT_CONCLUSION', conclusion);
    await expect(executeScript('publish', inputs)).rejects.toThrow('conclusion/count mismatch');
    expect(inputs.github.rest.checks.create).not.toHaveBeenCalled();
  });

  it.each(['closed', 'advanced', 'other repository', 'other branch', 'other base'])(
    'skips a PR that became %s while parsing reports',
    async (state) => {
      const inputs = reports();
      if (state === 'closed') inputs.pullRequest.state = 'closed';
      if (state === 'advanced') inputs.pullRequest.head.sha = 'new-head';
      if (state === 'other repository') inputs.pullRequest.head.repo.full_name = 'other/boardsesh';
      if (state === 'other branch') inputs.pullRequest.head.ref = 'other';
      if (state === 'other base') inputs.pullRequest.base.repo.full_name = 'other/boardsesh';
      await executeScript('publish', inputs);
      expect(inputs.github.rest.checks.create).not.toHaveBeenCalled();
      expect(inputs.outputs.size).toBe(0);
    },
  );

  it('propagates GitHub create failure without a fabricated conclusion or PATCH', async () => {
    const inputs = reports();
    inputs.github.rest.checks.create.mockRejectedValueOnce(new Error('Not Found'));
    await expect(executeScript('publish', inputs)).rejects.toThrow('Not Found');
    expect(inputs.github.rest.checks.create).toHaveBeenCalledTimes(1);
    expect(inputs.github.rest.checks.update).not.toHaveBeenCalled();
    expect(inputs.outputs.size).toBe(0);
  });

  it('keeps zero-test GitHub errors as failures instead of inventing a passing check', async () => {
    const inputs = reports('0', '0', '0');
    inputs.github.rest.checks.create.mockRejectedValueOnce(new Error('Forbidden'));
    await expect(executeScript('publish', inputs)).rejects.toThrow('Forbidden');
    expect(inputs.github.rest.checks.create).toHaveBeenCalledTimes(1);
    expect(inputs.github.rest.checks.create.mock.calls[0][0].conclusion).toBe('neutral');
    expect(inputs.github.rest.checks.update).not.toHaveBeenCalled();
    expect(inputs.outputs.size).toBe(0);
  });

  it('skips a superseded zero-test report before creating a neutral check', async () => {
    const inputs = reports('0', '0', '0');
    inputs.pullRequest.head.sha = 'new-head';
    await executeScript('publish', inputs);
    expect(inputs.github.rest.checks.create).not.toHaveBeenCalled();
    expect(inputs.outputs.size).toBe(0);
  });

  it('requires GitHub to confirm the actual completed check before commenting', async () => {
    const inputs = reports();
    inputs.github.rest.checks.create.mockResolvedValueOnce({
      data: { head_sha: 'tested-head', status: 'in_progress', conclusion: '' },
    });
    await expect(executeScript('publish', inputs)).rejects.toThrow('did not confirm');
    expect(inputs.outputs.size).toBe(0);
  });

  it('parses trusted XML into a job summary and uses only its validated outputs', () => {
    const parse = publisherStep('report');
    expect(parse.uses).toBe('phoenix-actions/test-reporting@f957cd93fc2d848d556fa0d03c57bc79127b6b5e');
    expect(parse.with?.reporter).toBe('java-junit');
    expect(parse.with?.['output-to']).toBe('step-summary');
    expect(parse['continue-on-error']).toBeUndefined();
    expect(publisherStep('publish').env).toEqual({
      PR_NUMBER: '${{ steps.inspect.outputs.pr-number }}',
      REPORT_OUTCOME: '${{ steps.report.outcome }}',
      REPORT_CONCLUSION: '${{ steps.report.outputs.conclusion }}',
      REPORT_PASSED: '${{ steps.report.outputs.passed }}',
      REPORT_FAILED: '${{ steps.report.outputs.failed }}',
      REPORT_SKIPPED: '${{ steps.report.outputs.skipped }}',
    });
    expect(publisherStep('publish').if).toBe("steps.current.outputs.publish == 'true'");
    expect(publisherStep('Report publication failure').if).toBe("failure() && steps.current.outputs.publish == 'true'");
  });
});

describe('CI contribution gates', () => {
  it.each([
    '.github/workflows/publish-test-reports.yml',
    'scripts/ci-test-artifacts.py',
    'scripts/__tests__/ci-fork-workflow.test.ts',
  ])('routes a %s-only change to the mandatory unfiltered report guard', (changedPath) => {
    const filter = ci.jobs.changes.steps.find((step) => step.id === 'filter')?.with?.filters;
    expect(typeof filter).toBe('string');
    const filters = parse(String(filter)) as Record<string, string[]>;
    expect(filters.ciReports).toContain(changedPath);
    expect(filters.rootCi).not.toContain(changedPath);
    expect(ci.jobs.changes.outputs?.ciReports).toBe(
      "${{ github.event_name != 'pull_request' && 'true' || steps.filter.outputs.ciReports }}",
    );
    const install = ci.jobs.guards.steps.find((step) => step.id === 'install');
    expect(install).toBeDefined();
    expect(install?.if).toBeUndefined();
    expect(filters.rootCi).toContain('.github/workflows/ci.yml');
    expect(ci.jobs.guards.if).toBe('${{ !cancelled() }}');
    expect(ci.jobs['ci-status'].needs).toContain('guards');
    const reportGuard = ci.jobs.guards.steps.find((step) => step.id === 'ci-reports');
    expect(reportGuard).toBeDefined();
    expect([undefined, false]).toContain(reportGuard?.['continue-on-error']);
    expect(reportGuard?.if).toBe(
      "${{ !cancelled() && steps.install.outcome == 'success' && (needs.changes.outputs.ciReports == 'true' || needs.changes.outputs.rootCi == 'true') }}",
    );
    expect(reportGuard?.run).toBe(
      'vp test run --project scripts scripts/__tests__/ci-fork-workflow.test.ts --reporter=agent',
    );
    expect(reportGuard?.run).not.toContain('--changed');
  });

  it('requires a conventional PR title on every edit, including forks and bots', () => {
    const titleCheck = parse(readFileSync('.github/workflows/conventional-pr-title.yml', 'utf8')) as Workflow;
    expect(titleCheck.on).toEqual({
      pull_request: { types: ['opened', 'edited', 'synchronize', 'reopened', 'ready_for_review'] },
    });
    expect(titleCheck.permissions).toEqual({ contents: 'read' });
    const job = titleCheck.jobs['conventional-pr-title'];
    expect(job.if).toBeUndefined();
    expect(job['runs-on']).toBe('ubuntu-latest');
    const step = job.steps.find((entry) => entry.run?.includes('--pr-title'));
    if (!step?.run) throw new Error('Missing PR title validation step');
    expect(step.if).toBeUndefined();
    expect(step['continue-on-error']).toBeUndefined();
    expect(step.env?.PR_TITLE).toBe('${{ github.event.pull_request.title }}');
    expect(step.run).toBe('node scripts/check-commit-message.ts --pr-title "$PR_TITLE"');
    // A new import must also be present in the dependency-free sparse checkout.
    const files = job.steps[0].with?.['sparse-checkout'];
    if (typeof files !== 'string') throw new Error('Missing PR title checkout paths');
    mkdirSync('.boardsesh', { recursive: true });
    const checkout = mkdtempSync(resolve('.boardsesh/title-check-'));
    artifactScratch.push(checkout);
    for (const path of files.trim().split('\n')) {
      const source = path.replace(/^\//, '');
      const destination = resolve(checkout, source);
      if (!destination.startsWith(checkout + '/')) throw new Error('Invalid PR title checkout path');
      mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, readFileSync(source));
    }
    for (const [title, status] of [
      ['feat(mcp): plan a workout', 0],
      ['Merge branch main', 1],
      ['--range', 1],
      ['plain title', 1],
    ] as const) {
      const result = spawnSync('bash', ['-c', step.run], { cwd: checkout, env: { ...process.env, PR_TITLE: title } });
      expect(result.status).toBe(status);
    }
  });

  it('keeps individual commit checks advisory and supports historical titles', () => {
    expect(ci.jobs.guards.steps.some((step) => step.run?.includes('--pr-title'))).toBe(false);
    const advisoryChecks = ci.jobs.guards.steps.filter((step) => step.name?.startsWith('commit-lint'));
    expect(advisoryChecks).toHaveLength(2);
    for (const check of advisoryChecks) {
      expect(check['continue-on-error']).toBe(true);
      expect(check.id).toBeUndefined();
    }
    expect(categorize('Fix warm-up length near the lowest grades')).toBe('improved');
  });

  it.each([
    'test-default',
    'test-backend',
    'test-auth-compatibility',
    'test-auth-mirror',
    'test-ocr',
    'test-location-sync-integration',
  ])('still blocks ci-status when %s fails', (failedJob) => {
    const status = ci.jobs['ci-status'];
    expect(status.needs).toContain(failedJob);
    const run = status.steps[0].run;
    if (!run) throw new Error('No ci-status shell');
    const results = Object.fromEntries(
      (status.needs ?? []).map((job) => [job, { result: job === failedJob ? 'failure' : 'success' }]),
    );
    const execution = spawnSync('bash', ['-c', run], {
      encoding: 'utf8',
      env: { ...process.env, RESULTS: JSON.stringify(results) },
    });
    expect(execution.status).toBe(1);
    expect(execution.stdout).toContain(`${failedJob}: failure`);
  });
});
