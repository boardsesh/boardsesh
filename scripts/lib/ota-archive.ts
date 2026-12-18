import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  buildSourcemapUpload,
  buildUploadFiles,
  finalizeUpload,
  object,
  parseUploadLease,
  requestUploadLease,
  requireSuccess,
  sleep,
  string,
  UPDATE_ID,
  uploadLeaseFiles,
  uploadServerBase,
  validateExport,
  type OtaPlatform,
  type PublishTarget,
} from './ota-publish-protocol.ts';
import { SELF_HOSTED_PUBLISH_RETRY_DELAYS_MS } from './mobile-publish-retry.ts';
import {
  hashSourceMapExport,
  assertSourceMapExportHashes,
  validateSourceMapOutput,
  uploadMobileSourceMaps,
} from '../mobile-upload-sourcemaps.ts';

export interface StageReceipt {
  commitHash: string;
  message: string;
  platforms: Record<OtaPlatform, { runtimeVersion: string; bundleSha256: string; fileHashes?: Record<string, string> }>;
  baselineProductionUpdateIds: Record<OtaPlatform, string | null>;
}

const SHA256 = /^[0-9a-f]{64}$/i;
const COMMIT_SHA = /^[0-9a-f]{40}$/i;

export function parseStageReceipt(input: unknown): StageReceipt {
  const raw = object(input, 'Stage receipt');
  const commitHash = string(raw.commitHash, 'Stage commitHash');
  if (!COMMIT_SHA.test(commitHash)) {
    throw new Error('Stage commitHash must be a 40-character SHA.');
  }
  const message = string(raw.message, 'Stage message');
  const platforms = object(raw.platforms, 'Stage platforms');
  const parsedPlatforms = {} as StageReceipt['platforms'];
  for (const platform of ['ios', 'android'] as const) {
    const entry = object(platforms[platform], `Stage ${platform}`);
    const runtimeVersion = string(entry.runtimeVersion, `${platform} runtimeVersion`);
    const bundleSha256 = string(entry.bundleSha256, `${platform} bundleSha256`);
    if (!/^[0-9a-f]{40}$/i.test(runtimeVersion)) {
      throw new Error(`${platform} runtimeVersion must be a fingerprint SHA.`);
    }
    if (!SHA256.test(bundleSha256)) {
      throw new Error(`${platform} bundleSha256 must be a SHA-256 digest.`);
    }
    // Version-1 controller checkpoints predate complete export manifests. Keep
    // their receipt shape intact for monitoring and rollback; publication below
    // still requires verified file hashes before contacting the upload server.
    const fileHashes =
      entry.fileHashes === undefined
        ? undefined
        : object(entry.fileHashes, `${platform} complete export hash manifest`);
    if (
      fileHashes !== undefined &&
      (!Object.keys(fileHashes).length ||
        Object.values(fileHashes).some((hash) => typeof hash !== 'string' || !SHA256.test(hash)))
    ) {
      throw new Error(`${platform} complete export hash manifest is invalid.`);
    }
    parsedPlatforms[platform] = {
      runtimeVersion,
      bundleSha256,
      ...(fileHashes === undefined ? {} : { fileHashes: fileHashes as Record<string, string> }),
    };
  }
  const baseline = object(raw.baselineProductionUpdateIds, 'Stage baselineProductionUpdateIds');
  const baselineProductionUpdateIds = {} as StageReceipt['baselineProductionUpdateIds'];
  for (const platform of ['ios', 'android'] as const) {
    const updateId = baseline[platform];
    if (updateId !== null && (typeof updateId !== 'string' || !UPDATE_ID.test(updateId))) {
      throw new Error(`${platform} baseline production update ID must be a UUID-shaped ID or null.`);
    }
    baselineProductionUpdateIds[platform] = updateId;
  }
  return { commitHash, message, platforms: parsedPlatforms, baselineProductionUpdateIds };
}

/** Retries network publication using retained bytes; never runs another export. */
export async function publishArchivedOta(
  options: Parameters<typeof publishArchivedOtaOnce>[0],
  dependencies: {
    sleep?: (milliseconds: number) => Promise<void>;
    delaysMs?: readonly number[];
  } = {},
): Promise<'published' | 'no-change'> {
  const delays = dependencies.delaysMs ?? SELF_HOSTED_PUBLISH_RETRY_DELAYS_MS;
  for (let attempt = 0; ; attempt++) {
    try {
      return await publishArchivedOtaOnce(options);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const transient = /failed \((?:429|5\d\d)\)/.test(message) || /fetch failed|ECONNRESET|ETIMEDOUT/.test(message);
      if (!transient || attempt >= delays.length) {
        throw error;
      }
      console.warn(`[ota-publish] ${options.platform}: transient publication failure; retrying retained export.`);
      await (dependencies.sleep ?? sleep)(delays[attempt]);
    }
  }
}

/** Publish an already validated export. Callers must upload its maps before invoking this. */
async function publishArchivedOtaOnce(options: {
  exportDir: string;
  platform: OtaPlatform;
  bundleSha256: string;
  runtimeVersion: string;
  branch: string;
  commitHash: string;
  message: string;
  manifestUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
}): Promise<'published' | 'no-change'> {
  if (!options.token || !options.runtimeVersion || !COMMIT_SHA.test(options.commitHash)) {
    throw new Error('Publication requires a token, runtime version and commit SHA.');
  }
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._/-]*$/.test(options.branch)) {
    throw new Error('Invalid OTA branch.');
  }
  const archive = validateExport(options.exportDir, options.platform, options.bundleSha256);
  const base = uploadServerBase(options.manifestUrl);
  const fetchImpl = options.fetchImpl ?? fetch;
  const target: PublishTarget = { base, appId: archive.appId, branch: options.branch, token: options.token, fetchImpl };
  const response = await requestUploadLease(target, {
    runtimeVersion: options.runtimeVersion,
    platform: options.platform,
    commitHash: options.commitHash,
    publishGroup: randomUUID(),
    rolloutPercentage: null,
    files: buildUploadFiles(archive),
    sourcemap: buildSourcemapUpload(archive),
    message: options.message,
  });
  if (response.status === 406) {
    await response.body?.cancel();
    return 'no-change';
  }
  await requireSuccess(response, `${options.platform} upload request`);
  const lease = parseUploadLease((await response.json()) as unknown, archive.files, base, archive.appId);
  let lastUploadStart = 0;
  await uploadLeaseFiles(lease, archive, target, async () => {
    const remaining = lastUploadStart + 200 - Date.now();
    if (remaining > 0) {
      await sleep(remaining);
    }
    lastUploadStart = Date.now();
  });
  const finalized = await finalizeUpload(target, {
    platform: options.platform,
    updateId: lease.updateId,
    runtimeVersion: options.runtimeVersion,
  });
  if (finalized.status !== 406) {
    await requireSuccess(finalized, `${options.platform} finalize`);
  }
  return 'published';
}

/** Replace the complete platform archive. Copying over the previous export
 * would retain obsolete bundles and maps that fail the retry manifest check. */
export function retainOtaExport(options: {
  mobileDir: string;
  outputDir: string;
  platform: OtaPlatform;
  receipt: { fileHashes: Record<string, string> } & Record<string, unknown>;
}): { receiptPath: string; exportDir: string } {
  const { mobileDir, outputDir, platform, receipt } = options;
  const root = join(mobileDir, 'diagnostic-artifacts');
  mkdirSync(root, { recursive: true });
  const destination = join(root, platform);
  const staging = mkdtempSync(join(root, '.replacing-' + platform + '-'));
  const candidate = join(staging, 'candidate');
  const previous = join(staging, 'previous');
  try {
    mkdirSync(candidate);
    cpSync(outputDir, join(candidate, 'export'), { recursive: true });
    assertSourceMapExportHashes(join(candidate, 'export'), receipt.fileHashes);
    writeFileSync(join(candidate, 'receipt.json'), JSON.stringify(receipt, null, 2));
    if (existsSync(destination)) {
      renameSync(destination, previous);
    }
    try {
      renameSync(candidate, destination);
    } catch (error) {
      if (existsSync(previous)) {
        renameSync(previous, destination);
      }
      throw error;
    }
    if (existsSync(previous)) {
      rmSync(previous, { recursive: true });
    }
  } finally {
    // Preserve the last known-good archive if the rollback itself failed.
    if (!existsSync(previous)) {
      rmSync(staging, { recursive: true, force: true });
    }
  }
  return { receiptPath: join(destination, 'receipt.json'), exportDir: join(destination, 'export') };
}

export async function exportAndPublishOta(options: {
  mobileDir: string;
  environment: NodeJS.ProcessEnv;
  platform: OtaPlatform;
  runtimeVersion: string;
  branch: string;
  commitHash: string;
  message: string;
  manifestUrl: string;
  token: string;
}): Promise<'published' | 'no-change'> {
  const { mobileDir, environment, platform, runtimeVersion, branch, commitHash, message, manifestUrl, token } = options;
  const outputDir = exportWithSourceMaps(mobileDir, platform, environment);
  const config = execFileSync('vp', ['exec', 'expo', 'config', '--type', 'public', '--json'], {
    cwd: mobileDir,
    env: environment,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
  writeFileSync(join(outputDir, 'expoConfig.json'), config);

  const artifacts = validateSourceMapOutput(mobileDir, outputDir, platform);
  const bundleSha256 = createHash('sha256').update(readFileSync(artifacts[0].bundlePath)).digest('hex');
  const receipt = {
    commitHash,
    platform,
    runtimeVersion,
    branch,
    message,
    bundleSha256,
    fileHashes: hashSourceMapExport(outputDir),
    debugIds: artifacts.map((artifact) => artifact.debugId),
    mapsAccepted: false,
  };
  const { receiptPath, exportDir } = retainOtaExport({ mobileDir, outputDir, platform, receipt });
  uploadMobileSourceMaps({ platform, mobileDir, outputDir: exportDir, environment });
  assertSourceMapExportHashes(exportDir, receipt.fileHashes);
  writeFileSync(receiptPath, JSON.stringify({ ...receipt, mapsAccepted: true }, null, 2));
  return publishArchivedOta({
    exportDir,
    platform,
    bundleSha256,
    runtimeVersion,
    branch,
    commitHash,
    message,
    manifestUrl,
    token,
  });
}

function exportWithSourceMaps(mobileDir: string, platform: OtaPlatform, environment: NodeJS.ProcessEnv): string {
  const outputDir = join(mobileDir, 'dist');
  const exported = spawnSync(
    'vp',
    ['exec', 'expo', 'export', '--platform', platform, '--output-dir', outputDir, '--dump-sourcemap'],
    { cwd: mobileDir, env: environment, stdio: 'inherit' },
  );
  if (exported.status !== 0) {
    throw new Error(`${platform} Expo export failed.`);
  }
  return outputDir;
}

/** EAS consumes the same dist directory whose maps just finished processing. */
export function publishEasExports(
  mobileDir: string,
  platforms: readonly OtaPlatform[],
  buildArgs: (target: OtaPlatform) => string[],
): number {
  for (const platform of platforms) {
    const outputDir = exportWithSourceMaps(mobileDir, platform, process.env);
    uploadMobileSourceMaps({ platform, mobileDir, outputDir });
    const result = spawnSync('vp', ['dlx', ...buildArgs(platform)], { cwd: mobileDir, stdio: 'inherit' });
    if (result.status !== 0) {
      return result.status ?? 1;
    }
  }
  return 0;
}
