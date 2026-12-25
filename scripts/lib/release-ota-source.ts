/// <reference types="node" />

/** Store identities and live OTA evidence are resolved on trusted main, never on a maintenance branch. */
import { readProductionManifest } from '../mobile-ota-promote.ts';
import { requireFullSha } from './native-release.ts';
import { DEFAULT_BASE_URL, OTA_APP_ID } from './ota-branch-probe.ts';
import { readServedHead } from './ota-boot-check.ts';
import { DEFAULT_BRANCH, UPDATE_ID } from './ota-publish-protocol.ts';
import { parseBuildTag, parseReleaseTag, pickExactBuildTag, type Platform } from './release-tags.ts';

// At 97bfd80290 mobile-cut-release-tags.ts still chose the latest Android
// upload after Apple approval. Remove an entry only after independently
// verifying its exact versionCode against Google Play production approvals.
const UNVERIFIED_ANDROID_ANCHORS = new Set([
  'release/android-v2.2.0-dcfaf40631db',
  'release/android-v2.2.1-3cb54065c4b7',
  'release/android-v2.2.2-9c009489dfeb',
  'release/android-v2.2.2-9ebca93545e8',
  'release/android-v2.2.2-5721fdd105bc',
  'release/android-v2.3.0-125ee4957b7a',
  'release/android-v2.3.1-70c78454348f',
]);

export interface ReleaseTarget {
  platform: Platform;
  version: string;
}

export function parseReleaseBranch(branch: string): ReleaseTarget {
  const match = /^release\/(ios|android)\/(\d+\.\d+\.\d+)$/.exec(branch);
  if (
    !match ||
    match[2].split('.').some((part) => !Number.isSafeInteger(Number(part)) || String(Number(part)) !== part)
  ) {
    throw new Error('Expected release/ios/X.Y.Z or release/android/X.Y.Z.');
  }
  return { platform: match[1] as Platform, version: match[2] };
}

export interface ReleaseAnchor extends ReleaseTarget {
  anchorTag: string;
  anchorSha: string;
  buildTag: string;
  buildNumber: number;
  runtime: string;
  affectedBuilds: string[];
}

function resolveFullRuntime(tags: readonly string[], platform: Platform, prefix: string, message: string): string {
  // A fingerprint tag belongs to the first upload. Later builds can reuse it on another commit.
  const tagPrefix = `fingerprint-${platform}-`;
  const matches = tags.filter((tag) => tag.startsWith(tagPrefix + prefix));
  const key = `Native-${platform === 'ios' ? 'iOS' : 'Android'}-Fingerprint:`;
  const lines = message.split('\n').filter((line) => line.startsWith(key));
  if (matches.length > 1 || lines.length > 1 || (matches.length === 0 && lines.length === 0)) {
    throw new Error('Missing or ambiguous full native fingerprint evidence.');
  }
  const fingerprint = requireFullSha(
    matches.length === 1 ? matches[0].slice(tagPrefix.length) : lines[0].slice(key.length).trim(),
    'Release fingerprint',
  );
  if (!fingerprint.startsWith(prefix) || (lines.length && lines[0] !== `${key} ${fingerprint}`)) {
    throw new Error('The release tag, fingerprint tag and native stamp disagree.');
  }
  return fingerprint;
}

export function resolveReleaseAnchor(options: {
  branch: string;
  tags: readonly string[];
  buildNumber?: number;
  tagCommit: (tag: string) => string;
  commitMessage: (sha: string) => string;
}): ReleaseAnchor {
  const { branch, tags, buildNumber, tagCommit, commitMessage } = options;
  const { platform, version } = parseReleaseBranch(branch);
  const selection = buildNumber === undefined ? null : pickExactBuildTag(tags, platform, buildNumber, version);
  if (buildNumber !== undefined && !selection) {
    throw new Error(`No unique ${platform} ${version} build tag for ${buildNumber}.`);
  }
  const anchors = tags.filter((tag) => {
    const release = parseReleaseTag(tag);
    return (
      release?.platform === platform &&
      release.version === version &&
      (!selection || release.shortFp === selection.shortFp)
    );
  });
  if (anchors.length && anchors.every((tag) => UNVERIFIED_ANDROID_ANCHORS.has(tag))) {
    throw new Error(
      `Independent Google Play production approval proof is required for the exact versionCode of ${anchors.join(', ')}.`,
    );
  }
  if (anchors.length !== 1) {
    throw new Error(
      `Expected one approved ${platform} ${version} release tag. Found ${anchors.length}. Disambiguate with BUILD_NUMBER.`,
    );
  }
  const anchorTag = anchors[0];
  const anchorSha = requireFullSha(tagCommit(anchorTag), 'Approved release commit');
  const prefix = parseReleaseTag(anchorTag)!.shortFp;
  const affectedBuilds = tags.filter((tag) => {
    const build = parseBuildTag(tag);
    return build?.platform === platform && build.shortFp === prefix;
  });
  const builds = affectedBuilds.filter((tag) => {
    const build = parseBuildTag(tag)!;
    return (
      build.version === version &&
      (buildNumber === undefined || build.buildNumber === buildNumber) &&
      tagCommit(tag) === anchorSha
    );
  });
  if (builds.length !== 1) {
    throw new Error('The release tag must identify exactly one matching store upload. Check BUILD_NUMBER.');
  }
  const buildTag = builds[0];
  const approved = parseBuildTag(buildTag)!;
  if (
    !Number.isSafeInteger(approved.buildNumber) ||
    approved.buildNumber < 1 ||
    !pickExactBuildTag(tags, platform, approved.buildNumber, version)
  ) {
    throw new Error('Ambiguous or invalid store build tag.');
  }
  return {
    platform,
    version,
    anchorTag,
    anchorSha,
    buildTag,
    buildNumber: approved.buildNumber,
    runtime: resolveFullRuntime(tags, platform, prefix, commitMessage(anchorSha)),
    affectedBuilds,
  };
}

export interface ReleaseHead {
  updateId: string;
  bundleHash: string;
  createdAt: string;
}

export async function readReleaseHead(
  platform: Platform,
  runtime: string,
  updatesUrl: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ReleaseHead | null> {
  if (updatesUrl !== `${DEFAULT_BASE_URL}/manifest`) {
    throw new Error('Expected the production OTA manifest URL.');
  }
  const manifest = await readProductionManifest(
    updatesUrl,
    platform,
    requireFullSha(runtime, 'Runtime'),
    OTA_APP_ID,
    fetchImpl,
    DEFAULT_BRANCH,
  );
  // Only an explicit noUpdateAvailable directive means empty. Rollbacks and malformed replies fail.
  if (manifest === null) {
    return null;
  }
  const { id, launchAssetHash, createdAt } = readServedHead(manifest);
  if (
    !UPDATE_ID.test(id) ||
    !Number.isFinite(Date.parse(createdAt)) ||
    !/^[A-Za-z0-9_-]{43}$/.test(launchAssetHash) ||
    Buffer.from(launchAssetHash, 'base64url').toString('base64url') !== launchAssetHash
  ) {
    throw new Error('Live production update identity is incomplete.');
  }
  return { updateId: id, bundleHash: launchAssetHash, createdAt };
}

/** The immutable release tag identifies the embedded JS only. A served update needs its own proof. */
export async function resolveDeployedSource(
  anchorSha: string,
  head: ReleaseHead | null,
  record: { updateId: string; bundleHash: string; mergeSha: string } | null,
  verifyMainSource: (live: ReleaseHead) => Promise<string>,
): Promise<string> {
  if (!head) {
    if (record) {
      throw new Error('A prior release record exists but production has no update. Reconcile the missing update.');
    }
    return requireFullSha(anchorSha, 'Embedded app source');
  }
  if (record?.updateId === head.updateId && record.bundleHash === head.bundleHash) {
    return requireFullSha(record.mergeSha, 'Previously published source');
  }
  // A rollback or normal main promotion can supersede the last recorded maintenance update.
  return requireFullSha(await verifyMainSource(head), 'Verified main source');
}
