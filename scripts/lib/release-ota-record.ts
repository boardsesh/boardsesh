/// <reference types="node" />

/**
 * The release/* tag ruleset allows only the repository App to create these.
 * Each annotated tag is an immutable receipt, including its exact source commit.
 * A sequence is allocated under the same lock as production writes. Concurrent
 * attempts to allocate the same slot cannot replace one another.
 */
import { execFileSync } from 'node:child_process';
import { UPDATE_ID, type OtaPlatform } from './ota-publish-protocol.ts';

export type LiveIdentity = { updateId: string; bundleHash: string };
export type ReleaseRecord = LiveIdentity & {
  platform: OtaPlatform;
  runtime: string;
  mergeSha: string;
  sequence: number;
  pr: number | null;
  sourceSha: string;
  fixes: string[];
};

export type ReleaseBase = {
  platform: OtaPlatform;
  version: string;
  runtime: string;
  buildNumber: number;
  anchorSha: string;
  sourceSha: string;
  branchSha: string;
};

const HASH = /^[\da-f]{40}$/;
export function commitSha(input: string | undefined, field: string): string {
  if (!input || !HASH.test(input)) {
    throw new Error(`Invalid ${field}.`);
  }
  return input;
}

export function git(...args: string[]): string {
  return execFileSync('git', args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim();
}

export function sameIdentity(left: LiveIdentity | null, right: LiveIdentity | null): boolean {
  return left?.updateId === right?.updateId && left?.bundleHash === right?.bundleHash;
}

function series(platform: OtaPlatform, runtime: string) {
  return `release/ota-${platform}-${commitSha(runtime, 'runtime')}`;
}

export function baseTag(platform: OtaPlatform, version: string): string {
  if (!/^\d+\.\d+\.\d+$/.test(version)) {
    throw new Error('Invalid release version.');
  }
  return `release/ota-base-${platform}-v${version}`;
}

function annotation<T>(tag: string): T {
  const ref = `refs/tags/${tag}`;
  const content = git('cat-file', 'tag', ref);
  if (!content.startsWith(`object ${git('rev-parse', `${ref}^{commit}`)}\ntype commit\ntag ${tag}\n`)) {
    throw new Error(`Incorrect release tag target for ${tag}`);
  }
  return JSON.parse(content.slice(content.indexOf('\n\n') + 2)) as T;
}

export function readBase(platform: OtaPlatform, version: string): ReleaseBase | null {
  const tag = baseTag(platform, version);
  if (!git('tag', '--list', tag)) {
    return null;
  }
  const base = annotation<ReleaseBase>(tag);
  if (
    base.platform !== platform ||
    base.version !== version ||
    !HASH.test(base.runtime) ||
    !HASH.test(base.sourceSha) ||
    !HASH.test(base.anchorSha) ||
    !Number.isSafeInteger(base.buildNumber) ||
    base.buildNumber < 1 ||
    base.branchSha !== git('rev-parse', `refs/tags/${tag}^{commit}`)
  ) {
    throw new Error(`Invalid protected release base ${tag}`);
  }
  return base;
}

export function readReleaseRecord(platform: OtaPlatform, runtime: string): ReleaseRecord | null {
  const prefix = series(platform, runtime);
  const tag = git('tag', '--list', '--sort=-version:refname', `${prefix}-*`).split('\n')[0];
  if (!tag) {
    return null;
  }
  const record = annotation<ReleaseRecord>(tag);
  if (
    record.platform !== platform ||
    record.runtime !== runtime ||
    !Number.isSafeInteger(record.sequence) ||
    record.sequence < 1 ||
    tag !== `${prefix}-${record.sequence}` ||
    !HASH.test(record.sourceSha) ||
    !Array.isArray(record.fixes) ||
    record.fixes.some((sha) => !HASH.test(sha)) ||
    (record.pr !== null && (!Number.isSafeInteger(record.pr) || record.pr <= 0)) ||
    !UPDATE_ID.test(record.updateId) ||
    !/^[A-Za-z0-9_-]{43}$/.test(record.bundleHash) ||
    record.mergeSha !== git('rev-parse', `refs/tags/${tag}^{commit}`)
  ) {
    throw new Error(`Invalid protected release receipt ${tag}`);
  }
  return record;
}

export function createAnnotation(tag: string, sha: string, payload: ReleaseBase | ReleaseRecord): string {
  if (!/^release\/ota-[a-z0-9.-]+$/.test(tag)) {
    throw new Error('Expected a release OTA tag.');
  }
  git(
    '-c',
    'user.name=boardsesh-repo-bot[bot]',
    '-c',
    'user.email=boardsesh-repo-bot[bot]@users.noreply.github.com',
    'tag',
    '--no-sign',
    '-a',
    tag,
    commitSha(sha, 'receipt source'),
    '-m',
    JSON.stringify(payload),
  );
  return `refs/tags/${tag}`;
}

export function createReceipt(record: ReleaseRecord): string {
  const tag = `${series(record.platform, record.runtime)}-${record.sequence}`;
  const ref = createAnnotation(tag, record.mergeSha, record);
  if (readReleaseRecord(record.platform, record.runtime)?.mergeSha !== record.mergeSha) {
    throw new Error('The new record does not identify the latest release.');
  }
  return ref;
}
