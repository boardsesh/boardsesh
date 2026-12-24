#!/usr/bin/env node
/// <reference types="node" />

// Decides whether video.boardsesh.com needs a deploy, for deploy-hosted-beta.yml. The commit is compared
// with what went out before, not with the push before it. So the next run makes up for one that failed,
// was cancelled or never started.

import { appendFileSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { type CommitHistory, createCliGit } from './production-deploy-changes.mjs';

const FULL_SHA = /^[0-9a-f]{40}$/;

/** In infra/video, but in neither the Worker nor the encoder's image. */
export const NOT_SHIPPED = ['infra/video/.gitignore', 'infra/video/encoder/test_encoder.py'];

/**
 * The Worker imports no package and the encoder's image copies only its own folder, so nothing outside
 * infra/video ends up in them, the lockfile included. The tests fail when that changes. The workflow
 * counts because it holds the version of Wrangler, which bundles the Worker.
 */
export function isVideoServerFile(filePath: string) {
  return (
    filePath === '.github/workflows/deploy-hosted-beta.yml' ||
    (filePath.startsWith('infra/video/') && !NOT_SHIPPED.includes(filePath))
  );
}

/** A run of deploy-hosted-beta.yml, as GitHub lists it. */
export type WorkflowRun = {
  id: number;
  event: string;
  status: string;
  conclusion: string | null;
  head_branch: string;
  head_sha: string;
  display_title: string;
};

// GitHub gives a run that started by itself the head of main as its head_sha, which can be newer than
// what the run deployed. The commit it did deploy is in its title.
const commitOf = ({ event, display_title, head_sha }: WorkflowRun) =>
  display_title.split(' ').find((word) => FULL_SHA.test(word)) ?? (event === 'workflow_dispatch' ? head_sha : '');

type Question = {
  commit: string;
  startedByHand: boolean;
  /** In any order. */
  runs: WorkflowRun[];
  git: CommitHistory;
};

export function decideVideoDeploy({ commit, startedByHand, runs, git }: Question): { deploy: boolean; reason: string } {
  if (startedByHand) {
    return { deploy: true, reason: 'Started by hand.' };
  }
  // A skipped run is one that production-deploy.yml ended badly for. It looked at nothing.
  const finished = runs
    .filter((run) => run.head_branch === 'main' && run.status === 'completed' && run.conclusion !== 'skipped')
    .sort((left, right) => right.id - left.id);
  const succeeded = finished.filter((run) => run.conclusion === 'success');
  const out = [...new Set(succeeded.map(commitOf))].filter((earlier) => earlier && git.commitExists(earlier));

  // Somebody can start a deploy by hand while production is still busy with an older commit.
  if (out.some((earlier) => git.isAncestor(commit, earlier))) {
    return { deploy: false, reason: 'This commit or a newer one is out already.' };
  }
  // It may have changed the Worker before it failed. Without this, a revert would look like no change.
  if (finished.length > 0 && finished[0].conclusion !== 'success') {
    return { deploy: true, reason: `Run ${finished[0].id} did not finish.` };
  }
  const older = out.filter((earlier) => git.isAncestor(earlier, commit));
  if (older.length === 0) {
    return { deploy: true, reason: 'No earlier deploy to compare with.' };
  }
  const last = older.reduce((newest, earlier) => (git.isAncestor(newest, earlier) ? earlier : newest));
  const changed = git.changedFiles(last, commit).filter(isVideoServerFile);
  return changed.length > 0
    ? { deploy: true, reason: `Changed since ${last}: ${changed.join(', ')}` }
    : { deploy: false, reason: `Nothing changed since ${last}.` };
}

function main() {
  const { COMMIT = '', GITHUB_EVENT_NAME, GITHUB_OUTPUT, GITHUB_SHA = '', RUNS_JSON = '' } = process.env;
  const git = createCliGit();
  // The workflow runs this commit's code with the production secrets.
  if (!FULL_SHA.test(COMMIT) || !git.isAncestor(COMMIT, GITHUB_SHA)) {
    throw new Error('The commit to deploy is not on main.');
  }
  const { workflow_runs: runs } = JSON.parse(readFileSync(RUNS_JSON, 'utf8')) as { workflow_runs: WorkflowRun[] };
  const startedByHand = GITHUB_EVENT_NAME === 'workflow_dispatch';
  const { deploy, reason } = decideVideoDeploy({ commit: COMMIT, startedByHand, runs, git });
  console.log(`${deploy ? 'Deploy' : 'Leave'} the video server. ${reason}`);
  if (GITHUB_OUTPUT) {
    appendFileSync(GITHUB_OUTPUT, `deploy=${deploy}\ncommit=${COMMIT}\n`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main();
}
