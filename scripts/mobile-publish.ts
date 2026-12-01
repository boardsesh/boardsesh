/// <reference types="node" />

/**
 * Publishes an OTA update for the mobile app. Two modes:
 *
 *   Preview (default) — `eas update` to EAS free-tier hosting (u.expo.dev).
 *     Each git branch gets its own EAS Update branch, so multiple worktrees
 *     publish independently and testers switch between them in-app.
 *
 *   Production (`--channel <name>`) — `eoas publish` to our self-hosted
 *     expo-open-ota server. Requires EXPO_UPDATES_URL (the server's manifest
 *     endpoint — eoas derives the upload host from updates.url in app.config)
 *     and EOO_TOKEN (the app-scoped expo-open-ota API key; the V3 control-plane
 *     server rejects Expo tokens). The `--channel <name>` value is used as the
 *     server BRANCH name. Production has a one-time dashboard channel mapping;
 *     per-PR previews are selected through xprem branch surfing.
 *
 * Usage:
 *   vp run mobile:publish                              # preview: current git branch
 *   vp run mobile:publish -- --branch my-feature       # preview: explicit branch
 *   vp run mobile:publish -- --message "fix nav bug"   # custom update message
 *   vp run mobile:publish -- --channel production      # production: self-hosted OTA
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { resolve, dirname, join } from 'node:path';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import {
  uploadMobileSourceMaps,
  createSentryUploadEnvironment,
  validateSourceMapOutput,
  hashSourceMapExport,
} from './mobile-upload-sourcemaps';
import { publishArchivedOta } from './mobile-ota-promote';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { recordPreviewPlatformReceipt } from './lib/ota-preview-boot-receipt';
import { EOAS_PACKAGE_SPEC, SELF_HOSTED_UPLOAD_RATE_PER_SECOND } from './lib/eoas';
import {
  publishPlatformsSequentially,
  type OtaPublishPlatform,
  type PlatformPublishOutcome,
} from './lib/mobile-publish-retry';
import {
  SURFABILITY_PROBE_DELAYS_MS,
  findSurfableBranch,
  probeBranchList,
  stripManifestSuffix,
} from './lib/ota-branch-probe';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const MOBILE_DIR = resolve(ROOT_DIR, 'packages', 'mobile');

function resolveCurrentBranchName(): string | null {
  try {
    const branchName = execFileSync('git', ['branch', '--show-current'], {
      cwd: ROOT_DIR,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return branchName || null;
  } catch {
    return null;
  }
}

/**
 * A GitHub "Create a merge commit" subject, which says nothing about the change.
 *
 * `Merge pull request #5020 from boardsesh/fix/ota-republish-after-native-build`
 */
const MERGE_PULL_REQUEST_SUBJECT = /^Merge pull request #(\d+) from \S+$/;

/**
 * The human-readable title of the commit at HEAD.
 *
 * Normally the subject. For a merge commit GitHub puts the PR title on the first
 * body line, so use that and re-attach the PR number — which lands on exactly the
 * `<title> (#N)` shape a squash merge already produces, so both merge styles read
 * the same on the OTA dashboard.
 */
export function titleFromCommitMessage(subject: string, body: string): string {
  const mergeSubject = MERGE_PULL_REQUEST_SUBJECT.exec(subject);
  if (mergeSubject === null) {
    return subject;
  }
  const pullRequestNumber = mergeSubject[1];
  const pullRequestTitle = body
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '');
  if (pullRequestTitle === undefined) {
    // A merge commit with an empty body. The number is all there is to say.
    return `Merge #${pullRequestNumber}`;
  }
  return pullRequestTitle.includes(`(#${pullRequestNumber})`)
    ? pullRequestTitle
    : `${pullRequestTitle} (#${pullRequestNumber})`;
}

function getCommitTitle(): string {
  try {
    // NUL-separated: a body may contain anything, including blank lines and the
    // separator patterns a printable delimiter would use.
    const [subject = '', body = ''] = execFileSync('git', ['log', '-1', '--format=%s%x00%b'], {
      cwd: ROOT_DIR,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).split('\0');
    return titleFromCommitMessage(subject.trim(), body);
  } catch {
    return '';
  }
}

/**
 * The title an update carries on the OTA server: the commit's own title, nothing else.
 *
 * Deliberately NOT `git log --oneline`-shaped. eoas records `commitHash` as its
 * own field on every row (`git rev-parse HEAD`), so a `<short sha> <subject>`
 * message printed the sha twice — once in the dashboard's Commit column, once
 * eating the width the subject needed.
 */
export function resolveUpdateMessage(explicitMessage: string | null): string {
  return explicitMessage ?? getCommitTitle();
}

/**
 * `--message <text>`, or nothing at all when there is no text.
 *
 * Passing an empty string would publish an update titled `""`; omitting the flag
 * instead lets eoas fall back to its own default, `git log -1 --pretty=%B`. Only
 * reachable outside a git checkout, since `getCommitTitle` is the sole source of
 * an empty message.
 */
export function messageArgs(updateMessage: string): string[] {
  return updateMessage === '' ? [] : ['--message', updateMessage];
}

// Whether this publish may run against a dirty working tree. CI only: the
// production OTA workflow regenerates the changelog into the tree and publishes
// it WITHOUT committing, so the update's commitHash and message name the real
// triggering commit instead of a throwaway `chore(changelog)` commit that never
// lands on main. Locally the clean-tree check stays on — otherwise
// `vp run mobile:publish -- --channel production` would ship a developer's
// scratch edits to the fleet.
// Reads one key, so it takes one key's worth of type. NodeJS.ProcessEnv now
// requires NODE_ENV, which made every `{ GITHUB_ACTIONS: 'true' }` in the tests
// a type error without saying anything true about what this needs.
export function shouldAllowDirtyTree(env: Record<string, string | undefined> = process.env): boolean {
  return runsInGithubActions(env);
}

/**
 * Whether this process is a GitHub Actions run.
 *
 * Its own function rather than a second use of `shouldAllowDirtyTree`: the two
 * questions happen to share an answer today, but they are not the same question,
 * and a reader hitting "allow a dirty tree?" as the gate on a network probe has to
 * stop and work out why. Keyed on GITHUB_ACTIONS specifically, not the generic
 * `CI`, because what the probe actually needs is "this fingerprint was resolved on
 * the same Linux runner the binaries are built on" — `CI=1` in a local shell is
 * not that, and would make the probe ask about a hash no binary runs.
 */
export function runsInGithubActions(env: Record<string, string | undefined> = process.env): boolean {
  return env.GITHUB_ACTIONS === 'true';
}

export function buildSelfHostedEoasArgs(
  branchName: string,
  platform: OtaPublishPlatform,
  updateMessage: string,
  options: { allowDirtyTree?: boolean; retainExport?: boolean } = {},
): string[] {
  // eoas aborts on a dirty tree before it ever reads the commit. Skipping that
  // check is what lets the workflow publish the regenerated changelog from an
  // uncommitted tree, keeping HEAD on the triggering commit — eoas reads
  // commitHash with `git rev-parse HEAD` regardless of this flag. The flag is
  // `hidden: true` upstream, so it is undocumented and could be dropped; it is
  // safe only because EOAS_PACKAGE_SPEC pins the exact eoas version. Production
  // only: previews publish from a clean PR checkout and stay strict.
  const productionDeployBranch = branchName === 'production' || branchName === 'pr-staging';
  const repositoryCheckArgs =
    productionDeployBranch && options.allowDirtyTree === true ? ['--disableRepositoryCheck'] : [];
  const sourceMapArgs = productionDeployBranch
    ? [
        // Keep the exact production export that eoas uploads on disk with
        // external source maps. The platform-specific workflow uploads this
        // directory to Sentry immediately; the next publish replaces `dist`.
        '--dumpSourcemap',
        '--outputDir',
        'dist',
      ]
    : options.retainExport === true
      ? ['--outputDir', 'dist']
      : [];
  return [
    EOAS_PACKAGE_SPEC,
    'publish',
    '--branch',
    branchName,
    '--platform',
    platform,
    ...messageArgs(updateMessage),
    ...sourceMapArgs,
    ...repositoryCheckArgs,
    // Cap how fast eoas starts asset uploads. Before 3.1.2 it fired every asset
    // of the export (380 in a current bundle) through one unbounded
    // `Promise.all`, which is what tripped Tigris `SlowDown` (#3620). Applies to
    // every self-hosted branch — `production` and the per-PR `pr-<n>` previews
    // alike, since the previews are the concurrent ones. The EAS preview path
    // (`buildEasUpdateArgs`) has no equivalent flag and is untouched.
    '--upload-rate',
    String(SELF_HOSTED_UPLOAD_RATE_PER_SECOND),
    '--nonInteractive',
    // Force `vp exec` so eoas spawns the workspace's lockfile-pinned Expo
    // through the toolchain available in both current pnpm checkouts and frozen
    // pre-pnpm release anchors.
    '--packageRunner',
    'vp exec',
  ];
}

export function requestedSelfHostedPlatforms(platform: string): OtaPublishPlatform[] {
  if (platform === 'all') return ['ios', 'android'];
  if (platform === 'ios' || platform === 'android') return [platform];
  throw new Error(`Unsupported self-hosted publish platform: ${platform}`);
}

function summarizePlatformOutcome(outcome: PlatformPublishOutcome): string {
  const attempts = `${outcome.attempts} attempt${outcome.attempts === 1 ? '' : 's'}`;
  // `no-change` is a success the server declined to act on. Naming it separately
  // is the difference between "we published" and "an identical update was already
  // there" — the two look the same in eoas's exit code and mean very different
  // things once the branch has been reset.
  if (outcome.success) return `${outcome.platform}=${outcome.noChange ? 'no-change' : 'success'} (${attempts})`;
  return `${outcome.platform}=failed (${attempts}, ${outcome.failureKind ?? 'unknown'})`;
}

/** The mutable per-PR preview branches, the only ones this script verifies. */
const PREVIEW_BRANCH_PATTERN = /^pr-[1-9]\d*$/;

const sleep = (delayMs: number): Promise<void> => new Promise((done) => setTimeout(done, delayMs));

/**
 * What the server said about one branch on one platform.
 *
 * Three answers, not a boolean: "it is offered", "the server answered and did not
 * list it", and "nobody could tell us". The third is not a verdict and must never
 * be treated as one — an unreachable server says nothing about this publish.
 * `null`, separately, means the question did not apply at all (not a preview
 * branch, or no runtimeVersion to ask about).
 */
export type SurfabilityResult =
  | { kind: 'surfable'; detail: string; attempts: number }
  | { kind: 'not-listed'; detail: string; attempts: number }
  | { kind: 'cannot-check'; detail: string };

export type SurfabilityProbeOptions = {
  fetchImpl?: typeof fetch;
  sleeper?: (delayMs: number) => Promise<void>;
  delaysMs?: readonly number[];
  /** The runtimeVersion the publish targeted; null or absent means "cannot check". */
  runtimeVersion?: string | null;
};

/**
 * The runtimeVersion this platform's publish actually targeted.
 *
 * Resolved HERE, in the publishing process, with the very env that platform's
 * `eoas publish` ran under — which is the only way to get the right answer. The
 * obvious-looking alternative, reading the compatibility check's resolved hashes
 * off the workflow, is WRONG for Android: `mobile-ota-compat-check.ts` runs
 * without GOOGLE_MAPS_API_KEY (the key is scoped to the publish step), and it says
 * so in its own header — a missing key "shifts BOTH sides of the comparison by the
 * same constant", so its verdict survives while its absolute hashes do not. The
 * Android publish runs WITH the key, so the two differ, and probing with the
 * compat hash asked the server about a runtimeVersion nothing was ever published
 * under: run 34796068541 failed a healthy publish exactly that way.
 *
 * Two independent resolves must agree: the CLI can return a plausible but unstable
 * fingerprint. Null on failure or disagreement means a skip, never an absence verdict.
 */
/** Generous against a ~10s resolve, and short against a 165-minute job timeout. */
const RUNTIME_VERSION_RESOLVE_TIMEOUT_MS = 60_000;

export function resolvePublishedRuntimeVersion(
  platform: OtaPublishPlatform,
  env: NodeJS.ProcessEnv,
  runner: typeof execFileSync = execFileSync,
): string | null {
  const resolveOnce = (): string | null => {
    try {
      const stdout = runner('vp', ['exec', 'expo-updates', 'runtimeversion:resolve', '--platform', platform], {
        cwd: MOBILE_DIR,
        env,
        encoding: 'utf-8',
        stdio: ['ignore', 'pipe', 'ignore'],
        maxBuffer: 32 * 1024 * 1024,
        timeout: RUNTIME_VERSION_RESOLVE_TIMEOUT_MS,
      });
      // The CLI can print progress before its standalone fingerprint.
      const match = /\b[0-9a-f]{40}\b/.exec(String(stdout));
      return match?.[0] ?? null;
    } catch {
      return null;
    }
  };
  const firstFingerprint = resolveOnce();
  const confirmedFingerprint = firstFingerprint === null ? null : resolveOnce();
  if (firstFingerprint !== null && firstFingerprint === confirmedFingerprint) return firstFingerprint;
  console.warn(
    `[mobile:publish] ${platform}: could not confirm a stable runtimeVersion; skipping the branch-availability verdict.`,
  );
  return null;
}

/** Validate the guard's exact runtime independently, then freeze it through export/upload retries. */
export function authorizePublishRuntime(
  platform: OtaPublishPlatform,
  env: NodeJS.ProcessEnv,
  resolver: typeof resolvePublishedRuntimeVersion = resolvePublishedRuntimeVersion,
): NodeJS.ProcessEnv {
  const expected = env.OTA_EXPECT_RUNTIME_VERSION;
  if (!expected) return env;
  if (!runsInGithubActions(env) || !/^[0-9a-f]{40}$/.test(expected)) {
    throw new Error('An expected publish runtime requires a full fingerprint in GitHub Actions.');
  }
  const rawEnv = { ...env };
  delete rawEnv.EXPO_UPDATES_FINGERPRINT_OVERRIDE;
  delete rawEnv.OTA_EXPECT_RUNTIME_VERSION;
  const resolved = resolver(platform, rawEnv);
  if (resolved !== expected) throw new Error(`The ${platform} publish runtime changed or could not be confirmed.`);
  return { ...rawEnv, EXPO_UPDATES_FINGERPRINT_OVERRIDE: resolved };
}

/**
 * Ask the update server whether `branchName` is actually being offered to this
 * platform — the same `/branch_lists` question the in-app picker asks.
 *
 * This exists because "the publish command exited 0" is not the same claim. xprem
 * skips an export identical to one already in storage, and the preview workflow
 * may have deleted the branch moments earlier, so a platform can end up with no
 * update on the branch while every log line says success. That is exactly how
 * #5417 shipped an iOS-only preview and disappeared from the Android picker with
 * nothing said anywhere.
 *
 * Returns null when the check cannot RUN — not a preview branch, no fingerprint
 * supplied, or the server never gave a usable answer — which callers treat as
 * "skip", never as "not surfable". Only a server that answered, about this exact
 * runtimeVersion and platform, and did not list the branch is evidence of absence.
 * An unreachable server and a channel with surfing switched off are facts about
 * the server, not about this publish, and failing on them would red-X a good
 * publish for a reason the author cannot act on.
 */
export async function isPreviewBranchSurfable(
  branchName: string,
  platform: OtaPublishPlatform,
  serverUrl: string,
  options: SurfabilityProbeOptions = {},
): Promise<SurfabilityResult | null> {
  if (!PREVIEW_BRANCH_PATTERN.test(branchName)) return null;
  const runtimeVersion = options.runtimeVersion ?? null;
  if (runtimeVersion === null) return null;

  const fetchImpl = options.fetchImpl ?? fetch;
  const sleeper = options.sleeper ?? sleep;
  const delaysMs = options.delaysMs ?? SURFABILITY_PROBE_DELAYS_MS;
  const baseUrl = stripManifestSuffix(serverUrl);

  // Re-probes only while the answer is "not there", so the cost lands on the case
  // that is either a propagation delay or a real miss — never on a healthy publish.
  // A server that could not be reached is retried too: it may be a blip, and if it
  // is not, the loop ends in "cannot check" rather than in a verdict.
  // Cumulative, not last-write-wins: ANY probe that got a real answer saw the
  // branch absent (a probe that finds it returns immediately), so a late blip must
  // not erase five clear readings and downgrade the run to "cannot check".
  let lastAnsweredDetail: string | null = null;
  let detail = 'no probe ran';
  for (let attempt = 1; attempt <= delaysMs.length + 1; attempt++) {
    const outcome = await probeBranchList(fetchImpl, baseUrl, runtimeVersion, platform);
    const branch = findSurfableBranch(outcome, branchName);
    detail = branch?.lastUpdateAt ? `${outcome.detail}, updated ${branch.lastUpdateAt}` : outcome.detail;
    if (branch !== null) return { kind: 'surfable', detail, attempts: attempt };
    if (outcome.state === 'branches' || outcome.state === 'no-branches') lastAnsweredDetail = detail;
    if (attempt > delaysMs.length) break;
    await sleeper(delaysMs[attempt - 1]);
  }
  // Never logs: the caller owns the reporting, so this stays a pure question with
  // three honest answers rather than a boolean that prints one of them itself.
  if (lastAnsweredDetail === null) return { kind: 'cannot-check', detail };
  // Reports the last answer the server actually gave, not a trailing "request
  // failed" that says nothing about the branch.
  return { kind: 'not-listed', detail: lastAnsweredDetail, attempts: delaysMs.length + 1 };
}

/**
 * `verifyPreviewBranchIsSurfable`, with a broken check treated as no verdict.
 *
 * A throw from the check is NOT evidence against the publish — the upload already
 * succeeded — so it is reported loudly and the publish stands, the same rule the
 * "no fingerprint supplied" path already follows. Letting it escape would replace
 * a clean verdict with an unhandled rejection and lose the publish's own result.
 */
export async function previewBranchPassesSurfabilityCheck(
  branchName: string,
  outcome: PlatformPublishOutcome,
  serverUrl: string,
  options: SurfabilityProbeOptions = {},
): Promise<boolean> {
  try {
    return await verifyPreviewBranchIsSurfable(branchName, outcome, serverUrl, options);
  } catch (error) {
    console.error(
      `[mobile:publish] Could not complete the surfability check: ${error instanceof Error ? error.message : String(error)}`,
    );
    console.error(
      '[mobile:publish] The publish itself succeeded; verify by hand with `vp run mobile:ota-surf-doctor`.',
    );
    return true;
  }
}

async function publishToSelfHostedBranch(
  branchName: string,
  platform: string,
  explicitMessage: string | null,
): Promise<number> {
  const serverUrl = process.env.EXPO_UPDATES_URL;
  if (!serverUrl) {
    console.error('[mobile:publish] --channel requires EXPO_UPDATES_URL (the expo-open-ota manifest endpoint,');
    console.error(
      '[mobile:publish] e.g. https://updates.boardsesh.com/manifest). eoas derives the upload host from it.',
    );
    console.error('[mobile:publish] See docs/operations/mobile-ota-updates.md.');
    return 1;
  }
  if (!process.env.EOO_TOKEN) {
    console.error('[mobile:publish] --channel requires EOO_TOKEN (an app-scoped expo-open-ota API key).');
    console.error('[mobile:publish] The V3 control-plane server rejects Expo tokens; mint a key in the dashboard');
    console.error('[mobile:publish] and set EOO_TOKEN locally / in CI. See docs/operations/mobile-ota-updates.md.');
    return 1;
  }

  const updateMessage = resolveUpdateMessage(explicitMessage);

  // eoas publish targets a server BRANCH (--branch holds the uploaded
  // update). We deliberately do NOT pass --channel: in eoas@3 it's a DEPRECATED
  // client-side no-op — it only sets RELEASE_CHANNEL during config resolution; it
  // is NOT sent to the server, does NOT create a channel, and does NOT drive
  // rollouts. Production's channel→branch mapping is declared in infra/ota/config.ts;
  // per-PR previews use branch surfing. Progressive rollouts are branch + runtimeVersion scoped
  // (--rollout-percentage targets a branch's runtimeVersion), not channel scoped.
  // EOAS_PACKAGE_SPEC pins the CLI to the deployed server's version; the two
  // move together (see scripts/lib/eoas.ts). From 3.1.2 the CLI paces its own asset uploads
  // (--upload-rate) and retries 429/5xx itself, so the whole-command retry ladder
  // in lib/mobile-publish-retry.ts is now a backstop rather than the first line
  // of defence against storage throttling.
  console.log(`[mobile:publish] Mode:     ${selfHostedPublishModeLabel(branchName)}`);
  console.log(`[mobile:publish] Server:   ${serverUrl}`);
  console.log(`[mobile:publish] Branch:   ${branchName}`);
  console.log(`[mobile:publish] Message:  ${updateMessage || '(none — eoas will use the commit body)'}`);
  console.log(`[mobile:publish] Platform: ${platform}`);

  // EXPO_UPDATES_URL must resolve in app.config so eoas finds the server.
  // EAS_BUILD must be unset or app.config returns the EAS URL and eoas would
  // publish against the wrong host — strip it defensively so a stray value in
  // the caller's env can't redirect a production publish.
  const eoasEnv = { ...process.env };
  delete eoasEnv.EAS_BUILD;
  // eoas re-spawns `vp exec expo export`. Fail before uploading anything if
  // the workspace's Expo binary is not resolvable. `vp` is deliberately the
  // stable boundary: approved-release backports can check out Bun-era anchors.
  const preflight = spawnSync('vp', ['exec', 'expo', '--version'], { cwd: MOBILE_DIR, stdio: 'ignore' });
  if (preflight.status !== 0) {
    console.error('[mobile:publish] `vp exec expo --version` failed in packages/mobile. Run `vp install` and retry.');
    return 1;
  }

  // Each platform's env, built once: the surfability probe must resolve the
  // runtimeVersion under exactly the env that platform published with, or it asks
  // the server about a hash nothing was published under (GOOGLE_MAPS_API_KEY is an
  // Android-only fingerprint input).
  const platformEnvFor = (target: OtaPublishPlatform): NodeJS.ProcessEnv => {
    const platformEnv = { ...eoasEnv };
    if (target === 'ios') delete platformEnv.GOOGLE_MAPS_API_KEY;
    return platformEnv;
  };

  // Resolved lazily as two agreeing reads per platform, then cached (~20s total). It is
  // only ever needed for a `pr-<n>` publish in CI. A local publish resolves a hash
  // no shipped binary runs (@expo/fingerprint is not deterministic across macOS and
  // Linux), so the check is skipped there rather than answered wrongly.
  const verifiable = PREVIEW_BRANCH_PATTERN.test(branchName) && runsInGithubActions();
  const previewReceiptPath = process.env.OTA_PREVIEW_RECEIPT_PATH;
  if (previewReceiptPath && (!verifiable || requestedSelfHostedPlatforms(platform).length !== 1)) {
    throw new Error('Preview receipts require one preview platform in GitHub Actions.');
  }
  const runtimeVersions = new Map<OtaPublishPlatform, string | null>();
  const runtimeVersionFor = (target: OtaPublishPlatform): string | null => {
    if (!verifiable) return null;
    if (!runtimeVersions.has(target)) {
      runtimeVersions.set(target, resolvePublishedRuntimeVersion(target, platformEnvFor(target)));
    }
    return runtimeVersions.get(target) ?? null;
  };

  // A token failure must precede the export and every publication request.
  createSentryUploadEnvironment(process.env);
  if (!shouldAllowDirtyTree()) {
    const trackedChanges = execFileSync('git', ['status', '--porcelain', '--untracked-files=no'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
    });
    if (trackedChanges.trim()) throw new Error('Refusing an OTA export from a dirty tracked working tree.');
  }
  const commitHash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT_DIR, encoding: 'utf8' }).trim();
  const platforms = requestedSelfHostedPlatforms(platform);
  const outcomes = await publishPlatformsSequentially(platforms, async (requestedPlatform) => {
    const environment = {
      ...authorizePublishRuntime(requestedPlatform, platformEnvFor(requestedPlatform)),
      EXPO_NO_DOTENV: '1',
    };
    const runtimeVersion = resolvePublishedRuntimeVersion(requestedPlatform, environment);
    if (!runtimeVersion) throw new Error(`Cannot publish ${requestedPlatform} without a stable runtime version.`);
    const outputDir = join(MOBILE_DIR, 'dist');
    const exported = spawnSync(
      'vp',
      ['exec', 'expo', 'export', '--platform', requestedPlatform, '--output-dir', outputDir, '--dump-sourcemap'],
      { cwd: MOBILE_DIR, env: environment, stdio: 'inherit' },
    );
    if (exported.status !== 0) throw new Error(`${requestedPlatform} Expo export failed.`);
    const config = execFileSync('vp', ['exec', 'expo', 'config', '--type', 'public', '--json'], {
      cwd: MOBILE_DIR,
      env: environment,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
    });
    writeFileSync(join(outputDir, 'expoConfig.json'), config);
    // Retain each platform independently: exporting Android replaces dist.
    const receiptDir = join(MOBILE_DIR, 'diagnostic-artifacts', requestedPlatform);
    mkdirSync(receiptDir, { recursive: true });
    const { cpSync } = await import('node:fs');
    cpSync(outputDir, join(receiptDir, 'export'), { recursive: true });
    const artifacts = validateSourceMapOutput(MOBILE_DIR, outputDir, requestedPlatform);
    const bundleSha256 = createHash('sha256').update(readFileSync(artifacts[0].bundlePath)).digest('hex');
    writeFileSync(
      join(receiptDir, 'receipt.json'),
      JSON.stringify(
        {
          commitHash,
          platform: requestedPlatform,
          runtimeVersion,
          branch: branchName,
          message: updateMessage,
          bundleSha256,
          fileHashes: hashSourceMapExport(outputDir),
          debugIds: artifacts.map((artifact) => artifact.debugId),
          mapsAccepted: false,
        },
        null,
        2,
      ),
    );
    uploadMobileSourceMaps({ platform: requestedPlatform, outputDir, environment });
    const receiptPath = join(receiptDir, 'receipt.json');
    const acceptedReceipt = JSON.parse(readFileSync(receiptPath, 'utf8')) as Record<string, unknown>;
    writeFileSync(receiptPath, JSON.stringify({ ...acceptedReceipt, mapsAccepted: true }, null, 2));
    const result = await publishArchivedOta({
      exportDir: outputDir,
      platform: requestedPlatform,
      bundleSha256,
      runtimeVersion,
      branch: branchName,
      commitHash,
      message: updateMessage,
      manifestUrl: serverUrl,
      token: process.env.EOO_TOKEN ?? '',
    });
    return {
      platform: requestedPlatform,
      success: true,
      attempts: 1,
      failureKind: null,
      noChange: result === 'no-change',
    };
  });
  console.log('');
  console.log(`[mobile:publish] Platform results: ${outcomes.map(summarizePlatformOutcome).join(', ')}`);
  if (outcomes.some((outcome) => !outcome.success)) {
    console.error('[mobile:publish] One or more platform publishes failed; successful platforms were not rolled back.');
    return 1;
  }

  // Only now, with every requested platform reporting success, is it worth asking
  // whether the server agrees. A failed publish has its own louder verdict above.
  for (const outcome of outcomes) {
    const passed = await previewBranchPassesSurfabilityCheck(branchName, outcome, serverUrl, {
      runtimeVersion: runtimeVersionFor(outcome.platform),
    });
    if (!passed) return 1;
  }

  if (previewReceiptPath) {
    const target = platforms[0];
    const runtimeVersion = runtimeVersionFor(target);
    if (!runtimeVersion) throw new Error('Cannot attest preview without the publisher runtime version.');
    const commitHash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT_DIR, encoding: 'utf8' }).trim();
    await recordPreviewPlatformReceipt({
      platform: target,
      runtimeVersion,
      branch: branchName,
      commitHash,
      exportDir: resolve(MOBILE_DIR, 'dist'),
      manifestUrl: serverUrl,
      outPath: previewReceiptPath,
    });
  }
  for (const line of selfHostedPublishSuccessMessages(branchName)) console.log(line);
  return 0;
}

/**
 * The last word on a preview publish: does a device on this fingerprint get
 * offered the branch?
 *
 * A confirmed absent branch fails a deduplicated publish. A reported new upload
 * or an inconclusive probe retains the upload result with a diagnostic warning.
 */
export async function verifyPreviewBranchIsSurfable(
  branchName: string,
  outcome: PlatformPublishOutcome,
  serverUrl: string,
  options: SurfabilityProbeOptions = {},
): Promise<boolean> {
  const platform = outcome.platform;
  const result = await isPreviewBranchSurfable(branchName, platform, serverUrl, options);
  if (result === null) return true;

  if (result.kind === 'surfable') {
    const waited = result.attempts === 1 ? '' : ` after ${result.attempts} probes`;
    console.log(
      `[mobile:publish] ${platform}: "${branchName}" is offered to this runtimeVersion${waited} (${result.detail}).`,
    );
    return true;
  }

  if (result.kind === 'cannot-check') {
    console.warn(
      `[mobile:publish] ${platform}: could not check whether "${branchName}" is surfable (${result.detail}).`,
    );
    return true;
  }

  // Two independent signals are required to fail, and the probe is only one.
  // A fresh update was definitely created ("Update ready for <platform>"), so the
  // branch HAS it and a probe that disagrees is far more likely to be measuring the
  // wrong thing — a stale or mis-resolved runtimeVersion — than to have found a real
  // hole. Failing on the probe alone is how run 34796068541 red-X'd a perfectly good
  // publish. `no-change` is the other signal: nothing was created, so "not listed"
  // means there is genuinely nothing on the branch for this platform. That pairing is
  // the #5417 signature exactly.
  const fatal = outcome.noChange;
  const say = fatal ? console.error : console.warn;
  say(
    `[mobile:publish] ${platform}: the publish reported ${fatal ? 'no-change' : 'success'} but "${branchName}" ` +
      `is NOT offered to runtimeVersion ${options.runtimeVersion ?? '(unknown)'} (${result.detail}).`,
  );
  say(
    `[mobile:publish] ${fatal ? `Nothing would load in the in-app picker on ${platform}.` : 'A fresh update WAS created, so this is more likely a probe reading the wrong runtimeVersion.'} ` +
      `Diagnose with: vp run mobile:ota-surf-doctor -- --platform ${platform} --runtime-version ${options.runtimeVersion ?? '<hash>'}`,
  );
  return !fatal;
}

export function selfHostedPublishSuccessMessages(branchName: string): string[] {
  const published = `[mobile:publish] Published every requested platform to self-hosted branch "${branchName}".`;
  if (branchName === 'production') {
    return [published, '[mobile:publish] Production builds receive it on their next update check.'];
  }
  return [published, `[mobile:publish] Select "${branchName}" in xprem Branch Surfing to load this preview.`];
}

export function selfHostedPublishModeLabel(branchName: string): string {
  return branchName === 'production' ? 'production (self-hosted expo-open-ota)' : 'preview (self-hosted expo-open-ota)';
}

export function parseArgs(args: string[]): {
  branch: string | null;
  message: string | null;
  platform: string;
  channel: string | null;
} {
  let branch: string | null = null;
  let message: string | null = null;
  let platform = 'all';
  let channel: string | null = null;

  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--') continue;

    if (argument === '--branch' || argument === '-b') {
      branch = args[++index] ?? null;
      continue;
    }
    if (argument.startsWith('--branch=')) {
      branch = argument.slice('--branch='.length);
      continue;
    }

    if (argument === '--channel' || argument === '-c') {
      channel = args[++index] ?? null;
      continue;
    }
    if (argument.startsWith('--channel=')) {
      channel = argument.slice('--channel='.length);
      continue;
    }

    if (argument === '--message' || argument === '-m') {
      message = args[++index] ?? null;
      continue;
    }
    if (argument.startsWith('--message=')) {
      message = argument.slice('--message='.length);
      continue;
    }

    if (argument === '--platform' || argument === '-p') {
      platform = args[++index] ?? 'all';
      continue;
    }
    if (argument.startsWith('--platform=')) {
      platform = argument.slice('--platform='.length);
      continue;
    }
  }

  return { branch, message, platform, channel };
}

const VALID_PLATFORMS = ['ios', 'android', 'all'] as const;

export function buildEasUpdateArgs(sanitizedBranch: string, updateMessage: string, platform: string): string[] {
  return [
    'eas-cli@16',
    'update',
    '--branch',
    sanitizedBranch,
    ...messageArgs(updateMessage),
    '--platform',
    platform,
    '--non-interactive',
    '--skip-bundler',
    '--input-dir',
    'dist',
  ];
}

export async function main(args: string[] = process.argv.slice(2)): Promise<number> {
  const { branch: explicitBranch, message: explicitMessage, platform, channel: selfHostedBranch } = parseArgs(args);

  if (!VALID_PLATFORMS.includes(platform as (typeof VALID_PLATFORMS)[number])) {
    console.error(`[mobile:publish] Invalid platform "${platform}". Must be one of: ${VALID_PLATFORMS.join(', ')}`);
    return 1;
  }

  // Self-hosted path: the legacy wrapper flag is still named --channel for CLI
  // compatibility, but its value is passed only as the eoas branch selector.
  if (selfHostedBranch) {
    return publishToSelfHostedBranch(selfHostedBranch, platform, explicitMessage);
  }

  const branchName = explicitBranch ?? resolveCurrentBranchName();
  if (!branchName) {
    console.error('[mobile:publish] Could not determine branch name. Use --branch <name> or run from a git branch.');
    return 1;
  }

  const sanitizedBranch = branchName.replace(/[^a-zA-Z0-9._-]/g, '-');
  const updateMessage = resolveUpdateMessage(explicitMessage);

  console.log(`[mobile:publish] Branch:   ${sanitizedBranch}`);
  console.log(`[mobile:publish] Message:  ${updateMessage || '(none — eoas will use the commit body)'}`);
  console.log(`[mobile:publish] Platform: ${platform}`);
  console.log('');

  createSentryUploadEnvironment(process.env);
  for (const target of requestedSelfHostedPlatforms(platform)) {
    const outputDir = join(MOBILE_DIR, 'dist');
    const exported = spawnSync(
      'vp',
      ['exec', 'expo', 'export', '--platform', target, '--output-dir', outputDir, '--dump-sourcemap'],
      {
        cwd: MOBILE_DIR,
        stdio: 'inherit',
        env: process.env,
      },
    );
    if (exported.status !== 0) throw new Error(`${target} Expo export failed.`);
    // EAS must upload the same export whose maps have finished processing.
    uploadMobileSourceMaps({ platform: target, outputDir });
    const easArgs = buildEasUpdateArgs(sanitizedBranch, updateMessage, target);
    const result = spawnSync('vp', ['dlx', ...easArgs], {
      cwd: MOBILE_DIR,
      stdio: 'inherit',
      env: process.env,
    });
    if (result.status !== 0) return result.status ?? 1;
  }

  console.log('');
  console.log(`[mobile:publish] Published to branch "${sanitizedBranch}".`);
  console.log(`[mobile:publish] Testers on the "preview" build will receive this update.`);
  console.log('');
  console.log(`[mobile:publish] To point a preview build at this branch:`);
  console.log(`  vp dlx eas-cli@16 channel:edit preview --branch ${sanitizedBranch}`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main()
    .then((exitCode) => {
      process.exitCode = exitCode;
    })
    .catch(() => {
      // Keep this generic: an unexpected error can contain child argv, env, or
      // server output that must not be echoed as a captured diagnostic.
      console.error('[mobile:publish] Unexpected publish failure.');
      process.exitCode = 1;
    });
}
