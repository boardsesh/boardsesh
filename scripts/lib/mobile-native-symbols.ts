/// <reference types="node" />
import { spawnSync } from 'node:child_process';

/**
 * Bound the upload. This step gates the TestFlight export, so a sentry-cli that
 * hangs on a network stall would otherwise hold the release until the job's own
 * 60-minute timeout. Ten minutes is far longer than the ~1.4s the real upload
 * takes (run 30781376709) while still leaving room for a slow-but-alive run.
 */
const UPLOAD_TIMEOUT_MS = 10 * 60 * 1000;
/** Node's 1 MB default would kill a healthy upload whose listing grew past it. */
const UPLOAD_MAX_BUFFER_BYTES = 32 * 1024 * 1024;

export type SpawnSentryCli = (
  executable: string,
  args: string[],
  options: { cwd: string; env: NodeJS.ProcessEnv; encoding: 'utf8'; timeout: number; maxBuffer: number },
) => { status: number | null; stdout?: string; stderr?: string; error?: Error };

export interface UploadSummary {
  /** `Found N debug information files` — everything sentry-cli discovered locally. */
  found: number;
  /** `Uploaded N missing debug information files` — the subset Sentry did not already have. */
  uploaded: number;
  /** How many of the uploaded entries were real dSYMs (`arm64 debug companion`). */
  debugCompanions: number;
}

/**
 * Read the counts out of `sentry-cli debug-files upload` output.
 *
 * `debug companion` is the line an actual dSYM produces; `executable` is the
 * stripped binary that #4202 was uploading instead. Note that a re-run against
 * an archive Sentry already has legitimately reports zero of both — the command
 * only lists what it newly uploaded — so this is reported, not asserted.
 */
export function parseUploadSummary(output: string): UploadSummary {
  const foundMatch = output.match(/Found (\d+) debug information file/);
  const uploadedMatch = output.match(/Uploaded (\d+) missing debug information file/);
  return {
    found: foundMatch ? Number(foundMatch[1]) : 0,
    uploaded: uploadedMatch ? Number(uploadedMatch[1]) : 0,
    debugCompanions: (output.match(/debug companion\)/g) ?? []).length,
  };
}

interface NativeSymbolUpload {
  executablePath: string;
  mobileDir: string;
  environment: NodeJS.ProcessEnv;
  directory: string;
  expectedIds: readonly string[];
  spawnSentryCli?: SpawnSentryCli;
}

// CLI 3.8.2 checks --require-all against *new* uploads, excluding files
// already stored by Sentry. Filter by a single ID per invocation instead.
// A positive local match plus a successful --wait covers both cases, and a
// duplicate file cannot mask a different missing ID. Share one time budget.
export function uploadNativeSymbols(options: NativeSymbolUpload): UploadSummary {
  const { executablePath, mobileDir, environment, directory, expectedIds } = options;
  if (!expectedIds.length) {
    throw new Error('No owned debug IDs to upload.');
  }
  const spawnSentryCli: SpawnSentryCli =
    options.spawnSentryCli ?? ((executable, args, spawnOptions) => spawnSync(executable, args, spawnOptions));
  const totals = { found: 0, uploaded: 0, debugCompanions: 0 };
  const deadline = Date.now() + UPLOAD_TIMEOUT_MS;
  for (const debugId of new Set(expectedIds)) {
    const timeout = deadline - Date.now();
    if (timeout <= 0) {
      throw new Error('sentry-cli exceeded the native symbol upload deadline.');
    }
    const uploadResult = spawnSentryCli(
      executablePath,
      ['debug-files', 'upload', '--wait', '--id', debugId, directory],
      { cwd: mobileDir, env: environment, encoding: 'utf8', timeout, maxBuffer: UPLOAD_MAX_BUFFER_BYTES },
    );
    if (uploadResult.error) {
      const { code } = uploadResult.error as NodeJS.ErrnoException;
      throw new Error(
        code === 'ETIMEDOUT'
          ? `sentry-cli did not finish within ${UPLOAD_TIMEOUT_MS / 60_000} minutes and was killed: ${uploadResult.error.message}`
          : `Could not run sentry-cli: ${uploadResult.error.message}`,
      );
    }
    // Echo stderr on stderr (and first) so a failure is the thing you see in the
    // CI log, not something buried under the upload listing.
    if (uploadResult.stderr) {
      console.error(uploadResult.stderr.trimEnd());
    }
    if (uploadResult.stdout) {
      console.log(uploadResult.stdout.trimEnd());
    }
    const output = `${uploadResult.stdout ?? ''}${uploadResult.stderr ?? ''}`;
    if (uploadResult.status !== 0) {
      throw new Error(`sentry-cli debug-files upload failed with exit code ${uploadResult.status ?? 'unknown'}.`);
    }

    const summary = parseUploadSummary(output);
    if (summary.found < 1) {
      throw new Error(`sentry-cli found no debug information files for ${debugId} in ${directory}.`);
    }
    totals.found += summary.found;
    totals.uploaded += summary.uploaded;
    totals.debugCompanions += summary.debugCompanions;
  }
  return totals;
}
