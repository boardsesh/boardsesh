/// <reference types="node" />

import { execFileSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { commitSha, git } from './release-ota-record.ts';
import { parseReleaseBranch } from './release-ota-source.ts';

interface BranchRule {
  ruleset_id: number;
  type: string;
  parameters?: { required_status_checks?: { context: string; integration_id: number }[] };
}

type Pull = {
  number: number;
  merged: boolean;
  state: string;
  merge_commit_sha: string;
  head: { sha: string; ref: string; repo: { full_name: string } };
  base: { ref: string; repo: { full_name: string } };
};

interface CheckRun {
  name: string;
  head_sha: string;
  app: { id: number };
  conclusion: string | null;
  status: string;
  check_suite: { id: number };
}

interface ActionsRun {
  id: number;
  head_sha: string;
  event: string;
  check_suite_id: number;
  path: string;
  head_branch: string;
  display_title: string;
  head_repository: { full_name: string };
  repository: { full_name: string };
  pull_requests: { number: number; base: { ref: string }; head: { sha: string } }[];
}

const repository = 'boardsesh/boardsesh';
const actionsApp = 15368;
export type GithubRead = <T>(path: string) => T;
export const githubRead: GithubRead = (path) =>
  JSON.parse(
    execFileSync('gh', ['api', `repos/${repository}/${path}`], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }),
  );

/** The same ruleset ID implies the same exceptions, including those hidden from read-only tokens. */
export function requireProtection(branch: string, read: GithubRead = githubRead) {
  parseReleaseBranch(branch);
  const rules = (ref: string) =>
    read<BranchRule[]>(`rules/branches/${encodeURIComponent(ref)}?per_page=100`).sort(
      (left, right) => left.ruleset_id - right.ruleset_id || left.type.localeCompare(right.type),
    );
  const main = rules('main');
  if (
    main.length >= 100 ||
    !['pull_request', 'update', 'deletion', 'non_fast_forward'].every((type) =>
      main.some((rule) => rule.type === type),
    ) ||
    !main.some(
      (rule) =>
        rule.type === 'required_status_checks' &&
        rule.parameters?.required_status_checks?.some(
          (check) => check.context === 'ci-status' && check.integration_id === actionsApp,
        ),
    ) ||
    !isDeepStrictEqual(main, rules(branch))
  ) {
    throw new Error(`${branch} must be covered by the same active rulesets as main, including ci-status.`);
  }
  const tags = read<{
    target: string;
    enforcement: string;
    conditions: { ref_name: { include: string[]; exclude: string[] } };
    rules: { type: string }[];
  }>('rulesets/21751146');
  const refs = tags.conditions.ref_name;
  if (
    tags.target !== 'tag' ||
    tags.enforcement !== 'active' ||
    refs.exclude.length ||
    !['refs/tags/release/*', 'refs/tags/build-*', 'refs/tags/fingerprint-*'].every((pattern) =>
      refs.include.includes(pattern),
    ) ||
    !['creation', 'update', 'deletion'].every((type) => tags.rules.some((rule) => rule.type === type))
  ) {
    throw new Error('The native release tags and OTA receipts must be protected.');
  }
}

export function requireCheckedMerge(branch: string, pr: number, mergeSha: string, read: GithubRead = githubRead) {
  parseReleaseBranch(branch);
  commitSha(mergeSha, 'merge SHA');
  if (!Number.isSafeInteger(pr) || pr < 1) {
    throw new Error('Invalid PR number.');
  }
  const pull = read<Pull>(`pulls/${pr}`);
  if (
    pull.number !== pr ||
    pull.merged !== true ||
    pull.state !== 'closed' ||
    pull.merge_commit_sha !== mergeSha ||
    pull.base.ref !== branch ||
    pull.base.repo.full_name !== repository ||
    pull.head.repo.full_name !== repository
  ) {
    throw new Error('The requested PR was not merged to this release branch at this SHA.');
  }
  const head = commitSha(pull.head.sha, 'reviewed PR head');
  const tree = (sha: string) => commitSha(read<{ tree: { sha: string } }>(`git/commits/${sha}`).tree.sha, 'tree');
  if (tree(head) !== tree(mergeSha)) {
    throw new Error('Merged tree changed after review. Revalidate the combined tree in a fresh PR.');
  }
  const checkRuns: CheckRun[] = [];
  for (let page = 1; ; page++) {
    const { check_runs: checks } = read<{ check_runs: CheckRun[] }>(
      `commits/${head}/check-runs?filter=latest&per_page=100&page=${page}`,
    );
    checkRuns.push(...checks);
    if (checks.length < 100) {
      break;
    }
    if (page === 10) {
      throw new Error('Too many checks to establish the release verdict.');
    }
  }
  for (const [name, workflow] of [
    ['ci-status', 'ci.yml'],
    ['release-ota-check', 'mobile-release-pr.yml'],
  ]) {
    const { workflow_runs: runs } = read<{ workflow_runs: ActionsRun[] }>(
      `actions/workflows/${workflow}/runs?event=pull_request&head_sha=${head}&per_page=100`,
    );
    // filter=latest returns one result per suite. Reopening a PR can leave
    // multiple suites. Only the current run for this PR can authorize release.
    const latest = runs
      .filter(
        (run) =>
          run.head_sha === head &&
          run.event === 'pull_request' &&
          run.repository.full_name === repository &&
          run.path === `.github/workflows/${workflow}` &&
          run.head_repository.full_name === repository &&
          run.head_branch === pull.head.ref &&
          (name !== 'release-ota-check' || run.display_title === `OTA #${pr} on ${branch} at ${head}`) &&
          // After GitHub deletes the merged topic branch the run's PR list can be empty.
          (!run.pull_requests.length ||
            run.pull_requests.some(
              (entry) => entry.number === pr && entry.base.ref === branch && entry.head.sha === head,
            )),
      )
      .sort((left, right) => right.id - left.id)[0];
    const matches = checkRuns.filter(
      (check) =>
        check.check_suite.id === latest?.check_suite_id &&
        check.head_sha === head &&
        check.name === name &&
        check.app.id === actionsApp,
    );
    // Optional preview jobs can still be running when the checked PR merges.
    if (!latest || matches.length !== 1 || matches[0].conclusion !== 'success' || matches[0].status !== 'completed') {
      throw new Error(`Missing, ambiguous or failed ${name} on ${head} for this release PR.`);
    }
  }
  return head;
}

export function requireLiveTip(branch: string, expected: string, read: GithubRead = githubRead) {
  if (branch !== 'main') {
    parseReleaseBranch(branch);
  }
  const tip = read<{ object: { sha: string } }>(`git/ref/heads/${branch}`);
  if (tip.object.sha !== commitSha(expected, 'expected branch tip')) {
    throw new Error(`${branch} moved. Recheck the latest merge in a fresh main dispatch.`);
  }
}

export function checkAppChanges(paths: string[]) {
  let appChange = false;
  for (const path of paths) {
    if (/^docs\/.+\.md$/.test(path)) {
      continue;
    }
    if (
      !/^packages\/(?:mobile\/(?:src|app|assets|locales)|shared\/[^/]+\/(?:src|locales)|board-constants\/src|shared-schema\/src)\/.+\.(?:[cm]?[jt]sx?|json|png|webp|jpeg|jpg|svg|gif|ttf|otf)$/.test(
        path,
      ) ||
      /(?:^|\/)(?:package\.json|app\.config\.[^/]+|react-native\.config\.[^/]+|expo-module\.config\.json)$/.test(
        path,
      ) ||
      path.startsWith('packages/shared-schema/src/schema')
    ) {
      throw new Error(
        `Outside an OTA app change: ${JSON.stringify(path)}. Use main for native, tooling or backend changes.`,
      );
    }
    appChange = true;
  }
  if (!appChange) {
    throw new Error('No app changes to release.');
  }
}

// The bootstrap overlay belongs to the target branch, even if a sibling
// version was created with newer CI files. Never take those files from a PR.
export const controlPaths = [
  '.github/workflows/mobile-release-pr.yml',
  '.github/workflows/mobile-ota-preview.yml',
  'AGENTS.md',
  'CLAUDE.md',
];

export function checkReleaseDiff(
  seed: string,
  base: string,
  candidate: string,
  checkedHead = candidate,
  read: GithubRead = githubRead,
) {
  commitSha(seed, 'branch seed');
  commitSha(base, 'release base');
  commitSha(candidate, 'release candidate');
  git('merge-base', '--is-ancestor', seed, candidate);
  git('diff', '--quiet', seed, candidate, '--', ...controlPaths);
  if (git('merge-base', base, candidate) !== base) {
    // A squash merge can drop a sibling's second parent. requireCheckedMerge
    // already proved tree equality. Verify ancestry on the actual PR head.
    if (
      candidate === checkedHead ||
      read<{ merge_base_commit: { sha: string } }>(`compare/${base}...${commitSha(checkedHead, 'PR head')}?per_page=1`)
        .merge_base_commit.sha !== base
    ) {
      throw new Error('Incorporate the latest live release commit into this PR first.');
    }
  }
  const changed = git('diff', '--no-renames', '--name-only', '-z', base, candidate, '--').split('\0').filter(Boolean);
  checkAppChanges(changed.filter((path) => !controlPaths.includes(path)));
  const modes = git('diff', '--raw', '--no-renames', '-z', base, candidate, '--').split('\0');
  for (let index = 0; index < modes.length - 1; index += 2) {
    if (!/^:(?:100644|000000) (?:100644|000000) /.test(modes[index])) {
      throw new Error('An OTA cannot change executable files, links or submodules.');
    }
  }
}
