/// <reference types="node" />

/**
 * The stored App Store screenshot baseline: one zip per (locale, device) shard,
 * kept as assets on a rolling GitHub prerelease tagged `screenshots-baseline`.
 *
 * Captured screenshots are deliberately NOT committed (see .gitignore and
 * issue #2905) — they are 60+ large PNGs that change on every render tweak. But
 * the probe gate in mobile-screenshots-ios.yml needs last-known-good pixels to
 * compare a fresh capture against, and mobile-store-draft.yml needs the whole
 * set to attach to a newly created App Store version. A prerelease gives both a
 * durable, cheap home outside git history. The repo's tag ruleset covers only
 * `build-*`, `fingerprint-*` and `release/*`, so the plain `GITHUB_TOKEN` with
 * `contents: write` can create and update this one.
 *
 * Usage:
 *   vp run screenshot:baseline -- pack    --platform ios --tree <dir> --out <dir> \
 *                                         --commit <sha> --run-id <id>
 *   vp run screenshot:baseline -- publish --platform ios --tree <dir> \
 *                                         --commit <sha> --run-id <id>
 *   vp run screenshot:baseline -- fetch   --platform ios --asset <name> --out <dir>
 *   vp run screenshot:baseline -- fetch   --platform ios --all --out <dir>
 *
 * `pack` refuses an incomplete tree, so a run that lost a shard can never
 * overwrite a good baseline with a partial one. `publish` uploads the manifest
 * LAST, so a reader that sees `ios-manifest.json` is guaranteed to see every zip
 * it describes; on every publish (first or repeat) it also (re)writes the
 * release notes to name the current source commit and run, so the release body
 * never goes stale after the first-ever publish. `fetch` exits 0 when the
 * release or the asset does not exist yet (first run, or a pruned asset) and
 * reports that through `found=false`.
 *
 * Shelling out goes through an injectable CommandRunner so the unit tests never
 * touch `gh`, `zip` or the network.
 */

import { createHash } from 'node:crypto';
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { EXPECTED_APP_STORE_DEVICE_SLUGS, EXPECTED_APP_STORE_LOCALES } from './assert-screenshot-dimensions';

import {
  PRESENTATION_VERSION,
  PRESENTATION_MANIFEST,
  STORE_CAPTION_LOCALES,
  readPresentationManifest,
  rawSizeForPresentedScreenshot,
  type PresentedScreenshot,
} from './lib/screenshot-presentation';

const LOG = '[screenshot:baseline]';

/** The single rolling prerelease every baseline asset hangs off. */
export const BASELINE_TAG = 'screenshots-baseline';
export const BASELINE_TITLE = 'Screenshot baseline';

export type BaselinePlatform = 'ios';

export interface CommandResult {
  status: number;
  stdout: string;
  stderr: string;
}

export interface CommandRunner {
  run(command: string, args: readonly string[], options?: { cwd?: string }): CommandResult;
}

export const systemCommandRunner: CommandRunner = {
  run(command, args, options) {
    const result = spawnSync(command, [...args], { cwd: options?.cwd, encoding: 'utf8' });
    if (result.error) {
      return { status: 127, stdout: '', stderr: result.error.message };
    }
    return { status: result.status ?? 1, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
  },
};

/** `<locale>/<device-slug>/<file>.png` grouped by locale then device. */
export type ScreenshotShardTree = Record<string, Record<string, string[]>>;

export interface BaselineManifest {
  /** Missing on legacy raw baselines, which fetch deliberately refuses. */
  presentationVersion?: number;
  /** Original capture sizes and hashes, keyed by the same paths as files. */
  captures?: Record<string, PresentedScreenshot>;
  platform: BaselinePlatform;
  commit: string;
  runId: string;
  capturedAt: string;
  /** `<locale>/<slug>/<file>.png` -> sha256 of the file's bytes. */
  files: Record<string, string>;
}

/** Asset name for one shard, e.g. `ios-en-US-iphone-16-pro-max.zip`. */
export function assetNameFor(platform: BaselinePlatform, locale: string, deviceSlug: string): string {
  return `${platform}-${locale}-${deviceSlug}.zip`;
}

export function manifestNameFor(platform: BaselinePlatform): string {
  return `${platform}-manifest.json`;
}

/**
 * Inverse of assetNameFor. Both halves can contain dashes (`en-US`,
 * `iphone-16-pro-max`), so match against the known combinations instead of
 * splitting on a separator.
 */
export function parseAssetName(
  platform: BaselinePlatform,
  assetName: string,
): { locale: string; deviceSlug: string } | null {
  for (const locale of EXPECTED_APP_STORE_LOCALES) {
    for (const deviceSlug of EXPECTED_APP_STORE_DEVICE_SLUGS) {
      if (assetNameFor(platform, locale, deviceSlug) === assetName) {
        return { locale, deviceSlug };
      }
    }
  }
  return null;
}

/**
 * Refuse a tree that is short a locale, a device folder or a PNG — or that
 * carries one outside the expected set. A baseline is only useful if it is
 * EXACTLY the whole store set: a missing shard would make the next probe
 * compare against a hole (or make the store-draft attach step upload an
 * incomplete listing), and an unrecognised locale or device directory is
 * either a typo'd capture or a stale slug nobody is reading — fail closed
 * instead of silently packing (or skipping) it.
 */
export function assertCompleteTree(tree: ScreenshotShardTree): void {
  const problems: string[] = [];
  for (const locale of Object.keys(tree)) {
    if (!(EXPECTED_APP_STORE_LOCALES as readonly string[]).includes(locale)) {
      problems.push(`unknown locale directory ${locale}`);
    }
  }
  for (const locale of EXPECTED_APP_STORE_LOCALES) {
    const devices = tree[locale];
    if (!devices) {
      problems.push(`missing locale directory ${locale}`);
      continue;
    }
    for (const deviceSlug of Object.keys(devices)) {
      if (!(EXPECTED_APP_STORE_DEVICE_SLUGS as readonly string[]).includes(deviceSlug)) {
        problems.push(`unknown device directory ${locale}/${deviceSlug}`);
      }
    }
    for (const deviceSlug of EXPECTED_APP_STORE_DEVICE_SLUGS) {
      const files = devices[deviceSlug];
      if (!files) {
        problems.push(`missing device directory ${locale}/${deviceSlug}`);
        continue;
      }
      if (files.length === 0) {
        problems.push(`no PNGs in ${locale}/${deviceSlug}`);
      }
    }
  }
  if (problems.length > 0) {
    throw new Error(`incomplete screenshot tree: ${problems.join('; ')}`);
  }
}

export interface BuildManifestOptions {
  platform: BaselinePlatform;
  commit: string;
  runId: string;
  capturedAt: string;
  files: ReadonlyArray<{ relativePath: string; sha256: string }>;
}

/** Pure: the manifest object written alongside the shard zips. */
export function buildManifest(options: BuildManifestOptions): BaselineManifest {
  const files: Record<string, string> = {};
  for (const { relativePath, sha256 } of [...options.files].sort((first, second) =>
    first.relativePath.localeCompare(second.relativePath),
  )) {
    files[relativePath] = sha256;
  }
  return {
    platform: options.platform,
    commit: options.commit,
    runId: options.runId,
    capturedAt: options.capturedAt,
    files,
  };
}

/** Read `<tree>/<locale>/<slug>/*.png` into the shape assertCompleteTree checks. */
export function readShardTree(treeDir: string): ScreenshotShardTree {
  const tree: ScreenshotShardTree = {};
  if (!existsSync(treeDir) || !statSync(treeDir).isDirectory()) {
    return tree;
  }
  for (const localeEntry of readdirSync(treeDir, { withFileTypes: true })) {
    if (!localeEntry.isDirectory()) {
      continue;
    }
    const devices: Record<string, string[]> = {};
    const localeDir = join(treeDir, localeEntry.name);
    for (const deviceEntry of readdirSync(localeDir, { withFileTypes: true })) {
      if (!deviceEntry.isDirectory()) {
        continue;
      }
      devices[deviceEntry.name] = readdirSync(join(localeDir, deviceEntry.name))
        .filter((name) => name.toLowerCase().endsWith('.png'))
        .sort();
    }
    tree[localeEntry.name] = devices;
  }
  return tree;
}

function sha256Of(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function runOrThrow(runner: CommandRunner, command: string, args: readonly string[]): CommandResult {
  const result = runner.run(command, args);
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} failed (exit ${result.status}): ${result.stderr.trim()}`);
  }
  return result;
}

/**
 * Info-ZIP's `unzip` exits 1 for "one or more warnings were given, but
 * processing completed successfully" — e.g. after it silently strips a `../`
 * path-traversal component from an entry name. That is not a failure, so only
 * exit codes other than 0 and 1 are treated as one here.
 */
function runUnzip(runner: CommandRunner, args: readonly string[]): CommandResult {
  const result = runner.run('unzip', args);
  if (result.status === 0) {
    return result;
  }
  if (result.status === 1) {
    console.warn(`${LOG} unzip warned (exit 1) for ${args.join(' ')}: ${result.stderr.trim()}`);
    return result;
  }
  throw new Error(`unzip ${args.join(' ')} failed (exit ${result.status}): ${result.stderr.trim()}`);
}

export interface ShardVerification {
  ok: boolean;
  problems: string[];
}

/**
 * Pure: compare a shard's actually-extracted file hashes against what the
 * manifest recorded for `<locale>/<deviceSlug>/<name>`, in BOTH directions. No
 * I/O here — `shardDir` is only used to build a readable path in each problem
 * message. A file the manifest never listed, a file whose bytes changed, and a
 * file the manifest promised but that never landed (a truncated zip, or one
 * that silently lost a PNG) are all reported the same way: fetchBaseline
 * treats any of them as a baseline it cannot trust.
 */
export function verifyShardAgainstManifest(
  manifest: BaselineManifest,
  shardDir: string,
  locale: string,
  deviceSlug: string,
  sha256ByFile: Readonly<Record<string, string>>,
): ShardVerification {
  const problems: string[] = [];
  const prefix = `${locale}/${deviceSlug}/`;
  const expectedNames = new Set(
    Object.keys(manifest.files)
      .filter((relativePath) => relativePath.startsWith(prefix))
      .map((relativePath) => relativePath.slice(prefix.length)),
  );

  for (const [name, actualSha256] of Object.entries(sha256ByFile)) {
    const relativePath = `${prefix}${name}`;
    const expectedSha256 = manifest.files[relativePath];
    const filePath = join(shardDir, name);
    if (expectedSha256 === undefined) {
      problems.push(`${filePath} is not listed in the manifest (${relativePath})`);
    } else if (expectedSha256 !== actualSha256) {
      problems.push(`${filePath} does not match the manifest (expected ${expectedSha256}, got ${actualSha256})`);
    }
  }

  // Reverse direction: something the manifest promised for this shard that
  // was never actually extracted.
  for (const name of expectedNames) {
    if (!(name in sha256ByFile)) {
      problems.push(`${join(shardDir, name)} is listed in the manifest (${prefix}${name}) but missing from the shard`);
    }
  }

  return { ok: problems.length === 0, problems };
}

export interface PackOptions {
  platform: BaselinePlatform;
  treeDir: string;
  outDir: string;
  commit: string;
  runId: string;
  capturedAt?: string;
  runner?: CommandRunner;
}

export interface PackResult {
  zipFiles: string[];
  manifestFile: string;
  manifest: BaselineManifest;
}

/**
 * One flat zip per shard (`zip -j` drops the directory prefix), so unzipping a
 * shard anywhere yields the bare `NN-name.png` files the compare step pairs on.
 * `-X` drops the extra file attributes that would otherwise make two zips of
 * identical pixels differ byte for byte.
 */
export function packBaseline(options: PackOptions): PackResult {
  const runner = options.runner ?? systemCommandRunner;
  const treeDir = resolve(options.treeDir);
  const outDir = resolve(options.outDir);
  const tree = readShardTree(treeDir);
  assertCompleteTree(tree);
  mkdirSync(outDir, { recursive: true });

  const zipFiles: string[] = [];
  const manifestFiles: Array<{ relativePath: string; sha256: string }> = [];
  const captures: Record<string, PresentedScreenshot> = {};
  for (const locale of EXPECTED_APP_STORE_LOCALES) {
    for (const deviceSlug of EXPECTED_APP_STORE_DEVICE_SLUGS) {
      const shardDir = join(treeDir, locale, deviceSlug);
      const pngNames = tree[locale][deviceSlug];
      const presentation = readPresentationManifest(shardDir);
      if (Object.keys(presentation.files).sort().join() !== [...pngNames].sort().join()) {
        throw new Error(`Presentation metadata does not cover ${shardDir}`);
      }
      for (const name of pngNames) {
        rawSizeForPresentedScreenshot(join(shardDir, name), presentation);
        captures[`${locale}/${deviceSlug}/${name}`] = presentation.files[name];
      }
      const zipFile = join(outDir, assetNameFor(options.platform, locale, deviceSlug));
      runOrThrow(runner, 'zip', ['-j', '-X', '-q', zipFile, ...pngNames.map((name) => join(shardDir, name))]);
      zipFiles.push(zipFile);
      for (const name of pngNames) {
        manifestFiles.push({
          relativePath: `${locale}/${deviceSlug}/${name}`,
          sha256: presentation.files[name].framedSha256,
        });
      }
    }
  }

  const manifest = buildManifest({
    platform: options.platform,
    commit: options.commit,
    runId: options.runId,
    capturedAt: options.capturedAt ?? new Date().toISOString(),
    files: manifestFiles,
  });
  manifest.presentationVersion = PRESENTATION_VERSION;
  manifest.captures = captures;
  const manifestFile = join(outDir, manifestNameFor(options.platform));
  writeFileSync(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
  return { zipFiles, manifestFile, manifest };
}

export interface PublishOptions extends Omit<PackOptions, 'outDir'> {
  outDir?: string;
}

export function publishBaseline(options: PublishOptions): PackResult {
  const runner = options.runner ?? systemCommandRunner;
  // Only clean up an outDir this function created itself — a caller that
  // passed its own `--out` owns that directory's lifecycle.
  const isTempOutDir = options.outDir === undefined;
  const outDir = options.outDir ?? mkdtempSync(join(tmpdir(), 'screenshot-baseline-'));

  try {
    const packed = packBaseline({ ...options, outDir, runner });

    const existing = runner.run('gh', ['release', 'view', BASELINE_TAG]);
    if (existing.status !== 0) {
      runOrThrow(runner, 'gh', [
        'release',
        'create',
        BASELINE_TAG,
        '--prerelease',
        '--title',
        BASELINE_TITLE,
        '--notes',
        baselineNotes(packed.manifest),
      ]);
    } else {
      // The release already exists: `gh release upload --clobber` below replaces
      // the assets, but never touches the notes, so without this the release body
      // would permanently show the commit/run from the very first publish. Edit
      // it every time so the notes always name the source commit and run that
      // most recently refreshed the baseline.
      runOrThrow(runner, 'gh', ['release', 'edit', BASELINE_TAG, '--notes', baselineNotes(packed.manifest)]);
    }

    // Zips first, manifest last: a reader that sees the manifest is guaranteed to
    // see every asset it lists.
    runOrThrow(runner, 'gh', ['release', 'upload', BASELINE_TAG, ...packed.zipFiles, '--clobber']);
    runOrThrow(runner, 'gh', ['release', 'upload', BASELINE_TAG, packed.manifestFile, '--clobber']);
    console.log(`${LOG} published ${packed.zipFiles.length} shard zip(s) for ${options.commit} to ${BASELINE_TAG}.`);
    return packed;
  } finally {
    if (isTempOutDir) {
      rmSync(outDir, { recursive: true, force: true });
    }
  }
}

export function baselineNotes(manifest: BaselineManifest): string {
  return [
    'Rolling App Store screenshot baseline. Assets are replaced in place by the',
    'screenshot workflow; there is nothing to install here.',
    '',
    `Last refreshed from ${manifest.commit} (run ${manifest.runId}) at ${manifest.capturedAt}.`,
  ].join('\n');
}

export interface FetchOptions {
  platform: BaselinePlatform;
  outDir: string;
  /** One shard asset (probe gate), or every shard (store-draft attach). */
  asset: string | null;
  all: boolean;
  runner?: CommandRunner;
  downloadDir?: string;
}

export interface FetchResult {
  found: boolean;
  commit: string;
  unzipped: string[];
}

/**
 * A fetch that turns up nothing trustworthy must never leave stale files
 * behind in `outDir`: a non-fresh runner (or a re-run against a release that
 * failed verification) could otherwise mix an old, already-unzipped shard
 * with whatever partial set this attempt managed to restore, and the caller
 * has no way to tell a trusted shard from a leftover one. Wipe the whole
 * directory before reporting `found: false`.
 */
function failFetch(outDir: string): FetchResult {
  rmSync(outDir, { recursive: true, force: true });
  return { found: false, commit: '', unzipped: [] };
}

export function fetchBaseline(options: FetchOptions): FetchResult {
  const runner = options.runner ?? systemCommandRunner;
  const outDir = resolve(options.outDir);
  // Only clean up a download dir this function created itself — a caller
  // (only tests do this today) that hands in its own directory owns its
  // lifecycle, the same way publishBaseline treats a caller-supplied outDir.
  const isTempDownloadDir = options.downloadDir === undefined;
  const downloadDir = options.downloadDir
    ? resolve(options.downloadDir)
    : mkdtempSync(join(tmpdir(), 'screenshot-baseline-download-'));
  mkdirSync(downloadDir, { recursive: true });
  mkdirSync(outDir, { recursive: true });

  try {
    return fetchBaselineInner(options, runner, outDir, downloadDir);
  } catch (error) {
    // A corrupt archive can fail after earlier shards have been extracted.
    // Never leave that partial tree available to an upload or retry.
    failFetch(outDir);
    throw error;
  } finally {
    // Every exit path — success, a `failFetch` early return, or a thrown
    // error from runUnzip — must not orphan the download dir. `failFetch`
    // only ever cleans up `outDir`; this is the one place responsible for
    // `downloadDir`, so it runs regardless of which return path was taken.
    if (isTempDownloadDir) {
      rmSync(downloadDir, { recursive: true, force: true });
    }
  }
}

function fetchBaselineInner(
  options: FetchOptions,
  runner: CommandRunner,
  outDir: string,
  downloadDir: string,
): FetchResult {
  const manifestName = manifestNameFor(options.platform);
  const pattern = options.all ? `${options.platform}-*.zip` : (options.asset ?? '');
  const download = runner.run('gh', [
    'release',
    'download',
    BASELINE_TAG,
    '--pattern',
    pattern,
    '--pattern',
    manifestName,
    '--dir',
    downloadDir,
    '--clobber',
  ]);

  if (download.status !== 0) {
    // No release yet, or no matching asset. That is the first-run state, not an
    // error: the caller falls back to a full capture.
    console.log(`${LOG} no baseline available for ${pattern} (${download.stderr.trim() || 'no matching asset'}).`);
    return failFetch(outDir);
  }

  const downloaded = readdirSync(downloadDir).filter((name) => name.endsWith('.zip'));
  if (downloaded.length === 0) {
    console.log(`${LOG} baseline release exists but carries no ${pattern} asset.`);
    return failFetch(outDir);
  }

  // Read the manifest BEFORE unzipping so each shard can be checked against it
  // as it lands, rather than trusting the zip contents on faith. The manifest
  // is mandatory from here on: a fetch that cannot prove what it downloaded is
  // correct is exactly as untrustworthy as no baseline at all.
  let commit = '';
  let manifest: BaselineManifest | null = null;
  const manifestFile = join(downloadDir, manifestName);
  if (existsSync(manifestFile)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(manifestFile, 'utf8'));
      if (parsed && typeof parsed === 'object' && 'commit' in parsed) {
        const parsedCommit = (parsed as { commit: unknown }).commit;
        if (typeof parsedCommit === 'string') {
          commit = parsedCommit;
        }
      }
      if (parsed && typeof parsed === 'object' && 'files' in parsed) {
        manifest = parsed as BaselineManifest;
      }
    } catch (error) {
      console.warn(
        `::warning::${LOG} baseline manifest ${manifestName} is not valid JSON (${error instanceof Error ? error.message : String(error)}); treating as no baseline.`,
      );
    }
  }

  if (!manifest || manifest.presentationVersion !== PRESENTATION_VERSION || !manifest.captures) {
    console.warn(
      `::warning::${LOG} baseline manifest ${manifestName} is missing, legacy, or unreadable; treating as no baseline.`,
    );
    return failFetch(outDir);
  }

  // `--all` must restore every shard the manifest describes — a shard that
  // silently failed to upload (or was pruned) leaves the fetched tree short
  // without ever failing a per-file check below, since there is no downloaded
  // zip to check in the first place.
  if (options.all) {
    const missingAssets = new Set<string>();
    for (const relativePath of Object.keys(manifest.files)) {
      const [locale, deviceSlug] = relativePath.split('/');
      if (!locale || !deviceSlug) {
        continue;
      }
      const assetName = assetNameFor(options.platform, locale, deviceSlug);
      if (!downloaded.includes(assetName)) {
        missingAssets.add(assetName);
      }
    }
    if (missingAssets.size > 0) {
      console.warn(
        `::warning::${LOG} baseline is missing shard asset(s) listed in the manifest: ${[...missingAssets].sort().join(', ')}; treating as no baseline.`,
      );
      return failFetch(outDir);
    }
  }

  // The set of shards the manifest actually describes, derived from its file
  // paths (there is no other per-shard listing). A downloaded zip outside this
  // set — a future-format asset, a migration leftover, anything
  // parseAssetName can't even decode — is not this baseline's problem to
  // verify: skip it rather than extracting it (which, for an undecodable name,
  // would otherwise dump straight into outDir's root under `--all`) or failing
  // the whole fetch over an asset nothing here asked for.
  const manifestShards = new Set(
    Object.keys(manifest.files)
      .map((relativePath) => relativePath.split('/').slice(0, 2).join('/'))
      .filter((shardKey) => shardKey.includes('/')),
  );

  const unzipped: string[] = [];
  let verified = true;
  for (const zipName of downloaded.sort()) {
    const shard = parseAssetName(options.platform, zipName);
    if (!shard) {
      console.warn(`::warning::${LOG} ${zipName} does not decode to a known locale/device shard; skipping it.`);
      continue;
    }
    if (!manifestShards.has(`${shard.locale}/${shard.deviceSlug}`)) {
      console.warn(`::warning::${LOG} ${zipName} is not listed in the baseline manifest; skipping it.`);
      continue;
    }

    // `--all` rebuilds the <locale>/<slug>/ tree fastlane reads; a single-asset
    // fetch stays flat so it can be compared against one capture directory.
    const target = options.all ? join(outDir, shard.locale, shard.deviceSlug) : outDir;
    mkdirSync(target, { recursive: true });
    runUnzip(runner, ['-o', '-q', join(downloadDir, zipName), '-d', target]);
    unzipped.push(target);

    const sha256ByFile: Record<string, string> = {};
    for (const name of readdirSync(target).filter((entry) => entry.toLowerCase().endsWith('.png'))) {
      sha256ByFile[name] = sha256Of(join(target, name));
    }
    const verification = verifyShardAgainstManifest(manifest, target, shard.locale, shard.deviceSlug, sha256ByFile);
    let presentationOk = verification.ok;
    if (presentationOk) {
      try {
        const files: Record<string, PresentedScreenshot> = {};
        for (const name of Object.keys(sha256ByFile)) {
          const entry = manifest.captures[`${shard.locale}/${shard.deviceSlug}/${name}`];
          if (!entry || entry.framedSha256 !== sha256ByFile[name]) {
            throw new Error(`Missing or stale raw-capture metadata: ${name}`);
          }
          files[name] = entry;
        }
        // Reconstruct the checked sidecar from the authoritative release manifest.
        writeFileSync(
          join(target, PRESENTATION_MANIFEST),
          `${JSON.stringify(
            {
              version: PRESENTATION_VERSION,
              locale: STORE_CAPTION_LOCALES[shard.locale],
              files,
            },
            null,
            2,
          )}\n`,
        );
        readPresentationManifest(target);
      } catch (error) {
        presentationOk = false;
        verification.problems.push(error instanceof Error ? error.message : String(error));
      }
    }
    if (!presentationOk) {
      for (const problem of verification.problems) {
        console.warn(`::warning::${LOG} baseline verification failed: ${problem}`);
      }
      rmSync(target, { recursive: true, force: true });
      verified = false;
    }
  }

  if (!verified) {
    // A shard that does not match the manifest it shipped with is not a
    // baseline anything should trust — treat it exactly like no baseline at
    // all so the caller (the probe, or the store-draft attach) fans out /
    // refuses to attach instead of comparing against or shipping bad pixels.
    console.log(`${LOG} baseline failed manifest verification; treating as no baseline.`);
    return failFetch(outDir);
  }

  console.log(
    `${LOG} restored ${downloaded.length} shard zip(s) from ${BASELINE_TAG} (commit ${commit || 'unknown'}).`,
  );
  return { found: true, commit, unzipped };
}

type Subcommand = 'pack' | 'publish' | 'fetch';

interface CliOptions {
  subcommand: Subcommand;
  platform: BaselinePlatform;
  treeDir: string | null;
  outDir: string | null;
  commit: string;
  runId: string;
  asset: string | null;
  all: boolean;
}

export function parseBaselineArguments(argv: readonly string[]): CliOptions {
  const args = argv.filter((argument) => argument !== '--');
  const subcommand = args[0];
  if (subcommand !== 'pack' && subcommand !== 'publish' && subcommand !== 'fetch') {
    throw new Error(`First argument must be one of: pack, publish, fetch (got "${subcommand ?? ''}")`);
  }

  const values = new Map<string, string>();
  let all = false;
  for (let index = 1; index < args.length; index++) {
    const flag = args[index];
    if (flag === '--all') {
      all = true;
      continue;
    }
    const value = args[index + 1];
    if (!flag.startsWith('--')) {
      throw new Error(`Unknown argument: ${flag}`);
    }
    if (value === undefined || value.startsWith('--')) {
      throw new Error(`${flag} requires a value`);
    }
    values.set(flag, value);
    index++;
  }

  const known = ['--platform', '--tree', '--out', '--commit', '--run-id', '--asset'];
  for (const flag of values.keys()) {
    if (!known.includes(flag)) {
      throw new Error(`Unknown argument: ${flag}`);
    }
  }

  const platform = values.get('--platform') ?? 'ios';
  if (platform !== 'ios') {
    throw new Error(`--platform must be ios (got "${platform}")`);
  }

  if (subcommand !== 'fetch' && !values.get('--tree')) {
    throw new Error('--tree is required');
  }
  if (subcommand === 'pack' && !values.get('--out')) {
    throw new Error('--out is required');
  }
  if (subcommand === 'fetch') {
    if (!values.get('--out')) {
      throw new Error('--out is required');
    }
    if (!all && !values.get('--asset')) {
      throw new Error('fetch needs --asset <name> or --all');
    }
  }

  return {
    subcommand,
    platform,
    treeDir: values.get('--tree') ?? null,
    outDir: values.get('--out') ?? null,
    commit: values.get('--commit') ?? '',
    runId: values.get('--run-id') ?? '',
    asset: values.get('--asset') ?? null,
    all,
  };
}

function main(argv: readonly string[]): number {
  let options: CliOptions;
  try {
    options = parseBaselineArguments(argv);
  } catch (error) {
    console.error(`${LOG} ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }

  try {
    if (options.subcommand === 'pack') {
      const packed = packBaseline({
        platform: options.platform,
        treeDir: options.treeDir ?? '',
        outDir: options.outDir ?? '',
        commit: options.commit,
        runId: options.runId,
      });
      console.log(`${LOG} packed ${packed.zipFiles.length} shard zip(s) into ${options.outDir}.`);
      return 0;
    }

    if (options.subcommand === 'publish') {
      publishBaseline({
        platform: options.platform,
        treeDir: options.treeDir ?? '',
        commit: options.commit,
        runId: options.runId,
      });
      return 0;
    }

    const fetched = fetchBaseline({
      platform: options.platform,
      outDir: options.outDir ?? '',
      asset: options.asset,
      all: options.all,
    });
    const githubOutput = process.env.GITHUB_OUTPUT;
    if (githubOutput) {
      appendFileSync(githubOutput, `found=${fetched.found}\ncommit=${fetched.commit}\n`);
    }
    return 0;
  } catch (error) {
    console.error(`${LOG} ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main(process.argv.slice(2)));
}
