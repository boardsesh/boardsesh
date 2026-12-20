/// <reference types="node" />

/**
 * Uploads source maps from one self-hosted Expo OTA export to Sentry.
 *
 * `@sentry/react-native`'s official Expo uploader intentionally skips incomplete
 * bundle/map groups and still exits zero. That is convenient interactively but
 * unsafe for a production OTA gate, so this wrapper validates the complete Expo
 * artifact first and only then invokes the pinned installed uploader.
 */

import {
  isJsonObject,
  assertSourceMapExportHashes,
  parseJsonObject,
  existingPathWithin,
  stageValidatedArtifacts,
  validateSourceMapOutput,
  type MobilePlatform,
  type ValidatedSourceMapArtifact,
} from './lib/mobile-sourcemap-artifacts.ts';
export {
  validateSourceMapOutput,
  hashSourceMapExport,
  assertSourceMapExportHashes,
  type MobilePlatform,
  type ValidatedSourceMapArtifact,
} from './lib/mobile-sourcemap-artifacts.ts';
import { execFileSync, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_MOBILE_DIR = resolve(REPO_ROOT, 'packages', 'mobile');
// Audit the official Expo uploader's pairing and Debug ID contract before adding
// a version. Main and frozen release anchors must keep their own installed SDK.
// The audited 8.37 delegated uploader preserves bundle.map pairing,
// debugId -> debug_id, Hermes Debug ID references, and nonzero CLI exits.
const SUPPORTED_SENTRY_REACT_NATIVE_VERSIONS = ['7.11.0', '8.24.0', '8.28.0', '8.32.0', '8.33.0', '8.35.0', '8.37.0'];
type SpawnUploader = (
  executable: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; stdio: 'inherit'; timeout: number; killSignal: 'SIGTERM' },
) => { status: number | null; error?: Error };

export interface UploadSourceMapsOptions {
  platform: MobilePlatform;
  mobileDir?: string;
  outputDir?: string;
  environment?: NodeJS.ProcessEnv;
}

export interface UploadSourceMapsDependencies {
  resolveUploader?: (mobileDir: string) => string;
  spawnUploader?: SpawnUploader;
  resolveCli?: (mobileDir: string) => string;
  /** Waits before each retry of a nonzero uploader exit. Defaults to SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS. */
  retryDelaysMs?: readonly number[];
  sleepSync?: (milliseconds: number) => void;
  attemptTimeoutMs?: number;
}

/**
 * Sentry answered 504 mid-upload on two production deploys 15 minutes apart
 * (runs 41466306839 and 41468592705, 2026-11-02), which left those OTAs without
 * symbolicated stacks and turned the deploy red. Uploads are keyed by Debug ID,
 * so sending the same bundle again is safe.
 */
export const SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS = [15_000, 45_000] as const;

/**
 * Those two failing attempts ran 9m51s and 8m46s before the 504, while healthy
 * uploads took 5 s to 4m46s across the surrounding deploys. Cutting an attempt
 * at 8 minutes leaves room to retry: three attempts plus both waits come to
 * 25 minutes, inside the upload steps' 30-minute ceiling.
 */
export const SOURCE_MAP_UPLOAD_ATTEMPT_TIMEOUT_MS = 8 * 60_000;

function blockFor(milliseconds: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

export function resolveInstalledSentryUploader(mobileDirInput: string): string {
  const requestedMobileDir = resolve(mobileDirInput);
  if (!existsSync(requestedMobileDir) || !statSync(requestedMobileDir).isDirectory()) {
    throw new Error(`Mobile directory does not exist or is not a directory: ${requestedMobileDir}`);
  }
  const mobileDir = realpathSync(requestedMobileDir);
  const requireFromMobile = createRequire(join(mobileDir, 'package.json'));
  let sentryPackageJsonPath: string;
  try {
    sentryPackageJsonPath = requireFromMobile.resolve('@sentry/react-native/package.json');
  } catch {
    throw new Error(
      `Could not resolve installed @sentry/react-native from ${mobileDir}. Run the workspace install first.`,
    );
  }
  const sentryPackage = parseJsonObject(sentryPackageJsonPath, '@sentry/react-native package.json');
  if (
    typeof sentryPackage.version !== 'string' ||
    !SUPPORTED_SENTRY_REACT_NATIVE_VERSIONS.includes(sentryPackage.version)
  ) {
    throw new Error(
      `Unsupported @sentry/react-native version ${String(sentryPackage.version)}; audited versions: ${SUPPORTED_SENTRY_REACT_NATIVE_VERSIONS.join(', ')}.`,
    );
  }
  const packageRoot = realpathSync(dirname(sentryPackageJsonPath));
  const uploaderPath = join(packageRoot, 'scripts', 'expo-upload-sourcemaps.js');
  if (!existsSync(uploaderPath) || !statSync(uploaderPath).isFile()) {
    throw new Error(`Official Sentry Expo source-map uploader is missing: ${uploaderPath}`);
  }
  // The audited 8.x SDKs keep the entrypoint but delegate to a separate package. Check it
  // from the SDK's dependency graph, including pnpm's isolated linker, before
  // letting a workflow publish an OTA whose maps cannot be uploaded.
  if (
    sentryPackage.version === '8.24.0' ||
    sentryPackage.version === '8.28.0' ||
    sentryPackage.version === '8.32.0' ||
    sentryPackage.version === '8.33.0' ||
    sentryPackage.version === '8.35.0' ||
    sentryPackage.version === '8.37.0'
  ) {
    const requireFromSentry = createRequire(sentryPackageJsonPath);
    try {
      const delegatedUploaderPath = requireFromSentry.resolve('@sentry/expo-upload-sourcemaps/cli.js');
      if (!statSync(delegatedUploaderPath).isFile()) {
        throw new Error('Delegated uploader is not a file.');
      }
    } catch (error) {
      if (isJsonObject(error) && (error.code === 'MODULE_NOT_FOUND' || error.code === 'ENOENT')) {
        throw new Error(
          'Official Sentry Expo source-map uploader dependency @sentry/expo-upload-sourcemaps is missing.',
        );
      }
      throw error;
    }
  }
  return existingPathWithin(packageRoot, uploaderPath, 'Official Sentry uploader');
}

function resolveUploadCli(mobileDir: string): string {
  const requireFromMobile = createRequire(join(mobileDir, 'package.json'));
  const cliExport = requireFromMobile('@sentry/cli') as {
    getPath?: () => string;
    SentryCli?: { getPath?: () => string };
  };
  const getPath = cliExport.getPath ?? cliExport.SentryCli?.getPath;
  if (!getPath) {
    throw new Error('Installed Sentry CLI has no binary resolver.');
  }
  return getPath();
}

/** Shared by the OTA source-map upload and the iOS dSYM upload (mobile-upload-dsyms.ts). */
export function createSentryUploadEnvironment(environment: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const authToken = environment.SENTRY_AUTH_TOKEN?.trim();
  if (!authToken) {
    throw new Error('SENTRY_AUTH_TOKEN is required to upload to Sentry.');
  }
  const uploaderEnvironment: NodeJS.ProcessEnv = {
    ...environment,
    SENTRY_AUTH_TOKEN: authToken,
    SENTRY_ORG: 'boardsesh',
    SENTRY_PROJECT: 'boardsesh',
    SENTRY_URL: 'https://sentry.io/',
  };
  delete uploaderEnvironment.SENTRY_RELEASE;
  delete uploaderEnvironment.SENTRY_DIST;
  delete uploaderEnvironment.SENTRY_CLI_EXECUTABLE;
  return uploaderEnvironment;
}

export function uploadMobileSourceMaps(
  options: UploadSourceMapsOptions,
  dependencies: UploadSourceMapsDependencies = {},
): ValidatedSourceMapArtifact[] {
  const mobileDir = resolve(options.mobileDir ?? DEFAULT_MOBILE_DIR);
  const outputDir = resolve(options.outputDir ?? join(mobileDir, 'dist'));
  const uploaderEnvironment = createSentryUploadEnvironment(options.environment ?? process.env);
  const validatedArtifacts = validateSourceMapOutput(mobileDir, outputDir, options.platform);
  (dependencies.resolveUploader ?? resolveInstalledSentryUploader)(mobileDir);
  const cliPath = (dependencies.resolveCli ?? resolveUploadCli)(mobileDir);
  const temporaryRoot = mkdtempSync(join(tmpdir(), 'boardsesh-sentry-upload-'));
  const temporaryWorkingDirectory = join(temporaryRoot, 'cwd');
  const stagingDirectory = join(temporaryRoot, 'artifacts');

  console.log(
    `[mobile:upload-sourcemaps] Uploading ${validatedArtifacts.length} ${options.platform} bundle/map pair(s) by Debug ID.`,
  );
  try {
    mkdirSync(temporaryWorkingDirectory);
    mkdirSync(stagingDirectory);
    stageValidatedArtifacts(validatedArtifacts, stagingDirectory);
    const spawnUploader: SpawnUploader =
      dependencies.spawnUploader ?? ((executable, args, spawnOptions) => spawnSync(executable, args, spawnOptions));
    // The pinned official uploader defines our grouping contract but cannot
    // wait for server processing. Invoke the same validated groups with the CLI
    // directly so accepted-but-unprocessable artifacts cannot pass publication.
    for (const artifact of validatedArtifacts) {
      const bundlePath = join(stagingDirectory, artifact.relativeBundlePath);
      const sourceMapPath = join(stagingDirectory, artifact.relativeSourceMapPath);
      const sourceMap = parseJsonObject(sourceMapPath, 'Staged source map');
      sourceMap.debug_id = artifact.debugId;
      writeFileSync(sourceMapPath, JSON.stringify(sourceMap));
      const retryDelaysMs = dependencies.retryDelaysMs ?? SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS;
      const sleepSync = dependencies.sleepSync ?? blockFor;
      const attemptTimeoutMs = dependencies.attemptTimeoutMs ?? SOURCE_MAP_UPLOAD_ATTEMPT_TIMEOUT_MS;
      for (let attempt = 0; ; attempt += 1) {
        const uploadResult = spawnUploader(
          cliPath,
          [
            'sourcemaps',
            'upload',
            '--wait',
            '--strict',
            ...(bundlePath.endsWith('.hbc') ? ['--debug-id-reference'] : []),
            bundlePath,
            sourceMapPath,
          ],
          {
            cwd: temporaryWorkingDirectory,
            env: uploaderEnvironment,
            stdio: 'inherit',
            timeout: attemptTimeoutMs,
            killSignal: 'SIGTERM',
          },
        );
        const timedOut = (uploadResult.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
        if (uploadResult.error && !timedOut) {
          throw new Error(`Could not start the Sentry CLI uploader: ${uploadResult.error.message}`);
        }
        if (uploadResult.status === 0 && !timedOut) {
          break;
        }
        const outcome = timedOut
          ? `timed out after ${attemptTimeoutMs / 60_000} minutes`
          : `failed with exit code ${uploadResult.status ?? 'unknown'}`;
        if (attempt >= retryDelaysMs.length) {
          throw new Error(`Sentry CLI uploader ${outcome}.`);
        }
        const delayMs = retryDelaysMs[attempt]!;
        console.warn(
          `[mobile:upload-sourcemaps] Uploader ${outcome} on attempt ${attempt + 1} of ${retryDelaysMs.length + 1}; retrying in ${delayMs / 1000}s.`,
        );
        sleepSync(delayMs);
      }
    }
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
  console.log(`[mobile:upload-sourcemaps] Uploaded ${options.platform} OTA source maps successfully.`);
  return validatedArtifacts;
}

export function parseUploadArgs(args: string[]): MobilePlatform {
  let platform: string | null = null;
  for (let index = 0; index < args.length; index++) {
    const argument = args[index];
    if (argument === '--') {
      continue;
    }
    if (argument === '--platform' || argument === '-p') {
      platform = args[++index] ?? null;
      continue;
    }
    if (argument.startsWith('--platform=')) {
      platform = argument.slice('--platform='.length);
      continue;
    }
    throw new Error(`Unknown argument: ${argument}`);
  }
  if (platform !== 'ios' && platform !== 'android') {
    throw new Error('--platform is required and must be either ios or android.');
  }
  return platform;
}

/** Check the receipt offline before the next platform replaces dist. */
export function verifySourceMapReceipt(
  mobileDir: string,
  platform: MobilePlatform,
  branch: string,
  commitHash: string,
): void {
  const retained = join(mobileDir, 'diagnostic-artifacts', platform);
  const receipt = parseJsonObject(join(retained, 'receipt.json'), 'Publication receipt');
  if (receipt.platform !== platform || receipt.branch !== branch || receipt.commitHash !== commitHash) {
    throw new Error('The source map receipt belongs to a different publication.');
  }
  if (receipt.mapsAccepted !== true) {
    throw new Error('The receipt does not confirm Sentry acceptance.');
  }
  // The publisher used the retained bytes. The staging workflow copies dist.
  assertSourceMapExportHashes(join(retained, 'export'), receipt.fileHashes);
  assertSourceMapExportHashes(join(mobileDir, 'dist'), receipt.fileHashes);
}

function isMainModule(): boolean {
  const entryPath = process.argv[1];
  return Boolean(entryPath) && resolve(entryPath) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  try {
    const args = process.argv.slice(2);
    if (args[0] === '--verify-receipt') {
      const commitHash = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: REPO_ROOT, encoding: 'utf8' }).trim();
      verifySourceMapReceipt(DEFAULT_MOBILE_DIR, parseUploadArgs(args.slice(2)), args[1], commitHash);
    } else {
      uploadMobileSourceMaps({ platform: parseUploadArgs(args) });
    }
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.error(`[mobile:upload-sourcemaps] ${reason}`);
    process.exitCode = 1;
  }
}
