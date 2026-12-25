import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parse } from 'yaml';
import * as inputs from './lib/app-build-inputs.mjs';
import * as stacks from './lib/ota-preview-stacks.mjs';

type Step = { id?: string; if?: string; with?: { script?: string } };
type Job = { steps: Step[]; if?: string };
function workflow(name: string) {
  return parse(readFileSync(resolve(import.meta.dirname, `../.github/workflows/mobile-ota-${name}.yml`), 'utf8')) as {
    jobs: Record<string, Job>;
  };
}

const repo = { owner: 'boardsesh', repo: 'boardsesh' };
const repository = 'boardsesh/boardsesh';
const pull = (number: number, base = 'main', owner = repository) => ({
  number,
  state: 'open',
  head: { sha: String(number).repeat(40), ref: 'branch-' + number, repo: { full_name: owner } },
  base: { ref: base, sha: 'e'.repeat(40) },
});
const bottom = pull(1);
const middle = pull(2, bottom.head.ref);
const tip = pull(3, middle.head.ref);
const open = [tip, bottom, middle];
const gate = workflow('preview').jobs.gate;
const boot = workflow('boot-check').jobs;

async function run(
  pr: ReturnType<typeof pull>,
  eventName = 'pull_request',
  pulls = open,
  step = gate.steps.find((entry) => entry.id === 'decide'),
  action = 'synchronize',
) {
  const script = step?.with?.script;
  if (!script) {
    throw new Error('Missing workflow script');
  }
  const list = vi.fn();
  const listFiles = vi.fn();
  const github = {
    rest: {
      pulls: { list, listFiles, get: async () => ({ data: pr }) },
      repos: {
        getBranch: async () => ({ data: { commit: { sha: 'a'.repeat(40) } } }),
        listDeployments: async () => ({ data: [] }),
      },
    },
    paginate: vi.fn(async (method, options) => {
      if (method === list) {
        return pulls;
      }
      if (method !== listFiles) {
        throw new Error('Unexpected API call');
      }
      return [{ filename: options.pull_number === 1 ? 'packages/mobile/app.config.ts' : 'docs/readme.md' }];
    }),
  };
  const context = {
    repo,
    eventName,
    ref: 'refs/heads/main',
    payload: { action, pull_request: pr, inputs: { pr: String(pr.number) } },
  };
  const outputs = new Map<string, string>();
  const core = { info: vi.fn(), notice: vi.fn(), setOutput: (key: string, value: string) => outputs.set(key, value) };
  const executable = script
    .replace(/await import\(`.*\/app-build-inputs.mjs`\)/g, 'appBuildInputs')
    .replace(/await import\(`.*\/ota-preview-stacks.mjs`\)/g, 'stacks');
  const env = { HEAD_SHA: pr.head.sha, PR_NUMBER: String(pr.number), STACKED: 'true' };
  // oxlint-disable-next-line no-implied-eval
  const execute = new Function(
    'github',
    'context',
    'core',
    'appBuildInputs',
    'stacks',
    'process',
    `return (async () => {\n${executable}\n})();`,
  );
  await execute(github, context, core, inputs, stacks, { env });
  return outputs;
}

describe('OTA stack gate', () => {
  it.each(['pull_request', 'workflow_dispatch'])(
    'skips lower layers and includes inherited native inputs for %s',
    async (event) => {
      for (const lower of [bottom, middle]) {
        expect((await run(lower, event)).get('action')).toBe('skip');
      }
      const result = await run(tip, event);
      expect(result.get('action')).toBe(event === 'pull_request' ? 'publish' : 'handoff');
      expect(result.get('stacked')).toBe('true');
      expect(result.get('needs_reset')).toBe('true');
      expect(result.get('head_sha')).toBe(tip.head.sha);
    },
  );

  it('pins main as the source base so the candidate includes the whole stack', async () => {
    const result = await run(
      tip,
      'pull_request',
      open,
      gate.steps.find((step) => step.id === 'pin'),
    );
    expect(result.get('source_base_ref')).toBe('main');
    expect(result.get('source_base_sha')).toBe('a'.repeat(40));
  });

  it('skips only the covered PR selfcheck, never substituting a different receipt', async () => {
    const step = boot.resolve.steps.find((entry) => entry.id === 'stack');
    expect(step?.if).toBe("github.event_name == 'pull_request' && !inputs.called");
    expect((await run(middle, 'pull_request', open, step)).get('covered')).toBe('true');
    expect((await run(tip, 'pull_request', open, step)).get('covered')).toBe('false');
    for (const job of [boot.ios, boot.android, boot.verdict]) {
      expect(job.if).toContain("needs.resolve.outputs.covered != 'true'");
    }
  });

  it('still cleans closed layers and standalone PRs with no mobile changes', async () => {
    const closed = await run(bottom, 'pull_request', [], undefined, 'closed');
    expect(closed.get('action')).toBe('cleanup');
    expect(closed.get('cleanup_reason')).toBe('closed');
    const pr = pull(7);
    const result = await run(pr, 'workflow_dispatch', [pr]);
    expect(result.get('action')).toBe('cleanup');
    expect(result.get('cleanup_reason')).toBe('no-mobile');
    expect(result.get('head_sha')).toBe(pr.head.sha);
  });

  it('does not suppress a standalone preview for a fork or trust a stale stack', async () => {
    const fork = pull(4, bottom.head.ref, 'elsewhere/fork');
    expect((await run(bottom, 'pull_request', [bottom, fork])).get('action')).toBe('publish');
    expect((await run(fork, 'pull_request')).get('action')).toBe('skip');
    await expect(run(tip, 'pull_request', [bottom, middle])).rejects.toThrow('moved');
    expect((await run(middle, 'pull_request', [middle, tip])).get('action')).toBe('skip');
  });

  it('only preserves existing previews for complete comparisons without mobile inputs', () => {
    const files = [{ filename: 'docs/readme.md' }];
    expect(stacks.comparisonChangesApp({ status: 'ahead', files })).toBe(false);
    expect(stacks.comparisonChangesApp({ status: 'diverged', files })).toBe(true);
    expect(stacks.comparisonChangesApp({ status: 'ahead', files: Array(300).fill(files[0]) })).toBe(true);
    expect(
      stacks.comparisonChangesApp({
        status: 'ahead',
        files: [{ ...files[0], previous_filename: 'packages/mobile/app/index.tsx' }],
      }),
    ).toBe(true);
  });
});
