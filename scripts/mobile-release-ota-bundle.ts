/// <reference types="node" />

/**
 * The release checkout runs Expo in a job without publish credentials. The
 * subsequent jobs only read the frozen export and trusted tools from main.
 * A digest passed separately as a job output pins every file via the receipt.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { parseResolverOutput } from './lib/mobile-runtime-version.ts';
import { DEFAULT_BASE_URL } from './lib/ota-branch-probe.ts';
import { expectationFromReceipt, OTA_APP_ID, sha256HexToBase64Url } from './lib/ota-boot-check.ts';
import { DEFAULT_BRANCH, object, sleep, validateExport, type OtaPlatform } from './lib/ota-publish-protocol.ts';
import { publishArchivedOta, verifyServedExport } from './mobile-ota-promote.ts';
import {
  assertSourceMapExportHashes,
  hashSourceMapExport,
  uploadMobileSourceMaps,
  validateSourceMapOutput,
} from './mobile-upload-sourcemaps.ts';

const SHA = /^[0-9a-f]{40}$/;
const TRUSTED_MOBILE_DIR = fileURLToPath(new URL('../packages/mobile/', import.meta.url));
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');

interface Candidate {
  bundleDir: string;
  exportDir: string;
  platform: OtaPlatform;
  runtimeVersion: string;
  commitHash: string;
  manifestUrl: string;
}

type Run = (command: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) => string;
interface Dependencies {
  run?: Run;
  uploadMaps?: typeof uploadMobileSourceMaps;
  fetchImpl?: typeof fetch;
  verificationDelaysMs?: readonly number[];
}

function candidate(env: NodeJS.ProcessEnv): Candidate {
  const { PLATFORM: platform, RUNTIME_VERSION: runtimeVersion, SOURCE_SHA: commitHash, BUNDLE_DIR: bundleDir } = env;
  if (platform !== 'ios' && platform !== 'android') {
    throw new Error('One release platform is required.');
  }
  if (!runtimeVersion || !SHA.test(runtimeVersion) || !commitHash || !SHA.test(commitHash)) {
    throw new Error('Expected a full release fingerprint and source SHA.');
  }
  if (!bundleDir || !isAbsolute(bundleDir)) {
    throw new Error('Expected an absolute BUNDLE_DIR.');
  }
  const manifestUrl = env.EXPO_UPDATES_URL ?? '';
  if (manifestUrl !== `${DEFAULT_BASE_URL}/manifest`) {
    throw new Error('Expected the production OTA manifest URL.');
  }
  return { bundleDir, exportDir: join(bundleDir, 'export'), platform, runtimeVersion, commitHash, manifestUrl };
}

const runCommand: Run = (command, args, cwd, env) =>
  execFileSync(command, args, {
    cwd,
    env,
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'inherit'],
  });

function exportCandidate(target: Candidate, environment: NodeJS.ProcessEnv, run: Run) {
  const { bundleDir, exportDir, platform, commitHash, runtimeVersion } = target;
  const root = environment.RELEASE_DIR;
  if (!root || !isAbsolute(root)) {
    throw new Error('Expected an absolute RELEASE_DIR.');
  }
  if (environment.EOO_TOKEN || environment.SENTRY_AUTH_TOKEN || environment.EXPO_UPDATES_FINGERPRINT_OVERRIDE) {
    throw new Error('Export must run without publish credentials or a fingerprint override.');
  }
  const env: NodeJS.ProcessEnv = { ...environment, EXPO_NO_DOTENV: '1' };
  for (const key of ['GITHUB_OUTPUT', 'GITHUB_ENV', 'GITHUB_PATH', 'GITHUB_STEP_SUMMARY', 'GH_TOKEN', 'GITHUB_TOKEN']) {
    delete env[key];
  }
  if (platform === 'ios') {
    delete env.GOOGLE_MAPS_API_KEY;
  } else if (!env.GOOGLE_MAPS_API_KEY?.trim()) {
    throw new Error('The Android fingerprint requires GOOGLE_MAPS_API_KEY.');
  }
  const checkSource = () => {
    if (
      run('git', ['rev-parse', 'HEAD'], root, env).trim() !== commitHash ||
      run('git', ['status', '--porcelain', '--untracked-files=no'], root, env).trim()
    ) {
      throw new Error('The release checkout must be clean and match SOURCE_SHA.');
    }
  };
  checkSource();
  mkdirSync(bundleDir, { recursive: true });
  if (lstatSync(bundleDir).isSymbolicLink() || readdirSync(bundleDir).length) {
    throw new Error('Refusing to replace an existing candidate.');
  }
  const vp = (...args: string[]) => run('vp', ['exec', ...args], join(root, 'packages/mobile'), env);
  // The resolver can return a plausible but unstable fingerprint. Never rely
  // on a hash from a log line or a literal runtime set by an override.
  for (let attempt = 0; attempt < 2; attempt++) {
    const resolved = parseResolverOutput(vp('expo-updates', 'runtimeversion:resolve', '--platform', platform));
    if (resolved.runtimeVersion !== runtimeVersion) {
      throw new Error('Release fingerprint differs from the approved store build.');
    }
  }
  vp('expo', 'export', '--platform', platform, '--output-dir', exportDir, '--dump-sourcemap');
  const config = vp('expo', 'config', '--type', 'public', '--json');
  writeFileSync(join(exportDir, 'expoConfig.json'), config, { flag: 'wx' });
  checkSource();
  const maps = validateSourceMapOutput(bundleDir, exportDir, platform);
  const fileHashes = hashSourceMapExport(exportDir);
  const entry = {
    runtimeVersion,
    bundleSha256: fileHashes[maps[0].relativeBundlePath],
    debugIds: maps.map((item) => item.debugId),
    fileHashes,
  };
  const receipt = Buffer.from(JSON.stringify({ commitHash, platforms: { [platform]: entry } }));
  writeFileSync(join(bundleDir, 'receipt.json'), receipt, { flag: 'wx' });
  return digest(receipt);
}

function readCandidate(target: Candidate, receiptSha256: string | undefined) {
  const { bundleDir, exportDir, platform, commitHash, runtimeVersion, manifestUrl } = target;
  const path = join(bundleDir, 'receipt.json');
  if (lstatSync(bundleDir).isSymbolicLink() || !lstatSync(path).isFile()) {
    throw new Error('Expected a regular release receipt.');
  }
  const bytes = readFileSync(path);
  if (digest(bytes) !== receiptSha256) {
    throw new Error('Release receipt differs from the export job digest.');
  }
  const receipt = object(JSON.parse(bytes.toString('utf8')), 'Release receipt');
  const expected = expectationFromReceipt(receipt, platform, commitHash);
  const platforms = object(receipt.platforms, 'Receipt platforms');
  if (Object.keys(platforms).length !== 1 || expected.runtimeVersion !== runtimeVersion || !expected.bundleSha256) {
    throw new Error('Release receipt must identify exactly the selected platform, runtime and bundle.');
  }
  const entry = object(platforms[platform], 'Release platform');
  const archive = validateExport(exportDir, platform, expected.bundleSha256);
  const configRuntime = archive.expoConfig.runtimeVersion;
  if (configRuntime !== runtimeVersion && !isDeepStrictEqual(configRuntime, { policy: 'fingerprint' })) {
    throw new Error('Archived Expo config runtime differs from the verified fingerprint.');
  }
  const updates = object(archive.expoConfig.updates, 'Expo updates');
  const headers = object(updates.requestHeaders, 'Expo update headers');
  if (
    archive.appId !== OTA_APP_ID ||
    updates.url !== manifestUrl ||
    headers['expo-channel-name'] !== DEFAULT_BRANCH ||
    (headers['xprem-branch'] ?? '') !== ''
  ) {
    throw new Error('Release export does not target the production app, URL and channel.');
  }
  const debugIds = validateSourceMapOutput(bundleDir, exportDir, platform).map((item) => item.debugId);
  if (!isDeepStrictEqual(entry.debugIds, debugIds)) {
    throw new Error('Source map Debug IDs differ from the release receipt.');
  }
  assertSourceMapExportHashes(exportDir, entry.fileHashes);
  return { archive, bundleSha256: expected.bundleSha256, debugIds, fileHashes: entry.fileHashes };
}

type CandidateFiles = ReturnType<typeof readCandidate>;

function acceptMaps(
  target: Candidate,
  files: CandidateFiles,
  env: NodeJS.ProcessEnv,
  upload: typeof uploadMobileSourceMaps,
) {
  if (!env.SENTRY_AUTH_TOKEN?.trim()) {
    throw new Error('SENTRY_AUTH_TOKEN required for production.');
  }
  // The Sentry helper intentionally resolves its CLI from the mobile project
  // containing the export. Stage data under the trusted checkout, never load
  // dependencies out of a release artifact or its checkout.
  const scratch = mkdtempSync(join(TRUSTED_MOBILE_DIR, '.release-maps-'));
  try {
    const outputDir = join(scratch, 'export');
    cpSync(target.exportDir, outputDir, { recursive: true });
    assertSourceMapExportHashes(outputDir, files.fileHashes);
    const uploaded = upload({
      platform: target.platform,
      outputDir,
      mobileDir: TRUSTED_MOBILE_DIR,
      environment: { SENTRY_AUTH_TOKEN: env.SENTRY_AUTH_TOKEN, PATH: env.PATH },
    });
    if (
      !isDeepStrictEqual(
        uploaded.map((entry) => entry.debugId),
        files.debugIds,
      )
    ) {
      throw new Error('Sentry accepted different Debug IDs.');
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function destination(command: string, platform: OtaPlatform, env: NodeJS.ProcessEnv): string {
  if (env.GITHUB_ACTIONS !== 'true') {
    throw new Error('Release publication requires a GitHub Actions workflow.');
  }
  const number = env.PREVIEW_PR_NUMBER;
  if (number !== undefined) {
    if (
      command !== 'preview' ||
      !/^[1-9]\d*$/.test(number) ||
      !Number.isSafeInteger(Number(number)) ||
      env.GITHUB_EVENT_NAME !== 'pull_request' ||
      env.GITHUB_REF !== `refs/pull/${number}/merge`
    ) {
      throw new Error('Numbered preview requires the matching pull request.');
    }
    return `pr-${number}`;
  }
  if (env.GITHUB_REF !== 'refs/heads/main' || env.GITHUB_EVENT_NAME !== 'workflow_dispatch') {
    throw new Error('Only a trusted main workflow can publish a release candidate.');
  }
  return command === 'preview' ? `pr-release-${platform}` : DEFAULT_BRANCH;
}

async function verifyLive(target: Candidate, files: CandidateFiles, branch: string, deps: Dependencies) {
  const delays = deps.verificationDelaysMs ?? [1_000, 2_000, 4_000, 8_000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await verifyServedExport(
        target.manifestUrl,
        files.archive,
        target.runtimeVersion,
        deps.fetchImpl ?? fetch,
        branch,
      );
    } catch (error) {
      if (attempt >= delays.length) {
        throw error;
      }
      await sleep(delays[attempt]);
    }
  }
}

export async function runReleaseBundle(command: string, env: NodeJS.ProcessEnv, deps: Dependencies = {}) {
  if (!['export', 'verify', 'preview', 'publish', 'reconcile'].includes(command)) {
    throw new Error('Expected export, verify, preview, publish or reconcile.');
  }
  const target = candidate(env);
  const receiptSha256 =
    command === 'export' ? exportCandidate(target, env, deps.run ?? runCommand) : env.RECEIPT_SHA256;
  const files = readCandidate(target, receiptSha256);
  const bundleHash = sha256HexToBase64Url(files.bundleSha256);
  if (env.CANDIDATE_HASH !== undefined && env.CANDIDATE_HASH !== bundleHash) {
    throw new Error('The production gate hash differs from the frozen bundle.');
  }
  const emit = (key: string, content: string) => {
    if (env.GITHUB_OUTPUT) {
      appendFileSync(env.GITHUB_OUTPUT, `${key}=${content}\n`);
    }
  };
  emit('receipt_sha256', receiptSha256!);
  emit('bundle_sha256', files.bundleSha256);
  emit('bundle_hash', bundleHash);
  if (command === 'export' || command === 'verify') {
    return;
  }
  const { platform, exportDir, runtimeVersion, commitHash, manifestUrl } = target;
  const preview = command === 'preview';
  const branch = destination(command, platform, env);
  if (!preview && env.MERGE_SHA !== commitHash) {
    throw new Error('Production requires the reviewed merge SHA.');
  }
  if (command !== 'reconcile' && !env.EOO_TOKEN?.trim()) {
    throw new Error('EOO_TOKEN required for publication.');
  }
  // Recovery never requests another OTA upload. Re-establish Sentry acceptance
  // by Debug ID only after the device endpoint proves these bytes are live.
  const existingId = command === 'reconcile' ? await verifyLive(target, files, branch, deps) : undefined;
  if (!preview) {
    acceptMaps(target, files, env, deps.uploadMaps ?? uploadMobileSourceMaps);
    assertSourceMapExportHashes(exportDir, files.fileHashes);
  }
  if (command !== 'reconcile') {
    await publishArchivedOta({
      exportDir,
      platform,
      bundleSha256: files.bundleSha256,
      runtimeVersion,
      branch,
      commitHash,
      message: `${platform} release maintenance`,
      manifestUrl,
      token: env.EOO_TOKEN!,
      fetchImpl: deps.fetchImpl,
    });
  }
  const updateId = await verifyLive(target, files, branch, deps);
  if (existingId && existingId !== updateId) {
    throw new Error('Live update changed during release recovery.');
  }
  const publication = {
    commitHash,
    platform,
    runtimeVersion,
    branch,
    updateId,
    receiptSha256,
    bundleSha256: files.bundleSha256,
    debugIds: files.debugIds,
    fileHashes: files.fileHashes,
    mapsAccepted: !preview,
  };
  writeFileSync(join(target.bundleDir, preview ? 'preview.json' : 'publication.json'), JSON.stringify(publication), {
    flag: 'wx',
  });
  emit('update_id', updateId);
  if (preview) {
    const entry = { runtimeVersion, bundleSha256: files.bundleSha256, updateId };
    emit('boot_receipt', JSON.stringify({ commitHash, platforms: { [platform]: entry } }));
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  runReleaseBundle(process.argv[2] ?? '', process.env).catch((error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  });
}
