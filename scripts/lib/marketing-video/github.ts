import { execFileSync } from 'node:child_process';
import { z } from 'zod';
import { changedIds, checkedSha } from './inputs';

const repository = process.env.GITHUB_REPOSITORY;
const repo = 'repos/' + repository;
export const actionsUrl = 'https://github.com/' + repository + '/actions/runs/' + process.env.GITHUB_RUN_ID;
const marker = '<!-- boardsesh-marketing-videos -->';

function api(path: string, body?: object, method = 'POST'): unknown {
  const args = ['api', repo + path];
  if (body) {
    args.push('-X', method, '--input', '-');
  }
  const json = execFileSync('gh', args, {
    input: body ? JSON.stringify(body) : undefined,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  return json ? JSON.parse(json) : null;
}

function list<T>(path: string, schema: z.ZodType<T>): T[] {
  const entries: T[] = [];
  for (let page = 1; page <= 30; page++) {
    const batch = z.array(schema).parse(api(path + `?per_page=100&page=${page}`));
    entries.push(...batch);
    if (batch.length < 100) {
      break;
    }
  }
  return entries;
}

const pullRequest = z.object({
  number: z.int().positive(),
  state: z.string(),
  merged: z.boolean(),
  merge_commit_sha: z.string().nullable(),
  base: z.object({ ref: z.string(), repo: z.object({ full_name: z.string() }) }),
  head: z.object({ sha: z.string(), ref: z.string(), repo: z.object({ full_name: z.string() }).nullable() }),
  changed_files: z.int(),
});
export type PullRequest = z.infer<typeof pullRequest>;

export function getPr(number: number) {
  const pr = pullRequest.parse(api('/pulls/' + z.int().positive().parse(number)));
  if (pr.base.ref !== 'main' || pr.base.repo.full_name !== repository) {
    throw new Error('Expected a PR targeting main');
  }
  checkedSha(pr.head.sha);
  return pr;
}

export function folders(pr: PullRequest) {
  const entries = list(
    '/pulls/' + pr.number + '/files',
    z.object({ filename: z.string(), previous_filename: z.string().optional() }),
  );
  if (entries.length !== pr.changed_files || entries.length >= 3000) {
    throw new Error('Incomplete PR file list');
  }
  return changedIds(
    entries.flatMap((entry) =>
      entry.previous_filename ? [entry.filename, entry.previous_filename] : [entry.filename],
    ),
  );
}

export function inspectRun(runId: number) {
  const run = z
    .object({
      path: z.literal('.github/workflows/marketing-video-capture.yml'),
      event: z.literal('pull_request'),
      status: z.literal('completed'),
      conclusion: z.string(),
      head_sha: z.string(),
      head_branch: z.string(),
      head_repository: z.object({ full_name: z.string() }),
      repository: z.object({ full_name: z.literal(repository!) }),
    })
    .parse(api('/actions/runs/' + z.int().positive().parse(runId)));
  const matches = list(
    '/commits/' + checkedSha(run.head_sha) + '/pulls',
    pullRequest.pick({ state: true, head: true, base: true, number: true }),
  ).filter(
    (pr) =>
      pr.state === 'open' &&
      pr.base.ref === 'main' &&
      pr.head.sha === run.head_sha &&
      pr.head.ref === run.head_branch &&
      pr.head.repo?.full_name === run.head_repository.full_name,
  );
  if (matches.length !== 1) {
    return;
  }
  const pr = getPr(matches[0].number);
  if (!isCurrent(pr, run.head_sha)) {
    return;
  }
  return { pr, success: run.conclusion === 'success', fork: run.head_repository.full_name !== repository };
}

export function isCurrent(pr: PullRequest, sha: string) {
  return pr.state === 'open' && pr.head.sha === sha;
}

export function assertCurrent(pr: PullRequest) {
  if (!isCurrent(getPr(pr.number), pr.head.sha)) {
    throw new Error('Preview superseded or PR closed');
  }
}

function reviewStatuses(pr: PullRequest) {
  const statuses = list(
    '/commits/' + pr.head.sha + '/statuses',
    z.object({
      context: z.string(),
      state: z.string(),
      description: z.string().nullable(),
      creator: z.object({ login: z.string() }).nullable(),
    }),
  ).filter((entry) => entry.creator?.login === 'github-actions[bot]');
  const context = 'marketing-video/' + pr.number;
  const marker = 'Video review #' + pr.number + ' ';
  const gate = statuses.find((entry) => entry.context === 'ci-status');
  return {
    context,
    marker,
    latest: statuses.find((entry) => entry.context === context),
    gate: gate?.description?.startsWith(marker) ? gate : undefined,
  };
}

// A required check run and a commit status of the same name must BOTH pass.
// After a passing preview the original CI job may already be complete, or
// older than GitHub's rerun window. Only invalidate a previous pass here.
// Never create a passing substitute for a missing CI workflow.
// https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks
export function status(pr: PullRequest, state: 'pending' | 'success' | 'failure', description: string) {
  const { context, marker, latest, gate } = reviewStatuses(pr);
  const write = (name: string, summary: string) =>
    api('/statuses/' + pr.head.sha, {
      state,
      context: name,
      description: summary,
      target_url: actionsUrl,
    });
  if (state !== 'success' && (latest?.state === 'success' || gate)) {
    write('ci-status', marker + description);
  }
  if (state === 'success' && gate) {
    const checks = z
      .object({
        check_runs: z.array(
          z.object({
            app: z.object({ id: z.number() }).nullable(),
            head_sha: z.string(),
            name: z.string(),
          }),
        ),
      })
      .parse(api('/commits/' + pr.head.sha + '/check-runs?check_name=ci-status&filter=latest'));
    if (
      !checks.check_runs.some(
        (check) => check.app?.id === 15368 && check.head_sha === pr.head.sha && check.name === 'ci-status',
      )
    ) {
      throw new Error('Wait for the ci-status job on this commit, then rerun Marketing Video Preview.');
    }
  }
  write(context, description);
  if (state === 'success' && gate) {
    write('ci-status', marker + 'verified');
  }
}

export function assertPreviewStatus(pr: PullRequest, description: string) {
  const { latest, gate } = reviewStatuses(pr);
  if (latest?.state !== 'success' || latest.description !== description || (gate && gate.state !== 'success')) {
    throw new Error('No passing status for this exact video review');
  }
}

export function comment(pr: PullRequest, sections: string[]) {
  const path = '/issues/' + pr.number + '/comments';
  const previous = list(
    path,
    z.object({ id: z.number(), body: z.string(), user: z.object({ login: z.string() }).nullable() }),
  ).find((entry) => entry.user?.login === 'github-actions[bot]' && entry.body.startsWith(marker));
  const body = [
    marker,
    '## Marketing videos',
    `[Build details](${actionsUrl}) · \`${pr.head.sha.slice(0, 10)}\``,
    ...sections,
  ].join('\n\n');
  if (body.length > 65000) {
    throw new Error('Split the videos across PRs to fit the review comment');
  }
  if (previous) {
    api('/issues/comments/' + previous.id, { body }, 'PATCH');
  } else {
    api(path, { body });
  }
}

export function captionBlock(caption: string) {
  // A code block prevents caption links, mentions or Markdown from acting as bot content.
  return '<pre>' + caption.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;') + '</pre>';
}

export function openVideoPrs() {
  const numbers = list(
    '/pulls',
    z.object({ number: z.int(), base: z.object({ ref: z.string() }), head: z.object({ sha: z.string() }) }),
  );
  return numbers.filter((pr) => pr.base.ref === 'main');
}
