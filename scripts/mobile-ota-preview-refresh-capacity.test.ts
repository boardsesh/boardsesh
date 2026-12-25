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

function sandbox(pr: number, status = 'queued', minutesAgo = 2) {
  return {
    head_branch: 'ci-sandbox/ota-preview/pr-' + pr + '/456',
    status,
    created_at: new Date(Date.now() - minutesAgo * 60_000).toISOString(),
  };
}
type PreviewRun = ReturnType<typeof sandbox> & { display_title?: string };

async function runDispatch(dispatch: string, runs: PreviewRun[] = []) {
  const script = refresh.jobs.dispatch.steps[0].with?.script;
  if (!script) {
    throw new Error('Dispatch script missing');
  }
  const actions = { listWorkflowRuns: vi.fn(), createWorkflowDispatch: vi.fn(async (_request: unknown) => ({})) };
  const paginate = vi.fn(async (_method: unknown, _options: { created: string }) => [] as PreviewRun[]);
  paginate.mockResolvedValueOnce([]).mockResolvedValueOnce(runs);
  const core = { info: vi.fn() };
  const previous = process.env.DISPATCH;
  process.env.DISPATCH = dispatch;
  try {
    // Execute the workflow's own code with injected API objects.
    // oxlint-disable-next-line no-implied-eval
    const run = new Function('github', 'context', 'core', `return (async () => {\n${script}\n})();`) as (
      github: unknown,
      context: unknown,
      core: unknown,
    ) => Promise<void>;
    await run(
      { rest: { actions }, paginate },
      { repo: { owner: 'boardsesh', repo: 'boardsesh' }, payload: { repository: { default_branch: 'main' } } },
      core,
    );
  } finally {
    if (previous === undefined) {
      delete process.env.DISPATCH;
    } else {
      process.env.DISPATCH = previous;
    }
  }
  const windows = paginate.mock.calls.map(([, options]) => options.created.split('..').map(Date.parse));
  expect(windows).toHaveLength(4);
  for (const [index, [start, end]] of windows.entries()) {
    expect(end - start).toBe(6 * 60 * 60 * 1000);
    if (index > 0) {
      expect(end).toBe(windows[index - 1][0]);
    }
  }
  expect(paginate).toHaveBeenCalledWith(
    actions.listWorkflowRuns,
    expect.objectContaining({
      workflow_id: 'mobile-ota-preview.yml',
      event: 'workflow_dispatch',
      per_page: 100,
    }),
  );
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

  it('bounds the 69-PR burst and stops dispatching when the pool is full', async () => {
    const plan = JSON.stringify(Array.from({ length: 69 }, (_, index) => index + 1));
    expect(await runDispatch(plan)).toHaveBeenCalledTimes(8);
    const busy = Array.from({ length: 12 }, (_, index) => sandbox(index + 1));
    expect(await runDispatch(plan, busy)).not.toHaveBeenCalled();
  });

  it('defers dispatch when a search window reaches the Actions results limit', async () => {
    await expect(
      runDispatch(
        '[1]',
        Array.from({ length: 1000 }, () => sandbox(2, 'completed')),
      ),
    ).rejects.toThrow('Incomplete preview history');
  });

  it('skips active main attempts and puts failed handoffs behind untried PRs', async () => {
    const publisher = parse(
      readFileSync(resolve(import.meta.dirname, '../.github/workflows/mobile-ota-preview.yml'), 'utf8'),
    ) as {
      'run-name': string;
    };
    expect(publisher['run-name']).toContain("format('OTA preview PR #{0}', inputs.pr)");
    const dispatch = await runDispatch('[1,2,3]', [
      { ...sandbox(1, 'completed'), head_branch: 'main', display_title: 'OTA preview PR #1' },
      { ...sandbox(2, 'queued'), head_branch: 'main', display_title: 'OTA preview PR #2' },
    ]);
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(dispatch).toHaveBeenNthCalledWith(1, expect.objectContaining({ inputs: { pr: '3' } }));
    expect(dispatch).toHaveBeenNthCalledWith(2, expect.objectContaining({ inputs: { pr: '1' } }));
  });

  it.each(['pending', 'queued', 'in_progress'])(
    'waits for %s main handoffs with unknown PR numbers',
    async (status) => {
      expect(await runDispatch('[7]', [{ ...sandbox(7, status), head_branch: 'main' }])).not.toHaveBeenCalled();
    },
  );

  it('counts each active PR once, skips it and prioritizes untried previews', async () => {
    const dispatch = await runDispatch('[1,2,3,4,5,6,7,8,9,10]', [
      sandbox(1, 'pending'),
      sandbox(1, 'in_progress'),
      sandbox(2),
      sandbox(3, 'completed', 1),
      sandbox(4, 'completed', 3),
      { ...sandbox(5, 'completed'), head_branch: 'main' },
    ]);
    expect(dispatch.mock.calls.map(([request]) => (request as { inputs: { pr: string } }).inputs.pr)).toEqual([
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
    ]);
  });

  it('retries the oldest previous attempts first, using the latest attempt per PR', async () => {
    const dispatch = await runDispatch('[1,2]', [
      sandbox(1, 'completed', 1),
      sandbox(1, 'completed', 5),
      sandbox(2, 'completed', 3),
    ]);
    expect(dispatch).toHaveBeenNthCalledWith(1, expect.objectContaining({ inputs: { pr: '2' } }));
  });
});
