/// <reference types="node" />

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  PRESENTATION_MANIFEST,
  STORE_CAPTION_LOCALES,
  sha256Screenshot,
  rawSizeForPresentedScreenshot,
} from '../lib/screenshot-presentation';
import { EXPECTED_APP_STORE_DEVICE_SLUGS, EXPECTED_APP_STORE_LOCALES } from '../assert-screenshot-dimensions';
import {
  BASELINE_TAG,
  type BaselineManifest,
  type CommandResult,
  type CommandRunner,
  type ScreenshotShardTree,
  assertCompleteTree,
  assetNameFor,
  buildManifest,
  fetchBaseline,
  packBaseline,
  parseAssetName,
  parseBaselineArguments,
  publishBaseline,
  readShardTree,
  verifyShardAgainstManifest,
} from '../screenshot-baseline';

/**
 * The baseline is what the probe gate compares against and what the store-draft
 * lane attaches to a new App Store version, so the two dangerous failure modes
 * are silence: publishing a tree that is short a locale (the next probe then
 * compares against a hole), and a manifest that lists assets which were never
 * uploaded. Both are pinned below.
 *
 * `gh` and `zip` are reached through an injected runner, so nothing here touches
 * the network or the filesystem outside a temp dir.
 */

interface RecordedCommand {
  command: string;
  args: string[];
}

class FakeRunner implements CommandRunner {
  readonly calls: RecordedCommand[] = [];

  constructor(private readonly results: (invocation: RecordedCommand) => CommandResult = () => ok()) {}

  run(command: string, args: readonly string[]): CommandResult {
    const invocation = { command, args: [...args] };
    this.calls.push(invocation);
    return this.results(invocation);
  }
}

function ok(stdout = ''): CommandResult {
  return { status: 0, stdout, stderr: '' };
}

function fail(stderr = 'release not found'): CommandResult {
  return { status: 1, stdout: '', stderr };
}

function completeTree(): ScreenshotShardTree {
  const tree: ScreenshotShardTree = {};
  for (const locale of EXPECTED_APP_STORE_LOCALES) {
    tree[locale] = {};
    for (const deviceSlug of EXPECTED_APP_STORE_DEVICE_SLUGS) {
      tree[locale][deviceSlug] = ['01-discover.png', '02-board.png'];
    }
  }
  return tree;
}

let workDir: string;

beforeEach(() => {
  workDir = mkdtempSync(join(tmpdir(), 'screenshot-baseline-'));
});

afterEach(() => {
  rmSync(workDir, { recursive: true, force: true });
});

/** Materialise a complete (or deliberately holed) capture tree on disk. */
function writeTree(root: string, skip?: { locale?: string; deviceSlug?: string }): string {
  for (const locale of EXPECTED_APP_STORE_LOCALES) {
    if (locale === skip?.locale) {
      continue;
    }
    for (const deviceSlug of EXPECTED_APP_STORE_DEVICE_SLUGS) {
      if (deviceSlug === skip?.deviceSlug) {
        continue;
      }
      const shardDir = join(root, locale, deviceSlug);
      mkdirSync(shardDir, { recursive: true });
      writeFileSync(join(shardDir, '01-discover.png'), `${locale}/${deviceSlug}/01`);
      writeFileSync(join(shardDir, '02-board.png'), `${locale}/${deviceSlug}/02`);
      writeFileSync(
        join(shardDir, PRESENTATION_MANIFEST),
        JSON.stringify({
          version: 1,
          locale: STORE_CAPTION_LOCALES[locale],
          files: Object.fromEntries(
            ['01-discover.png', '02-board.png'].map((name) => {
              const hash = sha256Screenshot(readFileSync(join(shardDir, name)));
              return [name, { rawBytes: 123456, rawSha256: hash, framedSha256: hash }];
            }),
          ),
        }),
      );
    }
  }
  return root;
}

/** Release fixtures carry the raw capture sizes alongside the framed PNG hashes. */
function serializeFramedManifest(manifest: BaselineManifest): string {
  return JSON.stringify({
    ...manifest,
    presentationVersion: 1,
    captures: Object.fromEntries(
      Object.entries(manifest.files).map(([path, hash]) => [
        path,
        { rawBytes: 123456, rawSha256: hash, framedSha256: hash },
      ]),
    ),
  });
}

describe('assetNameFor / parseAssetName', () => {
  it('names one shard asset per locale and device', () => {
    expect(assetNameFor('ios', 'en-US', 'iphone-16-pro-max')).toBe('ios-en-US-iphone-16-pro-max.zip');
    expect(assetNameFor('ios', 'es-MX', 'ipad-pro-13-inch-m5')).toBe('ios-es-MX-ipad-pro-13-inch-m5.zip');
  });

  it('round-trips every shard name, dashes and all', () => {
    for (const locale of EXPECTED_APP_STORE_LOCALES) {
      for (const deviceSlug of EXPECTED_APP_STORE_DEVICE_SLUGS) {
        expect(parseAssetName('ios', assetNameFor('ios', locale, deviceSlug))).toEqual({ locale, deviceSlug });
      }
    }
  });

  it('returns null for anything that is not a known shard', () => {
    expect(parseAssetName('ios', 'ios-manifest.json')).toBeNull();
    expect(parseAssetName('ios', 'ios-pt-BR-iphone-16-pro-max.zip')).toBeNull();
  });
});

describe('assertCompleteTree', () => {
  it('accepts the full locale and device set', () => {
    expect(() => assertCompleteTree(completeTree())).not.toThrow();
  });

  it.each([...EXPECTED_APP_STORE_LOCALES])('refuses a tree missing %s', (locale) => {
    const tree = completeTree();
    delete tree[locale];
    expect(() => assertCompleteTree(tree)).toThrow(new RegExp(`missing locale directory ${locale}`));
  });

  it.each([...EXPECTED_APP_STORE_DEVICE_SLUGS])('refuses a tree missing the %s folder', (deviceSlug) => {
    const tree = completeTree();
    delete tree['fr-FR'][deviceSlug];
    expect(() => assertCompleteTree(tree)).toThrow(new RegExp(`missing device directory fr-FR/${deviceSlug}`));
  });

  it('refuses a shard folder with no PNGs', () => {
    const tree = completeTree();
    tree['de-DE']['iphone-16-pro-max'] = [];
    expect(() => assertCompleteTree(tree)).toThrow(/no PNGs in de-DE\/iphone-16-pro-max/);
  });

  it('refuses a tree with an unknown locale directory', () => {
    const tree = completeTree();
    tree['pt-BR'] = { 'iphone-16-pro-max': ['01-discover.png'] };
    expect(() => assertCompleteTree(tree)).toThrow(/unknown locale directory pt-BR/);
  });

  it('refuses a tree with an unknown device directory in a known locale', () => {
    const tree = completeTree();
    tree['en-US']['iphone-14-plus'] = ['01-discover.png'];
    expect(() => assertCompleteTree(tree)).toThrow(/unknown device directory en-US\/iphone-14-plus/);
  });
});

describe('verifyShardAgainstManifest', () => {
  const manifest: BaselineManifest = {
    platform: 'ios',
    commit: 'deadbeef',
    runId: '7',
    capturedAt: '2026-09-08T00:00:00.000Z',
    files: {
      'en-US/iphone-16-pro-max/01-discover.png': 'aa'.repeat(32),
      'en-US/iphone-16-pro-max/02-board.png': 'bb'.repeat(32),
    },
  };

  it('reports ok when every hash matches the manifest', () => {
    const result = verifyShardAgainstManifest(manifest, '/shard', 'en-US', 'iphone-16-pro-max', {
      '01-discover.png': 'aa'.repeat(32),
      '02-board.png': 'bb'.repeat(32),
    });
    expect(result).toEqual({ ok: true, problems: [] });
  });

  it('flags a file whose hash no longer matches the manifest', () => {
    const result = verifyShardAgainstManifest(manifest, '/shard', 'en-US', 'iphone-16-pro-max', {
      '01-discover.png': 'ff'.repeat(32),
      '02-board.png': 'bb'.repeat(32),
    });
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain(join('/shard', '01-discover.png'));
    expect(result.problems[0]).toContain('does not match the manifest');
  });

  it('flags a file the manifest never listed', () => {
    const result = verifyShardAgainstManifest(manifest, '/shard', 'en-US', 'iphone-16-pro-max', {
      '01-discover.png': 'aa'.repeat(32),
      '02-board.png': 'bb'.repeat(32),
      '03-extra.png': 'cc'.repeat(32),
    });
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain(join('/shard', '03-extra.png'));
    expect(result.problems[0]).toContain('is not listed in the manifest');
  });

  it('flags a file the manifest listed that never landed', () => {
    const result = verifyShardAgainstManifest(manifest, '/shard', 'en-US', 'iphone-16-pro-max', {
      '01-discover.png': 'aa'.repeat(32),
    });
    expect(result.ok).toBe(false);
    expect(result.problems).toHaveLength(1);
    expect(result.problems[0]).toContain(join('/shard', '02-board.png'));
    expect(result.problems[0]).toContain('missing from the shard');
  });
});

describe('buildManifest', () => {
  it('records the capture identity and sorts the file hashes', () => {
    const manifest = buildManifest({
      platform: 'ios',
      commit: 'abc123',
      runId: '42',
      capturedAt: '2026-09-08T00:00:00.000Z',
      files: [
        { relativePath: 'fr-FR/iphone-16-pro-max/01-discover.png', sha256: 'ff' },
        { relativePath: 'en-US/iphone-16-pro-max/01-discover.png', sha256: 'aa' },
      ],
    });

    expect(manifest.platform).toBe('ios');
    expect(manifest.commit).toBe('abc123');
    expect(manifest.runId).toBe('42');
    expect(manifest.capturedAt).toBe('2026-09-08T00:00:00.000Z');
    expect(Object.keys(manifest.files)).toEqual([
      'en-US/iphone-16-pro-max/01-discover.png',
      'fr-FR/iphone-16-pro-max/01-discover.png',
    ]);
  });
});

describe('packBaseline', () => {
  it('zips every shard flat and writes a manifest that covers every screenshot file', () => {
    const tree = writeTree(join(workDir, 'tree'));
    const runner = new FakeRunner();

    const packed = packBaseline({
      platform: 'ios',
      treeDir: tree,
      outDir: join(workDir, 'out'),
      commit: 'deadbeef',
      runId: '7',
      capturedAt: '2026-09-08T00:00:00.000Z',
      runner,
    });

    expect(packed.zipFiles).toHaveLength(EXPECTED_APP_STORE_LOCALES.length * EXPECTED_APP_STORE_DEVICE_SLUGS.length);
    expect(runner.calls.every((call) => call.command === 'zip')).toBe(true);
    // -j flattens the directory prefix so the archive holds bare NN-name.png.
    expect(runner.calls[0].args.slice(0, 3)).toEqual(['-j', '-X', '-q']);
    expect(runner.calls[0].args[3]).toContain('ios-en-US-iphone-16-pro-max.zip');
    expect(Object.keys(packed.manifest.files)).toHaveLength(
      EXPECTED_APP_STORE_LOCALES.length * EXPECTED_APP_STORE_DEVICE_SLUGS.length * 2,
    );
    expect(packed.manifest.files['en-US/iphone-16-pro-max/01-discover.png']).toMatch(/^[0-9a-f]{64}$/);

    const written: unknown = JSON.parse(readFileSync(packed.manifestFile, 'utf8'));
    expect(written).toEqual(packed.manifest);
  });

  it('refuses to pack a tree that lost a shard', () => {
    const tree = writeTree(join(workDir, 'tree'), { locale: 'de-DE' });
    expect(() =>
      packBaseline({
        platform: 'ios',
        treeDir: tree,
        outDir: join(workDir, 'out'),
        commit: 'deadbeef',
        runId: '7',
        runner: new FakeRunner(),
      }),
    ).toThrow(/missing locale directory de-DE/);
  });
});

describe('readShardTree', () => {
  it('reads the locale/device/PNG shape back off disk', () => {
    const tree = readShardTree(writeTree(join(workDir, 'tree')));
    expect(Object.keys(tree).sort()).toEqual([...EXPECTED_APP_STORE_LOCALES].sort());
    expect(tree['en-US']['iphone-16-pro-max']).toEqual(['01-discover.png', '02-board.png']);
  });

  it('returns an empty tree for a directory that does not exist', () => {
    expect(readShardTree(join(workDir, 'nope'))).toEqual({});
  });
});

describe('publishBaseline', () => {
  it('creates the prerelease when it is missing and uploads the manifest last', () => {
    const tree = writeTree(join(workDir, 'tree'));
    const runner = new FakeRunner((invocation) =>
      invocation.command === 'gh' && invocation.args[1] === 'view' ? fail() : ok(),
    );

    publishBaseline({
      platform: 'ios',
      treeDir: tree,
      outDir: join(workDir, 'out'),
      commit: 'deadbeef',
      runId: '7',
      runner,
    });

    const ghCalls = runner.calls.filter((call) => call.command === 'gh');
    expect(ghCalls.map((call) => call.args.slice(0, 2))).toEqual([
      ['release', 'view'],
      ['release', 'create'],
      ['release', 'upload'],
      ['release', 'upload'],
    ]);
    expect(ghCalls[1].args).toContain('--prerelease');
    expect(ghCalls[1].args).toContain(BASELINE_TAG);
    // Zips first, manifest last: whoever reads the manifest sees every asset it names.
    expect(ghCalls[2].args.filter((argument) => argument.endsWith('.zip'))).toHaveLength(
      EXPECTED_APP_STORE_LOCALES.length * EXPECTED_APP_STORE_DEVICE_SLUGS.length,
    );
    expect(ghCalls[2].args).toContain('--clobber');
    expect(ghCalls[3].args.some((argument) => argument.endsWith('ios-manifest.json'))).toBe(true);
  });

  it('reuses an existing prerelease, editing its notes instead of recreating it', () => {
    // Pins the fix for #5326 review thread: on every re-publish the release
    // body must still name the current source commit/run, not the one from the
    // very first publish — so this path must call `release edit --notes`, never
    // `release create`, while still uploading every asset (manifest last).
    const tree = writeTree(join(workDir, 'tree'));
    // `release view` succeeding is the steady-state signal: the release already
    // exists, so this run must take the edit path, not create.
    const runner = new FakeRunner(() => ok());

    publishBaseline({
      platform: 'ios',
      treeDir: tree,
      outDir: join(workDir, 'out'),
      commit: 'deadbeef',
      runId: '7',
      runner,
    });

    const ghCalls = runner.calls.filter((call) => call.command === 'gh');
    expect(ghCalls.map((call) => call.args.slice(0, 2))).toEqual([
      ['release', 'view'],
      ['release', 'edit'],
      ['release', 'upload'],
      ['release', 'upload'],
    ]);
    expect(ghCalls.some((call) => call.args[1] === 'create')).toBe(false);
    // The edit carries fresh notes naming this publish's commit and run.
    expect(ghCalls[1].args).toContain(BASELINE_TAG);
    expect(ghCalls[1].args).toContain('--notes');
    const editedNotes = ghCalls[1].args[ghCalls[1].args.indexOf('--notes') + 1];
    expect(editedNotes).toContain('deadbeef');
    expect(editedNotes).toContain('run 7');
    // Zips first, manifest last: same guarantee as the first-publish path.
    expect(ghCalls[2].args.filter((argument) => argument.endsWith('.zip'))).toHaveLength(
      EXPECTED_APP_STORE_LOCALES.length * EXPECTED_APP_STORE_DEVICE_SLUGS.length,
    );
    expect(ghCalls[2].args).toContain('--clobber');
    expect(ghCalls[3].args.some((argument) => argument.endsWith('ios-manifest.json'))).toBe(true);
    expect(ghCalls[3].args).toContain('--clobber');
  });

  it('removes the auto-created outDir when the caller does not pass --out', () => {
    // No `outDir` passed — publishBaseline mkdtemps its own (mirroring
    // fetchBaseline's downloadDir) and must clean it up afterward rather than
    // leaking a temp directory per publish.
    const tree = writeTree(join(workDir, 'tree'));
    const runner = new FakeRunner((invocation) =>
      invocation.command === 'gh' && invocation.args[1] === 'view' ? fail() : ok(),
    );

    const packed = publishBaseline({
      platform: 'ios',
      treeDir: tree,
      commit: 'deadbeef',
      runId: '7',
      runner,
    });

    // Zips first, manifest last is still upheld even though outDir is gone by
    // the time the caller reads this path back — packed.manifestFile is just
    // the string this run wrote to, not a claim it still exists.
    const ghCalls = runner.calls.filter((call) => call.command === 'gh');
    expect(ghCalls.map((call) => call.args.slice(0, 2))).toEqual([
      ['release', 'view'],
      ['release', 'create'],
      ['release', 'upload'],
      ['release', 'upload'],
    ]);
    expect(existsSync(dirname(packed.manifestFile))).toBe(false);
  });
});

describe('fetchBaseline', () => {
  it('rejects legacy raw baselines so the next capture regenerates all framed shards', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    writeFileSync(
      join(downloadDir, 'ios-manifest.json'),
      JSON.stringify({
        platform: 'ios',
        commit: 'legacy',
        runId: '1',
        capturedAt: 'now',
        files: { 'en-US/iphone-16-pro-max/01-discover.png': 'a'.repeat(64) },
      }),
    );
    const runner = new FakeRunner();
    const result = fetchBaseline({
      platform: 'ios',
      outDir: join(workDir, 'out'),
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir,
    });
    expect(result.found).toBe(false);
    expect(runner.calls.some((call) => call.command === 'unzip')).toBe(false);
  });

  it('rejects framed baselines with missing raw capture metadata', () => {
    const downloadDir = join(workDir, 'download');
    const outDir = join(workDir, 'out');
    mkdirSync(downloadDir, { recursive: true });
    const bytes = Buffer.from('framed png');
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    writeFileSync(
      join(downloadDir, 'ios-manifest.json'),
      JSON.stringify({
        platform: 'ios',
        presentationVersion: 1,
        captures: {},
        commit: 'framed',
        runId: '1',
        capturedAt: 'now',
        files: { 'en-US/iphone-16-pro-max/01-discover.png': sha256Screenshot(bytes) },
      }),
    );
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, '01-discover.png'), bytes);
      }
      return ok();
    });
    const result = fetchBaseline({
      platform: 'ios',
      outDir,
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir,
    });
    expect(result.found).toBe(false);
    expect(existsSync(outDir)).toBe(false);
  });

  it('reports found=false when the release or asset is missing', () => {
    const runner = new FakeRunner((invocation) => (invocation.args[1] === 'download' ? fail() : ok()));

    const result = fetchBaseline({
      platform: 'ios',
      outDir: join(workDir, 'baseline'),
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir: join(workDir, 'download'),
    });

    expect(result).toEqual({ found: false, commit: '', unzipped: [] });
  });

  it('unzips one shard flat and reports the baseline commit', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    const fileBytes = 'flat shard bytes';
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: { 'en-US/iphone-16-pro-max/01-discover.png': createHash('sha256').update(fileBytes).digest('hex') },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const outDir = join(workDir, 'baseline');
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, '01-discover.png'), fileBytes);
      }
      return ok();
    });

    const result = fetchBaseline({
      platform: 'ios',
      outDir,
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir,
    });

    expect(result.found).toBe(true);
    expect(result.commit).toBe('cafebabe');
    expect(rawSizeForPresentedScreenshot(join(outDir, '01-discover.png'))).toBe(123456);
    const unzip = runner.calls.find((call) => call.command === 'unzip');
    expect(unzip?.args.at(-1)).toBe(outDir);
    const download = runner.calls.find((call) => call.args[1] === 'download');
    expect(download?.args).toContain('ios-en-US-iphone-16-pro-max.zip');
    expect(download?.args).toContain('ios-manifest.json');
  });

  it('discards a fetched shard and reports found=false when a file does not match the manifest', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: { 'en-US/iphone-16-pro-max/01-discover.png': 'aa'.repeat(32) },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const outDir = join(workDir, 'baseline');
    // The fake unzip performs a REAL extraction (unlike the other fetchBaseline
    // tests) so the sha256 verification has actual bytes to hash — bytes that
    // deliberately do not match the manifest's recorded hash.
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, '01-discover.png'), 'tampered bytes');
      }
      return ok();
    });

    const result = fetchBaseline({
      platform: 'ios',
      outDir,
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir,
    });

    expect(result).toEqual({ found: false, commit: '', unzipped: [] });
    expect(existsSync(outDir)).toBe(false);
  });

  it('keeps a fetched shard when its extracted file matches the manifest', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    const fileBytes = 'real screenshot bytes';
    const expectedSha256 = createHash('sha256').update(fileBytes).digest('hex');
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: { 'en-US/iphone-16-pro-max/01-discover.png': expectedSha256 },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const outDir = join(workDir, 'baseline');
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, '01-discover.png'), fileBytes);
      }
      return ok();
    });

    const result = fetchBaseline({
      platform: 'ios',
      outDir,
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir,
    });

    expect(result.found).toBe(true);
    expect(existsSync(join(outDir, '01-discover.png'))).toBe(true);
  });

  it('treats an unzip exit code of 1 as a warning, not a failure', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    const fileBytes = 'extracted despite the warning';
    // The shard IS listed (a real exit-1 unzip run still extracts its files;
    // the warning is about a stripped path component, not a missing file) —
    // this test isolates the unzip exit-code handling from the
    // manifest-verification behaviour, not "no manifest entries at all".
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: { 'en-US/iphone-16-pro-max/01-discover.png': createHash('sha256').update(fileBytes).digest('hex') },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const outDir = join(workDir, 'baseline');
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, '01-discover.png'), fileBytes);
        return { status: 1, stdout: '', stderr: '1 warning; stripped leading "../" from an entry' };
      }
      return ok();
    });

    const result = fetchBaseline({
      platform: 'ios',
      outDir,
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir,
    });

    expect(result.found).toBe(true);
  });

  it('fails on an unzip exit code other than 0 or 1', () => {
    const downloadDir = join(workDir, 'download');
    const outDir = join(workDir, 'baseline');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'partial.png'), 'previously extracted shard');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    writeFileSync(
      join(downloadDir, 'ios-manifest.json'),
      serializeFramedManifest({
        platform: 'ios',
        commit: 'cafebabe',
        runId: '3',
        capturedAt: 'now',
        files: { 'en-US/iphone-16-pro-max/01-discover.png': 'aa'.repeat(32) },
      }),
    );
    const runner = new FakeRunner((invocation) =>
      invocation.command === 'unzip' ? { status: 2, stdout: '', stderr: 'cannot find zipfile directory' } : ok(),
    );

    expect(() =>
      fetchBaseline({
        platform: 'ios',
        outDir,
        asset: 'ios-en-US-iphone-16-pro-max.zip',
        all: false,
        runner,
        downloadDir,
      }),
    ).toThrow(/unzip/);
    expect(existsSync(outDir)).toBe(false);
    expect(existsSync(downloadDir)).toBe(true);
  });

  it('rebuilds the locale/device tree when fetching every shard', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    writeFileSync(join(downloadDir, 'ios-de-DE-ipad-pro-11-inch-m5.zip'), 'zip-bytes');
    const enUsBytes = 'en-US iphone shard bytes';
    const deDeBytes = 'de-DE ipad shard bytes';
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: {
        'en-US/iphone-16-pro-max/01-discover.png': createHash('sha256').update(enUsBytes).digest('hex'),
        'de-DE/ipad-pro-11-inch-m5/01-discover.png': createHash('sha256').update(deDeBytes).digest('hex'),
      },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const outDir = join(workDir, 'baseline');
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        const target = invocation.args.at(-1) as string;
        mkdirSync(target, { recursive: true });
        writeFileSync(join(target, '01-discover.png'), target.includes('de-DE') ? deDeBytes : enUsBytes);
      }
      return ok();
    });

    const result = fetchBaseline({ platform: 'ios', outDir, asset: null, all: true, runner, downloadDir });

    expect(result.found).toBe(true);
    const unzipTargets = runner.calls.filter((call) => call.command === 'unzip').map((call) => call.args.at(-1));
    expect(unzipTargets).toEqual([
      join(outDir, 'de-DE', 'ipad-pro-11-inch-m5'),
      join(outDir, 'en-US', 'iphone-16-pro-max'),
    ]);
    const download = runner.calls.find((call) => call.args[1] === 'download');
    expect(download?.args).toContain('ios-*.zip');
  });

  it('skips a release asset the manifest does not list, without failing the fetch', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    // A future-format or migration artifact sitting in the release alongside
    // the real shards. It doesn't decode to any known locale/device pair at
    // all, so parseAssetName returns null for it — this must be skipped with
    // a warning, not extracted, and must not fail the rest of the fetch.
    writeFileSync(join(downloadDir, 'ios-legacy.zip'), 'zip-bytes');
    const fileBytes = 'listed shard bytes';
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: { 'en-US/iphone-16-pro-max/01-discover.png': createHash('sha256').update(fileBytes).digest('hex') },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const outDir = join(workDir, 'baseline');
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        const target = invocation.args.at(-1) as string;
        mkdirSync(target, { recursive: true });
        writeFileSync(join(target, '01-discover.png'), fileBytes);
      }
      return ok();
    });

    const result = fetchBaseline({ platform: 'ios', outDir, asset: null, all: true, runner, downloadDir });

    expect(result.found).toBe(true);
    const unzipTargets = runner.calls.filter((call) => call.command === 'unzip').map((call) => call.args.at(-1));
    expect(unzipTargets).toEqual([join(outDir, 'en-US', 'iphone-16-pro-max')]);
    expect(existsSync(join(outDir, 'legacy'))).toBe(false);
  });

  it('reports found=false when the manifest is missing entirely', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    // No ios-manifest.json written at all — the release carries the zip but not
    // (or no longer) the manifest that proves what is inside it.
    const runner = new FakeRunner(() => ok());

    const result = fetchBaseline({
      platform: 'ios',
      outDir: join(workDir, 'baseline'),
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir,
    });

    expect(result).toEqual({ found: false, commit: '', unzipped: [] });
    // Nothing should have been unzipped — the manifest check runs first.
    expect(runner.calls.some((call) => call.command === 'unzip')).toBe(false);
  });

  it('reports found=false under --all when the manifest lists a shard whose zip never arrived', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    // Only en-US/iphone-16-pro-max downloaded; the manifest also promises
    // de-DE/ipad-pro-11-inch-m5, which is missing from the release entirely.
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: {
        'en-US/iphone-16-pro-max/01-discover.png': 'aa'.repeat(32),
        'de-DE/ipad-pro-11-inch-m5/01-discover.png': 'bb'.repeat(32),
      },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const runner = new FakeRunner(() => ok());

    const result = fetchBaseline({
      platform: 'ios',
      outDir: join(workDir, 'baseline'),
      asset: null,
      all: true,
      runner,
      downloadDir,
    });

    expect(result).toEqual({ found: false, commit: '', unzipped: [] });
    expect(runner.calls.some((call) => call.command === 'unzip')).toBe(false);
  });

  it('discards a fetched shard and reports found=false when it carries a file the manifest never listed', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    const knownBytes = 'real screenshot bytes';
    const knownSha256 = createHash('sha256').update(knownBytes).digest('hex');
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: { 'en-US/iphone-16-pro-max/01-discover.png': knownSha256 },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const outDir = join(workDir, 'baseline');
    // The fake unzip extracts the manifest-known file plus one the manifest
    // never listed — an extra file must fail the fetch just like a hash
    // mismatch or a missing one does.
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        mkdirSync(outDir, { recursive: true });
        writeFileSync(join(outDir, '01-discover.png'), knownBytes);
        writeFileSync(join(outDir, '02-unexpected.png'), 'not in the manifest');
      }
      return ok();
    });

    const result = fetchBaseline({
      platform: 'ios',
      outDir,
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
      downloadDir,
    });

    expect(result).toEqual({ found: false, commit: '', unzipped: [] });
    expect(existsSync(outDir)).toBe(false);
  });

  it('removes the whole outDir, not just the failing shard, when a second shard fails verification under --all', () => {
    const downloadDir = join(workDir, 'download');
    mkdirSync(downloadDir, { recursive: true });
    writeFileSync(join(downloadDir, 'ios-de-DE-ipad-pro-11-inch-m5.zip'), 'zip-bytes');
    writeFileSync(join(downloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
    const goodBytes = 'real screenshot bytes';
    const goodSha256 = createHash('sha256').update(goodBytes).digest('hex');
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: {
        'de-DE/ipad-pro-11-inch-m5/01-discover.png': goodSha256,
        'en-US/iphone-16-pro-max/01-discover.png': 'aa'.repeat(32),
      },
    };
    writeFileSync(join(downloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
    const outDir = join(workDir, 'baseline');
    // Shards unzip in sorted asset-name order — de-DE before en-US — so the
    // FIRST shard extracted matches its manifest hash and the SECOND is
    // tampered and fails verification. A non-fresh runner that reused outDir
    // from a prior run must not be left with the first (still "good") shard
    // sitting next to nothing for the second — the whole directory goes, not
    // just the shard that failed.
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'unzip') {
        const target = invocation.args.at(-1) as string;
        mkdirSync(target, { recursive: true });
        const bytes = target.includes('de-DE') ? goodBytes : 'tampered bytes';
        writeFileSync(join(target, '01-discover.png'), bytes);
      }
      return ok();
    });

    const result = fetchBaseline({ platform: 'ios', outDir, asset: null, all: true, runner, downloadDir });

    expect(result).toEqual({ found: false, commit: '', unzipped: [] });
    expect(existsSync(outDir)).toBe(false);
  });

  it('removes the auto-created download dir after a successful --all fetch', () => {
    // No `downloadDir` passed here — fetchBaseline mkdtemps its own, and this
    // pins that it cleans it up on the success path too, not just on failure.
    // The FakeRunner reads the real `--dir` argument fetchBaseline resolved to
    // (rather than a directory the test chose) and populates it there, since
    // the path isn't known ahead of the call.
    const fileBytes = 'listed shard bytes';
    const manifest: BaselineManifest = {
      platform: 'ios',
      commit: 'cafebabe',
      runId: '3',
      capturedAt: 'now',
      files: { 'en-US/iphone-16-pro-max/01-discover.png': createHash('sha256').update(fileBytes).digest('hex') },
    };
    let capturedDownloadDir = '';
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'gh' && invocation.args[1] === 'download') {
        capturedDownloadDir = invocation.args[invocation.args.indexOf('--dir') + 1];
        writeFileSync(join(capturedDownloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
        writeFileSync(join(capturedDownloadDir, 'ios-manifest.json'), serializeFramedManifest(manifest));
        return ok();
      }
      if (invocation.command === 'unzip') {
        const target = invocation.args.at(-1) as string;
        mkdirSync(target, { recursive: true });
        writeFileSync(join(target, '01-discover.png'), fileBytes);
      }
      return ok();
    });
    const outDir = join(workDir, 'baseline');

    const result = fetchBaseline({ platform: 'ios', outDir, asset: null, all: true, runner });

    expect(result.found).toBe(true);
    expect(capturedDownloadDir).not.toBe('');
    expect(existsSync(capturedDownloadDir)).toBe(false);
    // The restored shard itself is untouched — only the scratch download dir goes.
    expect(existsSync(join(outDir, 'en-US', 'iphone-16-pro-max', '01-discover.png'))).toBe(true);
  });

  it('removes both the auto-created download dir and outDir after a failed fetch', () => {
    // No manifest written — a baseline that can't prove what it downloaded,
    // pinned elsewhere as "reports found=false when the manifest is missing
    // entirely". Here the focus is disk hygiene: both scratch directories
    // must be gone afterward, not just outDir.
    let capturedDownloadDir = '';
    const runner = new FakeRunner((invocation) => {
      if (invocation.command === 'gh' && invocation.args[1] === 'download') {
        capturedDownloadDir = invocation.args[invocation.args.indexOf('--dir') + 1];
        writeFileSync(join(capturedDownloadDir, 'ios-en-US-iphone-16-pro-max.zip'), 'zip-bytes');
        return ok();
      }
      return ok();
    });
    const outDir = join(workDir, 'baseline');
    mkdirSync(outDir, { recursive: true });
    writeFileSync(join(outDir, 'leftover-from-a-prior-run.png'), 'stale');

    const result = fetchBaseline({
      platform: 'ios',
      outDir,
      asset: 'ios-en-US-iphone-16-pro-max.zip',
      all: false,
      runner,
    });

    expect(result).toEqual({ found: false, commit: '', unzipped: [] });
    expect(capturedDownloadDir).not.toBe('');
    expect(existsSync(capturedDownloadDir)).toBe(false);
    expect(existsSync(outDir)).toBe(false);
  });
});

describe('parseBaselineArguments', () => {
  it('parses a publish invocation', () => {
    expect(
      parseBaselineArguments([
        'publish',
        '--platform',
        'ios',
        '--tree',
        'app-stores/apple/screenshots',
        '--commit',
        'abc',
        '--run-id',
        '9',
      ]),
    ).toEqual({
      subcommand: 'publish',
      platform: 'ios',
      treeDir: 'app-stores/apple/screenshots',
      outDir: null,
      commit: 'abc',
      runId: '9',
      asset: null,
      all: false,
    });
  });

  it('accepts --all as a bare flag on fetch', () => {
    const parsed = parseBaselineArguments(['fetch', '--platform', 'ios', '--all', '--out', 'shots']);
    expect(parsed.all).toBe(true);
    expect(parsed.outDir).toBe('shots');
  });

  const invalidInvocations: Array<[string[], RegExp]> = [
    [['pack', '--platform', 'ios', '--out', 'out'], /--tree is required/],
    [['fetch', '--platform', 'ios', '--out', 'out'], /needs --asset <name> or --all/],
    [['fetch', '--platform', 'android', '--all', '--out', 'out'], /--platform must be ios/],
    [['sync', '--platform', 'ios'], /First argument must be one of/],
  ];

  it.each(invalidInvocations)('rejects %j', (argv, message) => {
    expect(() => parseBaselineArguments(argv)).toThrow(message);
  });
});
