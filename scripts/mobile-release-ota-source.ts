/// <reference types="node" />

/**
 * Read-only release admission from a fully fetched, trusted main checkout.
 * --target-only is for checking a previously seeded branch during publish recovery.
 * Normal admission additionally proves which JS tree users are currently running.
 */
import { execFileSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseResolverOutput } from './lib/mobile-runtime-version.ts';
import { requireFullSha } from './lib/native-release.ts';
import { DEFAULT_BASE_URL } from './lib/ota-branch-probe.ts';
import { githubId } from './lib/ota-stable-github.ts';
import { git, readBase, readReleaseRecord } from './lib/release-ota-record.ts';
import {
  parseReleaseBranch,
  readReleaseHead,
  resolveDeployedSource,
  resolveReleaseAnchor,
  type ReleaseAnchor,
} from './lib/release-ota-source.ts';
import { proveMainSource } from './lib/release-ota-source-artifact.ts';
import type { Platform } from './lib/release-tags.ts';

const CERTIFICATE = 'packages/mobile/certs/certificate.pem';

function expoRuntime(platform: Platform, env: NodeJS.ProcessEnv): string {
  const stdout = execFileSync('vp', ['exec', 'expo-updates', 'runtimeversion:resolve', '--platform', platform], {
    cwd: resolve('packages/mobile'),
    env,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    timeout: 180_000,
  });
  const { runtimeVersion } = parseResolverOutput(stdout);
  if (typeof runtimeVersion !== 'string') {
    throw new Error('Missing main runtime.');
  }
  return requireFullSha(runtimeVersion, 'Main runtime');
}

export function assertMaintenanceRuntime(
  target: Pick<ReleaseAnchor, 'platform' | 'runtime'>,
  environment: NodeJS.ProcessEnv,
  resolveRuntime = expoRuntime,
): void {
  const { platform, runtime } = target;
  if (
    environment.EXPO_UPDATES_URL !== `${DEFAULT_BASE_URL}/manifest` ||
    environment.EXPO_UPDATES_FINGERPRINT_OVERRIDE
  ) {
    throw new Error('Expected canonical production URL and no fingerprint override.');
  }
  const env: NodeJS.ProcessEnv = { ...environment, EXPO_NO_DOTENV: '1' };
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'EOO_TOKEN', 'SENTRY_AUTH_TOKEN', 'PUSH_TOKEN']) {
    delete env[key];
  }
  if (platform === 'ios') {
    delete env.GOOGLE_MAPS_API_KEY;
  } else if (!env.GOOGLE_MAPS_API_KEY?.trim()) {
    throw new Error('Android production resolution requires GOOGLE_MAPS_API_KEY.');
  }
  // A flaky hash must never make a platform appear to have moved off main.
  const mainRuntime = resolveRuntime(platform, env);
  if (mainRuntime !== resolveRuntime(platform, env)) {
    throw new Error('Main fingerprint is unstable. Retry before backporting.');
  }
  if (mainRuntime === runtime) {
    throw new Error(`Main still serves this ${platform} runtime. Use normal main OTA delivery.`);
  }
}

export function readApprovedTarget(branch: string, buildNumber?: number): ReleaseAnchor {
  const { platform, version } = parseReleaseBranch(branch);
  const base = readBase(platform, version);
  const anchor = resolveReleaseAnchor({
    branch,
    tags: git('tag', '--list', `build-${platform}-*`, `release/${platform}-v*`, `fingerprint-${platform}-*`).split(
      '\n',
    ),
    buildNumber: buildNumber ?? base?.buildNumber,
    tagCommit: (tag) => git('rev-parse', '--verify', `refs/tags/${tag}^{commit}`),
    commitMessage: (sha) => git('show', '-s', '--format=%B', sha),
  });
  if (
    base &&
    (base.buildNumber !== anchor.buildNumber || base.runtime !== anchor.runtime || base.anchorSha !== anchor.anchorSha)
  ) {
    throw new Error('The approved runtime changed for an existing maintenance branch.');
  }
  if (git('rev-parse', `HEAD:${CERTIFICATE}`) !== git('rev-parse', `${anchor.anchorSha}:${CERTIFICATE}`)) {
    throw new Error('The approved build cannot verify current OTA signatures. A store update is required.');
  }
  return anchor;
}

function output(entries: Record<string, string | number>): void {
  const lines = Object.entries(entries)
    .map(([name, content]) => `${name}=${content}`)
    .join('\n');
  console.log(lines);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${lines}\n`);
  }
}

async function main(args: string[]) {
  if (args.length && (args.length !== 1 || args[0] !== '--target-only')) {
    throw new Error('Unexpected arguments.');
  }
  const env = process.env;
  const mainSha = requireFullSha(env.MAIN_SHA ?? '', 'MAIN_SHA');
  const premerge =
    args[0] === '--target-only' &&
    env.GITHUB_EVENT_NAME === 'pull_request' &&
    /^refs\/pull\/[1-9]\d*\/merge$/.test(env.GITHUB_REF ?? '');
  if (
    git('rev-parse', 'HEAD') !== mainSha ||
    (env.GITHUB_ACTIONS === 'true' && env.GITHUB_REF !== 'refs/heads/main' && !premerge)
  ) {
    throw new Error('Source resolution requires the trusted main checkout.');
  }
  const target = readApprovedTarget(
    env.RELEASE_BRANCH ?? '',
    env.BUILD_NUMBER ? githubId(env.BUILD_NUMBER, 'BUILD_NUMBER') : undefined,
  );
  const { platform, version, runtime, affectedBuilds, anchorSha } = target;
  const coverage = [
    `### ${platform} ${version} · \`${runtime}\``,
    'Every listed build on the production channel shares this update, including tester builds.',
    ...affectedBuilds.map((tag) => `- \`${tag}\``),
    '',
  ].join('\n');
  console.log(coverage);
  if (env.GITHUB_STEP_SUMMARY) {
    appendFileSync(env.GITHUB_STEP_SUMMARY, coverage);
  }
  assertMaintenanceRuntime(target, env);
  output({
    platform,
    version,
    runtime,
    anchor_sha: anchorSha,
    anchor_tag: target.anchorTag,
    build_tag: target.buildTag,
    build_number: target.buildNumber,
  });
  if (args[0] === '--target-only') {
    return;
  }

  const updatesUrl = env.EXPO_UPDATES_URL!;
  const head = await readReleaseHead(platform, runtime, updatesUrl);
  const previous = readReleaseRecord(platform, runtime);
  const sourceSha = await resolveDeployedSource(anchorSha, head, previous, async (live) => {
    const proof = await proveMainSource({
      platform,
      runtime,
      updatesUrl,
      live,
      repository: env.GITHUB_REPOSITORY ?? '',
      token: env.GH_TOKEN || env.GITHUB_TOKEN || '',
      sourceRunId: env.SOURCE_RUN_ID ? githubId(env.SOURCE_RUN_ID, 'SOURCE_RUN_ID') : undefined,
    });
    if (
      git('merge-base', anchorSha, proof.sourceSha) !== anchorSha ||
      git('merge-base', proof.sourceSha, mainSha) !== proof.sourceSha
    ) {
      throw new Error('The deployed source must be on main and descend from the approved build.');
    }
    console.log(`Verified production bytes against trusted run ${proof.runId}.`);
    return proof.sourceSha;
  });
  output({ source_sha: sourceSha, update_id: head?.updateId ?? '', bundle_hash: head?.bundleHash ?? '' });
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main(process.argv.slice(2)).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
