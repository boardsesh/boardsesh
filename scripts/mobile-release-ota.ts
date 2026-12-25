/// <reference types="node" />

/** Trusted main control plane. Only the App can create the protected release/* tags. */
import { execFileSync } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  checkReleaseDiff,
  controlPaths,
  requireCheckedMerge,
  requireProtection,
  requireLiveTip,
} from './lib/release-ota-guard.ts';
import {
  baseTag,
  commitSha,
  createAnnotation,
  createReceipt,
  git,
  readBase,
  readReleaseRecord,
  sameIdentity,
  type LiveIdentity,
  type ReleaseBase,
  type ReleaseRecord,
} from './lib/release-ota-record.ts';
import { parseReleaseBranch, readReleaseHead } from './lib/release-ota-source.ts';

// Keep the historical repo instructions and PR cleanup compatible with that
// checkout. Replacing them wholesale can introduce references to missing files.
const maintenanceGuidance = [
  '# OTA maintenance takes precedence over the main-only instructions below',
  '',
  'Target the requested release/ios/X.Y.Z or release/android/X.Y.Z branch. Rebase the topic only on that base.',
  'Release-only JS fixes may start here. Backport shared fixes from main on request.',
  'A merge publishes the OTA. Leave backports open. Merge only on explicit ship authorization after review,',
  'green ci-status and release-ota-check on the latest head. Verify live publication and shared coverage.',
  'Follow the [maintenance runbook](https://github.com/boardsesh/boardsesh/blob/main/docs/operations/mobile-ota-maintenance.md).',
  '',
  '',
].join('\n');

function seedBlob(path: string, source: string, main: string) {
  if (path === '.github/workflows/mobile-release-pr.yml') {
    return git('rev-parse', `${commitSha(main, 'main')}:${path}`);
  }
  const previous = execFileSync('git', ['cat-file', 'blob', `${source}:${path}`], { encoding: 'utf8' });
  let next = previous;
  if (path === '.github/workflows/mobile-ota-preview.yml') {
    // Only close events should reach the old preview. Other PR events are
    // handled by the platform workflow. Never silently enable both publishers.
    const cleanup = '  pull_request:\n    types: [closed]';
    next = previous.replace('  pull_request:\n    types: [opened, synchronize, reopened, closed]', cleanup);
    if (!next.includes(cleanup)) {
      throw new Error('Unknown preview trigger. Review historical preview routing.');
    }
  } else if (!previous.startsWith(maintenanceGuidance)) {
    next = maintenanceGuidance + previous;
  }
  return execFileSync('git', ['hash-object', '-w', '--stdin'], { encoding: 'utf8', input: next }).trim();
}

/** Seed the CI entry points and agent instructions without installing or running the old app. */
export function seedCommit(source: string, main: string, branch: string): string {
  parseReleaseBranch(branch);
  const directory = mkdtempSync(join(tmpdir(), 'ota-release-index-'));
  try {
    const environment = {
      ...process.env,
      GIT_INDEX_FILE: join(directory, 'index'),
      GIT_AUTHOR_NAME: 'boardsesh-repo-bot[bot]',
      GIT_COMMITTER_NAME: 'boardsesh-repo-bot[bot]',
      GIT_AUTHOR_EMAIL: 'boardsesh-repo-bot[bot]@users.noreply.github.com',
      GIT_COMMITTER_EMAIL: 'boardsesh-repo-bot[bot]@users.noreply.github.com',
    };
    const index = (...args: string[]) => execFileSync('git', args, { env: environment, encoding: 'utf8' }).trim();
    index('read-tree', commitSha(source, 'branch source'));
    for (const path of controlPaths) {
      const blob = seedBlob(path, source, main);
      index('update-index', '--add', '--cacheinfo', `100644,${blob},${path}`);
    }
    return index('commit-tree', index('write-tree'), '-p', source, '-m', `ci(mobile): prepare ${branch} for OTA fixes`);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function output(key: string, content: string) {
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${content}\n`);
  }
}

function summary(message: string) {
  console.log(message);
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${message}\n\n`);
  }
}

export function determinePublication(options: {
  current: LiveIdentity | null;
  record: ReleaseRecord | null;
  candidateHash?: string;
  mergeSha: string;
}): 'publish' | 'reconcile' | 'complete' {
  const { current, record, candidateHash, mergeSha } = options;
  if (record?.mergeSha === mergeSha) {
    if (!sameIdentity(current, record)) {
      throw new Error('This release was superseded. Refusing to restore it.');
    }
    return 'complete';
  }
  if (current && candidateHash && current.bundleHash === candidateHash) {
    return 'reconcile';
  }
  if (!sameIdentity(current, record)) {
    throw new Error('Production changed outside this release. Reconcile its verified source before continuing.');
  }
  return 'publish';
}

function assertSameBase(base: ReleaseBase, runtime: string, anchorSha: string, buildNumber: number) {
  if (base.runtime !== runtime || base.anchorSha !== anchorSha || base.buildNumber !== buildNumber) {
    throw new Error('Approved build differs from the protected release branch.');
  }
}

function requireMain() {
  if (
    process.env.GITHUB_REF !== 'refs/heads/main' ||
    process.env.GITHUB_EVENT_NAME !== 'workflow_dispatch' ||
    process.env.GITHUB_WORKFLOW_REF !==
      'boardsesh/boardsesh/.github/workflows/mobile-release-ota.yml@refs/heads/main' ||
    git('rev-parse', 'HEAD') !== process.env.MAIN_SHA
  ) {
    throw new Error('Release writes require the trusted main workflow.');
  }
}

function push(...refs: string[]) {
  const token = process.env.PUSH_TOKEN;
  if (!token) {
    throw new Error('Missing repository App token.');
  }
  execFileSync(
    'git',
    [
      '-c',
      'credential.helper=',
      '-c',
      'credential.helper=!gh auth git-credential',
      'push',
      '--atomic',
      'origin',
      ...refs,
    ],
    { env: { ...process.env, GH_TOKEN: token }, stdio: 'inherit' },
  );
}

function registration(options: {
  branch: string;
  base: ReleaseBase | null;
  record: ReleaseRecord | null;
  anchorSha: string;
  buildNumber: number;
  runtime: string;
  current: LiveIdentity | null;
  sourceSha: string;
  create: boolean;
}) {
  const { branch, base, record, anchorSha, buildNumber, runtime, current, sourceSha, create } = options;
  const { platform, version } = parseReleaseBranch(branch);
  const branchTip = git('for-each-ref', '--format=%(objectname)', `refs/remotes/origin/${branch}`);
  if (Boolean(branchTip) !== Boolean(base)) {
    throw new Error('Branch and protected base must exist together.');
  }
  if (base) {
    assertSameBase(base, runtime, anchorSha, buildNumber);
    git('merge-base', '--is-ancestor', base.branchSha, branchTip);
    if (!sameIdentity(current, record)) {
      throw new Error('The existing branch needs reconciliation with production.');
    }
    if (git('merge-base', sourceSha, branchTip) !== sourceSha) {
      summary(
        `Merge the latest live commit ${sourceSha} into your topic from ${branch}. Keep the target branch's agent and workflow files.`,
      );
      return;
    }
    summary(`Verified existing ${branch} at ${branchTip}. Branch history was left intact.`);
    return;
  }
  if (!create) {
    summary(`Would create ${branch} from ${sourceSha} for build ${buildNumber}.`);
    return;
  }
  requireLiveTip('main', process.env.MAIN_SHA!);
  const branchSha = seedCommit(sourceSha, process.env.MAIN_SHA!, branch);
  const refs = [
    `${branchSha}:refs/heads/${branch}`,
    createAnnotation(baseTag(platform, version), branchSha, {
      platform,
      version,
      runtime,
      anchorSha,
      sourceSha,
      branchSha,
      buildNumber,
    }),
  ];
  if (current && !sameIdentity(current, record)) {
    refs.push(
      createReceipt({
        platform,
        runtime,
        updateId: current.updateId,
        bundleHash: current.bundleHash,
        mergeSha: sourceSha,
        sequence: (record?.sequence ?? 0) + 1,
        sourceSha,
        pr: null,
        fixes: [],
      }),
    );
  }
  push(...refs);
  summary(`Created ${branch} at ${branchSha} from verified source ${sourceSha}. No update was published.`);
}

export async function run(command: string) {
  const env = process.env;
  const branch = env.RELEASE_BRANCH ?? '';
  const { platform, version } = parseReleaseBranch(branch);
  if (command !== 'review') {
    requireMain();
  }
  requireProtection(branch);
  const base = readBase(platform, version);
  const runtime = commitSha(env.RUNTIME_VERSION, 'target fingerprint');
  const anchorSha = commitSha(env.ANCHOR_SHA, 'anchor');
  const buildNumber = Number(env.BUILD_NUMBER);
  if (!Number.isSafeInteger(buildNumber) || buildNumber < 1) {
    throw new Error('Invalid store build number.');
  }
  const record = readReleaseRecord(platform, runtime);
  const current = await readReleaseHead(platform, runtime, env.EXPO_UPDATES_URL ?? '');
  if (command === 'plan' || command === 'create') {
    if (!sameIdentity(current, env.UPDATE_ID ? { updateId: env.UPDATE_ID, bundleHash: env.BUNDLE_HASH ?? '' } : null)) {
      throw new Error('The device manifest moved while resolving the branch source.');
    }
    registration({
      branch,
      base,
      record,
      runtime,
      current,
      anchorSha,
      buildNumber,
      create: command === 'create',
      sourceSha: commitSha(env.SOURCE_SHA, 'source'),
    });
    return;
  }
  if (!base) {
    throw new Error('No trusted release base. Prepare this branch on main first.');
  }
  assertSameBase(base, runtime, anchorSha, buildNumber);
  const pr = Number(env.PR_NUMBER);
  const candidate = commitSha(env.SOURCE_SHA, 'candidate');
  const tip = git('rev-parse', `refs/remotes/origin/${branch}`);
  let checkedHead = candidate;
  if (command === 'review') {
    git('merge-base', '--is-ancestor', tip, candidate);
    if (tip !== env.BASE_SHA) {
      throw new Error('The base moved. Update the PR against its release branch.');
    }
  } else if (command !== 'record') {
    // A missing receipt can be repaired after the next merge, but only the
    // live branch tip will ever be allowed to upload.
    git('merge-base', '--is-ancestor', candidate, tip);
    checkedHead = requireCheckedMerge(branch, pr, candidate);
  }
  const previous = record?.mergeSha ?? base.sourceSha;
  if (command === 'record') {
    const receipt = JSON.parse(readFileSync(join(env.BUNDLE_DIR!, 'publication.json'), 'utf8'));
    if (
      !current ||
      receipt.platform !== platform ||
      receipt.commitHash !== candidate ||
      receipt.runtimeVersion !== runtime ||
      receipt.branch !== 'production' ||
      receipt.mapsAccepted !== true ||
      receipt.receiptSha256 !== env.RECEIPT_SHA256 ||
      receipt.updateId !== current.updateId ||
      current.bundleHash !== env.CANDIDATE_HASH ||
      Buffer.from(receipt.bundleSha256, 'hex').toString('base64url') !== current.bundleHash
    ) {
      throw new Error('Production did not confirm the reviewed export and source maps.');
    }
    const fresh = createReceipt({
      platform,
      runtime,
      updateId: current.updateId,
      bundleHash: current.bundleHash,
      mergeSha: candidate,
      pr,
      sequence: (record?.sequence ?? 0) + 1,
      sourceSha: record?.sourceSha ?? base.sourceSha,
      fixes: [...(record?.fixes ?? []), candidate],
    });
    push(fresh);
    summary(
      `Verified ${branch} PR #${pr} at ${candidate}. Production serves ${current.updateId} (${current.bundleHash}).`,
    );
    return;
  }
  if (!['review', 'prepare', 'gate'].includes(command)) {
    throw new Error('Unknown release step.');
  }
  if (command !== 'review' && record?.mergeSha === candidate) {
    determinePublication({ record, current, mergeSha: candidate });
    summary(`Already live as ${record.updateId}. Skipping duplicate merge delivery.`);
    output('action', 'complete');
    return;
  }
  // Check both histories for sibling versions sharing this runtime. Compare the
  // app against the last deployed commit and exclude the initial CI overlay.
  const baseline = previous === base.sourceSha ? base.branchSha : previous;
  checkReleaseDiff(base.branchSha, baseline, candidate, checkedHead);
  if (command === 'review') {
    if (!sameIdentity(current, record)) {
      throw new Error('Live OTA changed. Reconcile the release branch first.');
    }
    summary(`PR #${pr} updates ${branch} from ${previous} on runtime ${runtime}.`);
  } else if (command === 'prepare') {
    // A retry after a successful upload and interrupted tag push must first
    // regenerate the exact export. The locked gate below compares all bytes.
    output('commit', candidate);
    output('action', 'build');
  } else {
    requireLiveTip('main', env.MAIN_SHA!);
    const action = determinePublication({ record, current, mergeSha: candidate, candidateHash: env.CANDIDATE_HASH });
    if (action === 'publish') {
      requireLiveTip(branch, candidate);
    }
    output('action', action);
    summary(`${branch} at ${candidate} passed the production gate (${action}).`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  run(process.argv[2] ?? '').catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
