import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { S3Client } from '@aws-sdk/client-s3';
import { checkedSha, readProjects } from './lib/marketing-video/inputs';
import {
  assertCurrent,
  assertPreviewStatus,
  captionBlock,
  comment,
  folders,
  getPr,
  inspectRun,
  isCurrent,
  openVideoPrs,
  status,
  type PullRequest,
} from './lib/marketing-video/github';
import { publishReel, refreshInstagramToken } from './lib/marketing-video/instagram';
import {
  archivedVideo,
  identify,
  needsRenewal,
  planReview,
  preview,
  promote,
  readReview,
  readVideo,
  reviewKey,
  reviewedPost,
  reviewStatus,
  saveReview,
  verifyReview,
  type Cut,
  type Review,
} from './lib/marketing-video/publication';
import { buckets, createVideoClient, hasStatus, previewOrigin } from './lib/marketing-video/storage';
import { renderOffline } from './lib/marketing-video/sandbox';
import type { Project } from './lib/marketing-video/project';

const root = mkdtempSync(join(tmpdir(), 'video-review-'));
const store = (client: S3Client) => ({ client, bucket: buckets.state });
const runId = Number(process.env.CAPTURE_RUN);
const prNumber = Number(process.env.PR_NUMBER);
const head = process.env.APPROVED_HEAD;

function fetchData(sha: string) {
  // Public repository. Fetch Git objects without checking out or executing
  // anything supplied by a PR. The only programs on this host come from main.
  execFileSync('git', ['config', 'remote.origin.promisor', 'true']);
  execFileSync('git', ['config', 'remote.origin.partialclonefilter', 'blob:none']);
  execFileSync(
    'git',
    ['fetch', '--no-tags', '--no-recurse-submodules', '--depth=1', '--filter=blob:none', 'origin', checkedSha(sha)],
    { stdio: 'inherit' },
  );
}

function describe(project: Project, cut: Cut) {
  const lines = [
    `### ${project.id} · [Watch preview](${previewOrigin}/${cut.key})`,
    'Available until ' + new Date(cut.created + 30 * 86400_000).toISOString().slice(0, 10) + ' UTC.',
  ];
  const config = project.instagram;
  if (!config) {
    lines.push('Archive only.');
  } else {
    const post = cut.instagram;
    if (post?.action === 'already-published') {
      lines.push(
        'Already published. This edit updates the archive only.' +
          (post.permalink ? ` [Open Reel](${post.permalink})` : ''),
      );
    } else if (post?.action === 'publish') {
      lines.push(
        '**Publishes to Instagram on merge** · ' +
          config.postId +
          (config.shareToFeed ? ' · Also share to feed' : ' · Reels only'),
      );
    } else {
      throw new Error('Missing reviewed Instagram decision');
    }
    lines.push(captionBlock(config.caption));
  }
  return lines.join('\n\n');
}

async function renderCut(client: S3Client, project: Project, pr: PullRequest, last: Review | undefined) {
  const identity = await planReview(client, project, pr.head.sha);
  const cached = last?.cuts.find((entry) => entry.id === identity.id && entry.inputs === identity.inputs);
  if (cached) {
    try {
      const bytes = await readVideo(client, cached);
      return await preview(client, pr.number, identity, bytes);
    } catch (error) {
      if (!hasStatus(error, 404)) {
        throw error;
      }
    }
  }
  const bytes = (await archivedVideo(client, identity)) ?? (await renderOffline(client, project, root));
  return preview(client, pr.number, identity, bytes);
}

function inspect() {
  const run = inspectRun(runId);
  if (!run) {
    return;
  }
  const permitted =
    run.success && (!run.fork || (process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && head === run.pr.head.sha));
  appendFileSync(process.env.GITHUB_OUTPUT!, 'pr=' + run.pr.number + '\nbuild=' + permitted + '\n');
}

async function build() {
  const run = inspectRun(runId);
  if (!run) {
    return;
  }
  const { pr } = run;
  const rev = pr.head.sha;
  let failure = 'Video preview failed. Check the build details.';
  try {
    if (!run.success) {
      failure = 'Capture failed. Fix the project or rerun Marketing Video Capture.';
      throw new Error(failure);
    }
    if (run.fork && (process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || head !== rev)) {
      failure = `A maintainer must review this revision and dispatch Marketing Video Preview with capture run ${runId} and approved head ${rev}.`;
      throw new Error(failure);
    }
    if (process.argv[2] === 'setup-failed') {
      throw new Error('Preview infrastructure failed');
    }
    status(pr, 'pending', 'Rendering previews');
    comment(pr, ['Preparing previews for this revision.']);
    const ids = folders(pr);
    fetchData(rev);
    const projects = readProjects(rev, ids, join(root, 'projects'));
    const client = createVideoClient();
    const last = await readReview(client, reviewKey(pr.number, 'latest'));
    const cuts: Cut[] = [];
    const sections: string[] = [];
    for (const project of projects) {
      const cut = await renderCut(client, project, pr, last);
      cuts.push(cut);
      sections.push(describe(project, cut));
    }
    assertCurrent(pr);
    const receipt = { pr: pr.number, head: rev, cuts };
    await saveReview(client, receipt);
    assertCurrent(pr);
    comment(pr, sections.length ? sections : ['No remaining video projects to promote.']);
    status(pr, 'success', reviewStatus(receipt));
  } catch (error) {
    assertCurrent(pr);
    status(pr, 'failure', 'Video preview failed. See the PR comment.');
    comment(pr, [failure]);
    throw error;
  }
}

async function release() {
  const pr = getPr(prNumber);
  if (!pr.merged || !pr.merge_commit_sha) {
    throw new Error('Only a merged PR can be published');
  }
  const sections: string[] = [];
  try {
    const client = createVideoClient();
    const receipt = await readReview(client, reviewKey(pr.number, pr.head.sha));
    if (!receipt) {
      throw new Error('No verified preview exists for the merged revision');
    }
    assertPreviewStatus(pr, reviewStatus(receipt));
    fetchData(pr.merge_commit_sha);
    fetchData(pr.head.sha);
    const projects = readProjects(pr.merge_commit_sha, folders(pr), join(root, 'approved'));
    // Recordings belong to the reviewed source commit even when GitHub
    // rebases/squashes or another unrelated change reached main in between.
    verifyReview(
      receipt,
      pr.number,
      pr.head.sha,
      projects.map((project) => identify(project, pr.head.sha)),
    );
    const urls: string[] = [];
    for (const [index, entry] of receipt.cuts.entries()) {
      const url = await promote(client, receipt, index);
      urls.push(url);
      sections.push(`[Watch ${entry.id}](${url}) · Permanent copy`);
    }
    for (const [index, project] of projects.entries()) {
      const cut = receipt.cuts[index];
      const instagram = reviewedPost(project, cut);
      if (!instagram) {
        if (cut.instagram?.action === 'already-published') {
          const link = cut.instagram.permalink;
          sections[index] += link ? ` · [Already posted on Instagram](${link})` : ' · Already posted on Instagram';
        }
        continue;
      }
      const result = await publishReel({
        ...store(client),
        ...instagram,
        videoUrl: urls[index],
        sha256: receipt.cuts[index].sha256,
      });
      const label = result.alreadyPublished ? 'Already posted' : 'Published';
      sections[index] += result.permalink
        ? ` · [${label} on Instagram](${result.permalink})`
        : ' · ' + label + ' on Instagram';
      if (result.captionMissing) {
        sections[index] += ' · **Check the live caption. Instagram omitted it.**';
      }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    let next = 'Check the build before retrying.';
    if (message.includes('Instagram publication uncertain')) {
      next = 'Instagram may have posted this Reel. Check the account before retrying with the same post ID.';
    } else if (message.includes('INSTAGRAM_ACCESS_TOKEN')) {
      next = 'Instagram access is missing, expired or revoked. Replace the access token and resume this release.';
    } else if (message.startsWith('Instagram')) {
      next = 'Instagram publishing failed. Check the error and resume this release with the same post ID.';
    }
    comment(pr, [...sections, '**Publication incomplete.** ' + next]);
    throw error;
  }
  comment(pr, sections.length ? sections : ['No video to promote.']);
}

// Reissue open previews ahead of their 30-day expiry. Use the exact verified
// MP4 and preserve the original posting instructions. Never rebuild on a timer.
async function renew() {
  const client = createVideoClient();
  const failures: number[] = [];
  for (const summary of openVideoPrs()) {
    const {
      number,
      head: { sha },
    } = summary;
    const receipt = await readReview(client, reviewKey(number, sha));
    if (!receipt || !needsRenewal(receipt)) {
      continue;
    }
    const pr = getPr(number);
    if (!isCurrent(pr, sha)) {
      continue;
    }
    try {
      assertPreviewStatus(pr, reviewStatus(receipt));
      fetchData(sha);
      const projects = readProjects(sha, folders(pr), join(root, String(number)));
      verifyReview(
        receipt,
        number,
        sha,
        projects.map((project) => identify(project, sha)),
      );
      const cuts: Cut[] = [];
      const sections: string[] = [];
      for (const [index, entry] of receipt.cuts.entries()) {
        const refreshed = await preview(client, number, entry, await readVideo(client, entry));
        cuts.push(refreshed);
        sections.push(describe(projects[index], refreshed));
      }
      assertCurrent(pr);
      const renewed = { ...receipt, cuts };
      assertPreviewStatus(pr, reviewStatus(renewed));
      // Leave the old receipt due for retry if updating the public link fails.
      assertCurrent(pr);
      comment(pr, sections);
      await saveReview(client, renewed);
    } catch {
      if (!isCurrent(getPr(number), sha)) {
        continue;
      }
      failures.push(number);
      // The next daily attempt may be too late. Block the merge before the
      // public URL disappears, even when the original CI job already passed.
      if (receipt.cuts.some((entry) => Date.now() - entry.created >= 29 * 86400_000)) {
        status(pr, 'failure', 'Preview renewal failed. Refresh the preview before merging.');
      }
    }
  }
  if (failures.length) {
    throw new Error('Could not renew previews for ' + failures.join(', '));
  }
}

async function main() {
  switch (process.argv[2]) {
    case 'inspect':
      return inspect();
    case 'setup-failed':
    case 'preview':
      return build();
    case 'release':
      return release();
    case 'renew':
      return renew();
    case 'refresh':
      return refreshInstagramToken(store(createVideoClient()));
    default:
      throw new Error('Expected preview, release, renew or refresh');
  }
}

main().catch((error: unknown) => {
  // Custom scene errors and child process output must not turn into workflow commands.
  const message = error instanceof Error && !('stderr' in error) ? error.message : 'External command failed';
  console.error('Marketing video workflow failed. ' + JSON.stringify(message));
  process.exitCode = 1;
});
