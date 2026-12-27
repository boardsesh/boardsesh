/// <reference types="node" />

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import manifest from '../../infra/video/wrangler.json';
import { decideVideoDeploy, isVideoServerFile, NOT_SHIPPED, type WorkflowRun } from '../video-deploy-changes';

const root = resolve(import.meta.dirname, '../..');
const read = (path: string) => readFileSync(resolve(root, path), 'utf8');

// Main, oldest first. A commit is its place in this list, spelled as a SHA.
const history = [
  [],
  ['infra/video/worker/job.ts'],
  ['packages/backend/src/index.ts'],
  ['infra/video/encoder/encode.py', 'packages/backend/src/index.ts'],
  // Puts commit 3 back.
  ['infra/video/encoder/encode.py'],
  ['docs/operations/hosted-beta.md'],
];
const sha = (place: number) => String(place).padStart(40, '0');
const place = (commit: string) => Number(commit);
const git = {
  commitExists: (commit: string) => place(commit) < history.length,
  isAncestor: (older: string, newer: string) => place(older) <= place(newer),
  changedFiles: (base: string, head: string) => {
    const files = history.slice(place(base) + 1, place(head) + 1).flat();
    const isUndone = place(base) < 3 && place(head) >= 4;
    return files.filter((file) => !(isUndone && file === 'infra/video/encoder/encode.py'));
  },
};

let lastId = 0;
/** A run that started by itself. Main went on to its last commit in the meantime. */
const run = (commit: number, conclusion: string | null = 'success', more: Partial<WorkflowRun> = {}): WorkflowRun => ({
  id: ++lastId,
  event: 'workflow_run',
  status: conclusion ? 'completed' : 'in_progress',
  conclusion,
  head_branch: 'main',
  head_sha: sha(history.length - 1),
  display_title: `Video Server Deploy ${sha(commit)}`,
  ...more,
});
/** The runs are oldest first here. GitHub lists the newest first. */
const decide = (commit: number, runs: WorkflowRun[], startedByHand = false) =>
  decideVideoDeploy({ commit: sha(commit), startedByHand, runs: [...runs].reverse(), git });

describe('whether the video server needs a deploy', () => {
  it('deploys when the Worker or the encoder changed since the last deploy', () => {
    expect(decide(1, [run(0)])).toMatchObject({ deploy: true, reason: expect.stringContaining('worker/job.ts') });
    expect(decide(2, [run(1)]).deploy).toBe(false);
    expect(decide(3, [run(0), run(1), run(2)]).deploy).toBe(true);
    expect(decide(5, [run(4)]).deploy).toBe(false);
  });

  it('makes up for runs that failed, were cancelled or never came', () => {
    for (const conclusion of ['failure', 'cancelled', 'timed_out']) {
      expect(decide(2, [run(0), run(1, conclusion)]).deploy).toBe(true);
    }
    expect(decide(2, [run(0)]).deploy).toBe(true);
    // Commit 1 never got a run, because its production deploy failed.
    expect(decide(2, [run(0), run(1, 'skipped')]).deploy).toBe(true);
    expect(decide(2, [run(1), run(1, 'skipped')]).deploy).toBe(false);
  });

  it('deploys a revert when the change it takes back failed halfway', () => {
    expect(decide(4, [run(2)]).deploy).toBe(false);
    expect(decide(4, [run(2), run(3, 'failure')]).deploy).toBe(true);
    expect(decide(5, [run(2), run(3, 'failure'), run(4)]).deploy).toBe(false);
  });

  it('goes back to the version before a failed deploy, when production does', () => {
    const redeployed = [run(2), run(3, 'failure')];
    expect(decide(2, redeployed).deploy).toBe(true);
    // Now commit 2 is out again, so taking commit 3 back changes nothing.
    expect(decide(4, [...redeployed, run(2)]).deploy).toBe(false);
  });

  it('remembers a failed deploy by hand after a run that had nothing newer to ship', () => {
    const byHand = { event: 'workflow_dispatch', head_sha: sha(3) };
    const newSecretFailed = [run(2), run(3, 'success', byHand), run(3, 'failure', byHand)];
    // Production was still busy with commit 2 all that time.
    expect(decide(2, newSecretFailed).deploy).toBe(false);
    expect(decide(3, [...newSecretFailed, run(2)]).deploy).toBe(true);
    expect(decide(5, [...newSecretFailed, run(2), run(2)]).deploy).toBe(true);
    expect(decide(5, [...newSecretFailed, run(2), run(4)]).deploy).toBe(false);
  });

  it('never puts an older version over one that somebody deployed by hand', () => {
    const byHand = run(3, 'success', { event: 'workflow_dispatch', head_sha: sha(3) });
    expect(decide(1, [run(0), byHand]).deploy).toBe(false);
    // The run for commit 1 found nothing to do. Commit 3 is still what is out.
    expect(decide(2, [run(0), byHand, run(1)]).deploy).toBe(false);
    expect(decide(4, [run(0), byHand, run(1)]).deploy).toBe(true);
  });

  it('goes by the title of a run, and by its commit only when somebody started it', () => {
    const untitled = { display_title: 'Deploy private beta videos', head_sha: sha(2) };
    expect(decide(2, [run(0, 'success', { ...untitled, event: 'workflow_dispatch' })]).deploy).toBe(false);
    expect(decide(2, [run(0, 'success', untitled)])).toMatchObject({ reason: expect.stringContaining('No earlier') });
  });

  it('ignores other branches, commits it does not know and the run that asks', () => {
    const elsewhere = run(2, 'success', { head_branch: 'video-test' });
    for (const runs of [[], [elsewhere], [run(history.length)], [run(2, null)]]) {
      expect(decide(2, runs)).toMatchObject({ deploy: true, reason: expect.stringContaining('No earlier') });
    }
  });

  it('always deploys when started by hand, for a new secret', () => {
    expect(decide(2, [run(2)], true).deploy).toBe(true);
  });
});

describe('what ends up in the Worker and the encoder', () => {
  const files = execFileSync('git', ['ls-files', 'infra/video'], { cwd: root, encoding: 'utf8' }).trim().split('\n');
  const worker = files.filter((file) => file.startsWith('infra/video/worker/'));

  it('counts everything in infra/video but the tests, and the version of Wrangler', () => {
    expect(worker).toContain('infra/video/worker/index.ts');
    expect(files.filter((file) => !isVideoServerFile(file))).toEqual(NOT_SHIPPED);
    expect(read('.github/workflows/deploy-hosted-beta.yml')).toMatch(/wrangler@\d+\.\d+\.\d+ deploy/);
    expect(isVideoServerFile('.github/workflows/deploy-hosted-beta.yml')).toBe(true);
  });

  it('leaves the checks around the deploy, the image test and the lockfile out', () => {
    const others = ['scripts/hosted-beta-deploy.ts', '.github/workflows/hosted-beta-video.yml', 'pnpm-lock.yaml'];
    expect(others.filter(isVideoServerFile)).toEqual([]);
  });

  it('imports nothing from outside the Worker', () => {
    const imports = worker.flatMap((file) =>
      [...read(file).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*['"]([^'"]+)['"]/g)].map(([, from]) => from),
    );
    expect(imports).toContain('./job');
    // A package here means that pnpm-lock.yaml counts too. See isVideoServerFile.
    expect(imports.filter((from) => !/^\.\/[a-z-]+$/.test(from) && from !== 'cloudflare:workers')).toEqual([]);
    expect(manifest.main).toBe('worker/index.ts');
  });

  it('builds the encoder from its own folder and a fixed base image', () => {
    expect(manifest.containers.map(({ images }) => images)).toEqual([{ base: { dockerfile: './encoder/Dockerfile' } }]);
    const dockerfile = read('infra/video/encoder/Dockerfile');
    const bases = dockerfile.match(/^FROM .*/gm);
    expect(bases).toEqual([expect.stringMatching(/@sha256:[0-9a-f]{64}$/)]);
    const [ignored, ...letIn] = read('infra/video/encoder/.dockerignore').trim().split('\n');
    expect(ignored).toBe('*');
    for (const file of NOT_SHIPPED.filter((path) => path.startsWith('infra/video/encoder/'))) {
      expect(letIn).not.toContain('!' + file.split('/').pop());
    }
  });
});

type Step = {
  name?: string;
  uses?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
};
type Job = { if?: string; needs?: unknown; environment?: string; env?: unknown; steps: Step[]; permissions?: unknown };
type Workflow = {
  name: string;
  'run-name': string;
  on: Record<string, unknown>;
  permissions: unknown;
  concurrency: unknown;
  jobs: Record<string, Job>;
};

describe('the workflow that deploys the video server', () => {
  const source = read('.github/workflows/deploy-hosted-beta.yml');
  const production = read('.github/workflows/production-deploy.yml');
  const workflow = parse(source) as Workflow;
  const { changes, deploy, notify } = workflow.jobs;

  it('starts after a production deploy on main, or by hand, and never for a pull request', () => {
    // Under another name GitHub would never start it, and nothing would say so.
    expect(workflow.on).toEqual({
      workflow_run: { workflows: [(parse(production) as Workflow).name], types: ['completed'], branches: ['main'] },
      workflow_dispatch: null,
    });
    expect(changes.if).toContain("github.event.workflow_run.conclusion == 'success'");
    expect(changes.if).toContain('github.event.workflow_run.head_repository.full_name == github.repository');
    expect(changes.if).toContain("github.ref == 'refs/heads/main'");
  });

  it('stays out of the production deploy, where a failure would hold back app updates', () => {
    expect(production).not.toContain('deploy-hosted-beta');
  });

  it('deploys the commit that production deployed, and says which in its title', () => {
    const commit = '${{ github.event.workflow_run.head_sha || github.sha }}';
    expect(workflow['run-name']).toMatch(/^[^$]+ \$/);
    expect(workflow['run-name'].endsWith(commit)).toBe(true);
    expect(changes.steps.at(-1)?.env?.COMMIT).toBe(commit);
    expect(deploy.needs).toBe('changes');
    expect(deploy.if).toBe("needs.changes.outputs.deploy == 'true'");
    const checkout = deploy.steps.find((step) => step.uses?.startsWith('actions/checkout@'));
    expect(checkout?.with).toEqual({ ref: '${{ needs.changes.outputs.commit }}', 'persist-credentials': false });
  });

  it('tests the encoder like a pull request does, before anything changes', () => {
    const { encoder } = (parse(read('.github/workflows/hosted-beta-video.yml')) as Workflow).jobs;
    const isEncoderTest = ({ run }: Step) => run?.includes('docker') === true;
    const tests = encoder.steps.filter(isEncoderTest);
    expect(tests).toHaveLength(2);
    const firstChange = deploy.steps.findIndex(({ run }) => run?.includes('hosted-beta-deploy.ts prepare'));
    expect(deploy.steps.slice(0, firstChange).filter(isEncoderTest)).toEqual(tests);
  });

  it('runs one at a time and drops nobody who waits', () => {
    expect(workflow.concurrency).toEqual({ group: 'deploy-hosted-beta', 'cancel-in-progress': false, queue: 'max' });
  });

  it('gives secrets only to the steps that need them', () => {
    const jobsWithSecrets = Object.entries(workflow.jobs).filter(([, job]) => JSON.stringify(job).includes('secrets.'));
    expect(jobsWithSecrets.map(([name]) => name)).toEqual(['deploy', 'notify']);
    expect(changes.environment).toBeUndefined();
    const steps = deploy.steps.filter((step) => JSON.stringify(step).includes('secrets.'));
    expect(steps.map(({ name }) => name)).toEqual([
      'Check private buckets, upload expiry and queues',
      'Deploy the video Worker and encoder',
      'Verify video hostname, authenticated Worker status and playback key',
    ]);
    expect(deploy.env).toBeUndefined();
    expect(workflow.permissions).toEqual({ contents: 'read' });
    expect(Object.values(workflow.jobs).map(({ permissions }) => permissions)).toEqual([
      { contents: 'read', actions: 'read' },
      { contents: 'read', actions: 'read' },
      {},
    ]);
  });

  it('tells Discord about every deploy and every failure', () => {
    expect(notify.needs).toEqual(['changes', 'deploy']);
    for (const part of ['always()', "'failure'", "'cancelled'", "needs.deploy.result == 'success'"]) {
      expect(notify.if).toContain(part);
    }
  });
});
