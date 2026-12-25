import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';

const refresh = parse(
  readFileSync(resolve(import.meta.dirname, '../.github/workflows/mobile-ota-preview-refresh.yml'), 'utf8'),
) as {
  on: { schedule: { cron: string }[] };
  jobs: {
    plan: { if: string };
    dispatch: { concurrency: unknown; steps: Array<{ with?: { script?: string } }> };
  };
};

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function sandbox(pr: number, status = 'queued', age = 10) {
  return {
    head_branch: 'ci-sandbox/ota-preview/pr-' + pr + '/456',
    status,
    updated_at: minutesAgo(age),
  };
}
type PreviewRun = ReturnType<typeof sandbox> & {
  display_title?: string;
  conclusion?: string;
  pull_requests?: { number: number }[];
};
type Queue = {
  refreshWait?: number;
  deployStatus?: 'queued' | 'in_progress';
  deploymentJobs?: { name: string; status: string; created_at: string }[];
};

async function runDispatch(dispatch: string, runs: PreviewRun[] = [], queue: Queue = {}) {
  const script = refresh.jobs.dispatch.steps[0].with?.script;
  if (!script) {
    throw new Error('Dispatch script missing');
  }
  const actions = {
    listWorkflowRuns: vi.fn(),
    listJobsForWorkflowRun: vi.fn(),
    createWorkflowDispatch: vi.fn(async (_request: { inputs: { pr: string } }) => ({})),
  };
  const windows: Record<string, number[][]> = { workflow_dispatch: [], pull_request: [] };
  const paginate = vi.fn(
    async (
      method: unknown,
      options: {
        run_id: number;
        workflow_id: string;
        status: string;
        event: string;
        created: string;
      },
    ) => {
      if (method === actions.listJobsForWorkflowRun) {
        if (options.run_id === 123) {
          return [
            { name: 'plan', started_at: minutesAgo(3 + (queue.refreshWait ?? 0)) },
            { name: 'dispatch', created_at: minutesAgo(queue.refreshWait ?? 0), started_at: minutesAgo(0) },
          ];
        }
        expect(options.run_id).toBe(456);
        return queue.deploymentJobs ?? [];
      }
      expect(method).toBe(actions.listWorkflowRuns);
      if (options.workflow_id === 'production-deploy.yml') {
        return queue.deployStatus === options.status ? [{ id: 456 }] : [];
      }
      expect(options.workflow_id).toBe('mobile-ota-preview.yml');
      const history = windows[options.event];
      history.push(options.created.split('..').map(Date.parse));
      if (history.length !== 1) {
        return [];
      }
      return runs.filter((run) => Boolean(run.pull_requests) === (options.event === 'pull_request'));
    },
  );
  const core = { info: vi.fn() };
  // Execute the workflow's own code with injected API objects.
  // oxlint-disable-next-line no-implied-eval
  const run = new Function('github', 'context', 'core', 'process', `return (async () => {\n${script}\n})();`) as (
    github: unknown,
    context: unknown,
    core: unknown,
    process: unknown,
  ) => Promise<void>;
  await run(
    { rest: { actions }, paginate },
    {
      runId: 123,
      repo: { owner: 'boardsesh', repo: 'boardsesh' },
      payload: { repository: { default_branch: 'main' } },
    },
    core,
    { env: { DISPATCH: dispatch } },
  );
  if (actions.createWorkflowDispatch.mock.calls.length) {
    for (const history of Object.values(windows)) {
      expect(history).toHaveLength(4);
      for (const [index, [start, end]] of history.entries()) {
        expect(end - start).toBe(6 * 60 * 60 * 1000);
        if (index > 0) {
          expect(end).toBe(history[index - 1][0]);
        }
      }
    }
  }
  return actions.createWorkflowDispatch;
}

describe('preview refresh capacity', () => {
  it('queues the default-branch publisher once per planned PR', async () => {
    const createWorkflowDispatch = await runDispatch('[7,12]');
    const request = (pr: string) => ({
      owner: 'boardsesh',
      repo: 'boardsesh',
      workflow_id: 'mobile-ota-preview.yml',
      ref: 'main',
      inputs: { pr },
    });
    expect(createWorkflowDispatch.mock.calls).toEqual([[request('7')], [request('12')]]);
  });

  it.each(['{"pr":7}', '["7"]', '[0]', '[1.5]'])('rejects a malformed plan %s', async (dispatch) => {
    await expect(runDispatch(dispatch)).rejects.toThrow('list of PR numbers');
  });

  it('serializes the check and rechecks deferred work hourly without another push', () => {
    expect(refresh.jobs.dispatch.concurrency).toEqual({
      group: 'mobile-ota-preview-base-dispatch',
      'cancel-in-progress': false,
    });
    expect(refresh.on.schedule).toEqual([{ cron: '23 * * * *' }]);
    expect(refresh.jobs.plan.if).toContain("github.event_name == 'schedule'");
  });

  it('allows all eligible PRs when runners are available, even with many unrelated builds', async () => {
    const plan = JSON.stringify(Array.from({ length: 69 }, (_, index) => index + 1));
    const busy = Array.from({ length: 12 }, (_, index) => sandbox(index + 100, 'in_progress'));
    expect(await runDispatch(plan, busy)).toHaveBeenCalledTimes(69);
  });

  it('defers an automatic batch when its own job waited five minutes for a runner', async () => {
    expect(await runDispatch('[1,2]', [], { refreshWait: 5 })).not.toHaveBeenCalled();
    expect(await runDispatch('[1,2]', [], { refreshWait: 4 })).toHaveBeenCalledTimes(2);
  });

  it.each(['queued', 'in_progress'] as const)('protects delayed production jobs in %s runs', async (deployStatus) => {
    const deploymentJobs = [{ name: 'deploy-web', status: 'queued', created_at: minutesAgo(5) }];
    expect(await runDispatch('[1,2]', [], { deployStatus, deploymentJobs })).not.toHaveBeenCalled();
  });

  it('ignores build duration and short production waits', async () => {
    const deploymentJobs = [
      { name: 'build-web', status: 'in_progress', created_at: minutesAgo(45) },
      { name: 'deploy-backend', status: 'queued', created_at: minutesAgo(3) },
    ];
    expect(await runDispatch('[1,2]', [], { deployStatus: 'in_progress', deploymentJobs })).toHaveBeenCalledTimes(2);
  });

  it('handles unknown production and preview timestamps at the affected scope', async () => {
    const deploymentJobs = [{ name: 'deploy-web', status: 'queued', created_at: 'invalid' }];
    await expect(runDispatch('[1,2]', [], { deployStatus: 'queued', deploymentJobs })).rejects.toThrow(
      'Unknown production queue age',
    );
    const dispatch = await runDispatch('[1,2]', [
      { ...sandbox(1, 'completed'), updated_at: 'invalid', conclusion: 'failure' },
    ]);
    expect(dispatch.mock.calls.map(([request]) => request.inputs.pr)).toEqual(['2']);
  });

  it('defers dispatch when a search window reaches the Actions results limit', async () => {
    await expect(
      runDispatch(
        '[1]',
        Array.from({ length: 1000 }, () => sandbox(2, 'completed')),
      ),
    ).rejects.toThrow('Incomplete preview history');
  });

  it('deduplicates handoffs, sandbox builds and direct PR builds without holding unrelated PRs', async () => {
    const publisher = parse(
      readFileSync(resolve(import.meta.dirname, '../.github/workflows/mobile-ota-preview.yml'), 'utf8'),
    ) as { 'run-name': string };
    expect(publisher['run-name']).toContain("format('OTA preview PR #{0}', inputs.pr)");
    const dispatch = await runDispatch('[1,2,3,4,5,5]', [
      { ...sandbox(1, 'pending'), head_branch: 'main', display_title: 'OTA preview PR #1' },
      sandbox(2, 'queued'),
      sandbox(3, 'in_progress'),
      { ...sandbox(4), head_branch: 'feat/test', pull_requests: [{ number: 4 }] },
      { ...sandbox(6), head_branch: 'main' },
    ]);
    expect(dispatch.mock.calls.map(([request]) => request.inputs.pr)).toEqual(['5']);
  });

  it('rechecks attempts completed during planning and backs off only the latest failure for an hour', async () => {
    const dispatch = await runDispatch('[1,2,3,4,5,6]', [
      { ...sandbox(1, 'completed', 1), conclusion: 'success' },
      { ...sandbox(2, 'completed', 59), conclusion: 'failure' },
      { ...sandbox(3, 'completed', 60), conclusion: 'failure' },
      { ...sandbox(4, 'completed', 30), conclusion: 'timed_out' },
      { ...sandbox(5, 'completed', 6), conclusion: 'success' },
      { ...sandbox(5, 'completed', 10), conclusion: 'failure' },
      {
        ...sandbox(6, 'completed', 10),
        head_branch: 'main',
        display_title: 'OTA preview PR #6',
        conclusion: 'failure',
      },
    ]);
    expect(dispatch.mock.calls.map(([request]) => request.inputs.pr)).toEqual(['3', '5']);
  });
});
