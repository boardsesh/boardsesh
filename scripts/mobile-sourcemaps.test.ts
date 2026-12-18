/// <reference types="node" />

import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { readRepositoryFile, workflowStep } from './__tests__/helpers/ota-sourcemap-workflow';
import {
  createSentryUploadEnvironment,
  hashSourceMapExport,
  assertSourceMapExportHashes,
  parseUploadArgs,
  resolveInstalledSentryUploader,
  SOURCE_MAP_UPLOAD_ATTEMPT_TIMEOUT_MS,
  SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS,
  uploadMobileSourceMaps,
  validateSourceMapOutput,
  type MobilePlatform,
  type UploadSourceMapsDependencies,
} from './mobile-upload-sourcemaps';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VALID_DEBUG_ID = '12345678-1234-4abc-9def-1234567890ab';
const createdDirectories: string[] = [];

// The repo's Next global.d.ts augments NodeJS.ProcessEnv to require NODE_ENV, so
// the partial env fixtures below need the assertion to be assignable.
function processEnv(values: Record<string, string | undefined>): NodeJS.ProcessEnv {
  return values as NodeJS.ProcessEnv;
}

interface MobileFixture {
  mobileDir: string;
  outputDir: string;
  bundlePath: string;
  sourceMapPath: string;
  relativeBundlePath: string;
}

function createMobileFixture(platform: MobilePlatform = 'ios', bundleExtension: 'hbc' | 'js' = 'hbc'): MobileFixture {
  const fixtureRoot = realpathSync(mkdtempSync(join(tmpdir(), 'boardsesh-mobile-sourcemaps-test-')));
  createdDirectories.push(fixtureRoot);
  const mobileDir = join(fixtureRoot, 'mobile');
  const outputDir = join(mobileDir, 'dist');
  const relativeBundlePath = `_expo/static/js/${platform}/entry-test.${bundleExtension}`;
  const bundlePath = join(outputDir, relativeBundlePath);
  const sourceMapPath = `${bundlePath}.map`;
  mkdirSync(dirname(bundlePath), { recursive: true });
  writeFileSync(join(mobileDir, 'package.json'), '{"name":"fixture"}\n');
  writeFileSync(bundlePath, `bytecode ${VALID_DEBUG_ID}`);
  writeFileSync(
    sourceMapPath,
    JSON.stringify({ version: 3, sources: ['../../src/example.ts'], mappings: '', debugId: VALID_DEBUG_ID }),
  );
  writeFileSync(
    join(outputDir, 'metadata.json'),
    JSON.stringify({
      version: 0,
      bundler: 'metro',
      fileMetadata: { [platform]: { bundle: relativeBundlePath, assets: [] } },
    }),
  );
  return { mobileDir, outputDir, bundlePath, sourceMapPath, relativeBundlePath };
}

function rewriteMetadata(fixture: MobileFixture, fileMetadata: Record<string, unknown>): void {
  writeFileSync(
    join(fixture.outputDir, 'metadata.json'),
    JSON.stringify({ version: 0, bundler: 'metro', fileMetadata }),
  );
}

function installFixtureSentryUploader(fixture: MobileFixture, version: string): string {
  const sentryRoot = join(fixture.mobileDir, 'node_modules', '@sentry', 'react-native');
  const uploaderPath = join(sentryRoot, 'scripts', 'expo-upload-sourcemaps.js');
  mkdirSync(dirname(uploaderPath), { recursive: true });
  writeFileSync(join(sentryRoot, 'package.json'), JSON.stringify({ name: '@sentry/react-native', version }));
  writeFileSync(uploaderPath, '#!/usr/bin/env node\n');
  return uploaderPath;
}

function listRelativeFiles(directoryPath: string, relativeDirectory = ''): string[] {
  return readdirSync(join(directoryPath, relativeDirectory), { withFileTypes: true }).flatMap((entry) => {
    const relativePath = join(relativeDirectory, entry.name);
    return entry.isDirectory() ? listRelativeFiles(directoryPath, relativePath) : [relativePath];
  });
}

afterEach(() => {
  while (createdDirectories.length > 0) {
    const directoryPath = createdDirectories.pop();
    if (directoryPath) {
      rmSync(directoryPath, { recursive: true, force: true });
    }
  }
});

describe('OTA source-map artifact validation', () => {
  it('rejects altered maps with identical IDs, altered assets and extra or missing files', () => {
    const fixture = createMobileFixture();
    const assetPath = join(fixture.outputDir, 'asset.png');
    writeFileSync(assetPath, 'original asset');
    const hashes = hashSourceMapExport(fixture.outputDir);
    expect(() => assertSourceMapExportHashes(fixture.outputDir, hashes)).not.toThrow();
    writeFileSync(assetPath, 'altered asset');
    expect(() => assertSourceMapExportHashes(fixture.outputDir, hashes)).toThrow('files differ');
    writeFileSync(assetPath, 'original asset');
    const originalMap = readFileSync(fixture.sourceMapPath);
    writeFileSync(
      fixture.sourceMapPath,
      JSON.stringify({ version: 3, sources: ['wrong.ts'], mappings: '', debugId: VALID_DEBUG_ID }),
    );
    expect(() => assertSourceMapExportHashes(fixture.outputDir, hashes)).toThrow('files differ');
    writeFileSync(fixture.sourceMapPath, originalMap);
    const extraPath = join(fixture.outputDir, 'extra.js');
    writeFileSync(extraPath, 'extra executable');
    expect(() => assertSourceMapExportHashes(fixture.outputDir, hashes)).toThrow('files differ');
    rmSync(extraPath);
    rmSync(assetPath);
    expect(() => assertSourceMapExportHashes(fixture.outputDir, hashes)).toThrow('files differ');
    expect(() => assertSourceMapExportHashes(fixture.outputDir, {})).toThrow('complete export hash manifest');
  });

  it.each(['hbc', 'js'] as const)('accepts a complete requested-platform %s bundle with a Debug ID', (extension) => {
    const fixture = createMobileFixture('ios', extension);
    expect(validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toEqual([
      {
        bundlePath: fixture.bundlePath,
        sourceMapPath: fixture.sourceMapPath,
        relativeBundlePath: fixture.relativeBundlePath,
        relativeSourceMapPath: `${fixture.relativeBundlePath}.map`,
        debugId: VALID_DEBUG_ID,
      },
    ]);
  });

  it('requires an output directory and Expo Metro metadata', () => {
    const fixture = createMobileFixture('ios');
    expect(() => validateSourceMapOutput(fixture.mobileDir, join(fixture.mobileDir, 'missing'), 'ios')).toThrow(
      'output directory does not exist',
    );

    writeFileSync(
      join(fixture.outputDir, 'metadata.json'),
      JSON.stringify({ version: 1, bundler: 'other', fileMetadata: {} }),
    );
    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toThrow(
      'Expo Metro metadata version 0',
    );
  });

  it('requires metadata.json to contain exactly the requested platform', () => {
    const fixture = createMobileFixture('ios');
    rewriteMetadata(fixture, {
      ios: { bundle: fixture.relativeBundlePath, assets: [] },
      android: { bundle: '_expo/static/js/android/entry-test.hbc', assets: [] },
    });
    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toThrow(
      'exactly the requested platform "ios"',
    );

    rewriteMetadata(fixture, { android: { bundle: fixture.relativeBundlePath, assets: [] } });
    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toThrow(
      'exactly the requested platform "ios"',
    );
  });

  it('rejects metadata bundle paths that escape the output directory', () => {
    const fixture = createMobileFixture('ios');
    writeFileSync(join(fixture.mobileDir, 'outside.hbc'), 'outside');
    rewriteMetadata(fixture, { ios: { bundle: '../outside.hbc', assets: [] } });
    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toThrow(
      'bundle path escapes the output directory',
    );
  });

  it('rejects metadata whose primary bundle is not executable', () => {
    const fixture = createMobileFixture('ios');
    const otherBundlePath = join(dirname(fixture.bundlePath), 'other.hbc');
    writeFileSync(otherBundlePath, `bytecode ${VALID_DEBUG_ID}`);
    writeFileSync(
      `${otherBundlePath}.map`,
      JSON.stringify({ version: 3, sources: [], mappings: '', debugId: VALID_DEBUG_ID }),
    );
    const nonBundlePath = join(dirname(fixture.bundlePath), 'not-an-upload-bundle.txt');
    writeFileSync(nonBundlePath, 'not an uploader bundle');
    rewriteMetadata(fixture, { ios: { bundle: '_expo/static/js/ios/not-an-upload-bundle.txt', assets: [] } });
    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toThrow(
      'metadata.json platform bundle must end in .js or .hbc',
    );
  });

  it('ignores Expo-copied public JavaScript that metadata does not declare executable', () => {
    const fixture = createMobileFixture('android');
    const publicWorkerPath = join(fixture.outputDir, 'wasm', 'board-render.worker.js');
    const publicGluePath = join(fixture.outputDir, 'wasm', 'board_renderer_wasm.js');
    mkdirSync(dirname(publicWorkerPath), { recursive: true });
    writeFileSync(publicWorkerPath, 'self.onmessage = () => {};');
    writeFileSync(publicGluePath, 'export default function init() {}');

    expect(validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'android')).toHaveLength(1);
  });

  it('validates metadata-declared executable assets when exact bundle/map pairs are present', () => {
    const fixture = createMobileFixture('ios');
    const relativeDomBundlePath = 'www.bundle/1234567890abcdef.js';
    const domBundlePath = join(fixture.outputDir, relativeDomBundlePath);
    mkdirSync(dirname(domBundlePath), { recursive: true });
    writeFileSync(domBundlePath, `bytecode ${VALID_DEBUG_ID}`);
    writeFileSync(
      `${domBundlePath}.map`,
      JSON.stringify({ version: 3, sources: [], mappings: '', debugId: VALID_DEBUG_ID }),
    );
    rewriteMetadata(fixture, {
      ios: {
        bundle: fixture.relativeBundlePath,
        assets: [
          { path: 'assets/image-hash', ext: 'png' },
          { path: relativeDomBundlePath, ext: 'js' },
          { path: 'www.bundle/component.html', ext: 'html' },
        ],
      },
    });
    mkdirSync(join(fixture.outputDir, 'assets'), { recursive: true });
    writeFileSync(join(fixture.outputDir, 'assets', 'image-hash'), 'image');
    mkdirSync(join(fixture.outputDir, 'www.bundle'), { recursive: true });
    writeFileSync(join(fixture.outputDir, 'www.bundle', 'component.html'), '<html></html>');

    expect(validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toHaveLength(2);
  });

  it('fails closed for Expo 57 DOM metadata whose independently hashed map is not an exact pair', () => {
    const fixture = createMobileFixture('ios');
    const relativeDomBundlePath = 'www.bundle/11111111111111111111111111111111.js';
    const relativeDomMapPath = 'www.bundle/22222222222222222222222222222222.map';
    mkdirSync(join(fixture.outputDir, 'www.bundle'), { recursive: true });
    writeFileSync(join(fixture.outputDir, relativeDomBundlePath), `bytecode ${VALID_DEBUG_ID}`);
    writeFileSync(
      join(fixture.outputDir, relativeDomMapPath),
      JSON.stringify({ version: 3, sources: [], mappings: '', debugId: VALID_DEBUG_ID }),
    );
    rewriteMetadata(fixture, {
      ios: {
        bundle: fixture.relativeBundlePath,
        // Expo 57 declares non-map DOM artifacts in metadata. Its map is
        // independently content-hashed and excluded from this assets array.
        assets: [
          { path: relativeDomBundlePath, ext: 'js' },
          { path: 'www.bundle/33333333333333333333333333333333.html', ext: 'html' },
        ],
      },
    });
    writeFileSync(join(fixture.outputDir, 'www.bundle', '33333333333333333333333333333333.html'), '<html></html>');

    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toThrow(
      `${relativeDomBundlePath}.map`,
    );
  });

  it('rejects zero, metadata-declared partial, and empty uploader groups', () => {
    const noBundleFixture = createMobileFixture('ios');
    rmSync(noBundleFixture.bundlePath);
    rmSync(noBundleFixture.sourceMapPath);
    expect(() => validateSourceMapOutput(noBundleFixture.mobileDir, noBundleFixture.outputDir, 'ios')).toThrow();

    const partialFixture = createMobileFixture('ios');
    const relativeOrphanPath = 'www.bundle/orphan.js';
    mkdirSync(dirname(join(partialFixture.outputDir, relativeOrphanPath)), { recursive: true });
    writeFileSync(join(partialFixture.outputDir, relativeOrphanPath), 'javascript');
    rewriteMetadata(partialFixture, {
      ios: {
        bundle: partialFixture.relativeBundlePath,
        assets: [{ path: relativeOrphanPath, ext: 'js' }],
      },
    });
    expect(() => validateSourceMapOutput(partialFixture.mobileDir, partialFixture.outputDir, 'ios')).toThrow(
      'Metadata-declared executable asset requires an exact adjacent source map',
    );

    const emptyMapFixture = createMobileFixture('ios');
    const relativeEmptyMapBundlePath = 'www.bundle/empty-map.js';
    const emptyMapBundlePath = join(emptyMapFixture.outputDir, relativeEmptyMapBundlePath);
    mkdirSync(dirname(emptyMapBundlePath), { recursive: true });
    writeFileSync(emptyMapBundlePath, `bytecode ${VALID_DEBUG_ID}`);
    writeFileSync(`${emptyMapBundlePath}.map`, '');
    rewriteMetadata(emptyMapFixture, {
      ios: {
        bundle: emptyMapFixture.relativeBundlePath,
        assets: [{ path: relativeEmptyMapBundlePath, ext: 'js' }],
      },
    });
    expect(() => validateSourceMapOutput(emptyMapFixture.mobileDir, emptyMapFixture.outputDir, 'ios')).toThrow(
      'Source map is empty',
    );

    const emptyBundleFixture = createMobileFixture('ios');
    const relativeEmptyBundlePath = 'www.bundle/empty-bundle.js';
    const emptyBundlePath = join(emptyBundleFixture.outputDir, relativeEmptyBundlePath);
    mkdirSync(dirname(emptyBundlePath), { recursive: true });
    writeFileSync(emptyBundlePath, '');
    writeFileSync(
      `${emptyBundlePath}.map`,
      JSON.stringify({ version: 3, sources: [], mappings: '', debugId: VALID_DEBUG_ID }),
    );
    rewriteMetadata(emptyBundleFixture, {
      ios: {
        bundle: emptyBundleFixture.relativeBundlePath,
        assets: [{ path: relativeEmptyBundlePath, ext: 'js' }],
      },
    });
    expect(() => validateSourceMapOutput(emptyBundleFixture.mobileDir, emptyBundleFixture.outputDir, 'ios')).toThrow(
      'Bundle is empty',
    );
  });

  it('rejects invalid maps for metadata-declared executable DOM assets', () => {
    const fixture = createMobileFixture('ios');
    const relativeDomBundlePath = 'www.bundle/invalid.js';
    const domBundlePath = join(fixture.outputDir, relativeDomBundlePath);
    mkdirSync(dirname(domBundlePath), { recursive: true });
    writeFileSync(domBundlePath, `bytecode ${VALID_DEBUG_ID}`);
    writeFileSync(`${domBundlePath}.map`, JSON.stringify({ version: 3, debugId: 'invalid' }));
    rewriteMetadata(fixture, {
      ios: {
        bundle: fixture.relativeBundlePath,
        assets: [{ path: relativeDomBundlePath, ext: 'js' }],
      },
    });

    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'ios')).toThrow('no valid Debug ID');
  });

  it('rejects metadata-declared orphan maps, path escapes, symlinks, duplicates, and collisions', () => {
    const orphanMapFixture = createMobileFixture('ios');
    const relativeOrphanMapPath = 'www.bundle/orphan.js.map';
    mkdirSync(join(orphanMapFixture.outputDir, 'www.bundle'), { recursive: true });
    writeFileSync(join(orphanMapFixture.outputDir, relativeOrphanMapPath), '{}');
    rewriteMetadata(orphanMapFixture, {
      ios: {
        bundle: orphanMapFixture.relativeBundlePath,
        assets: [{ path: relativeOrphanMapPath, ext: 'map' }],
      },
    });
    expect(() => validateSourceMapOutput(orphanMapFixture.mobileDir, orphanMapFixture.outputDir, 'ios')).toThrow(
      'source map has no matching executable',
    );

    const escapeFixture = createMobileFixture('ios');
    writeFileSync(join(escapeFixture.mobileDir, 'outside.js'), 'outside');
    rewriteMetadata(escapeFixture, {
      ios: {
        bundle: escapeFixture.relativeBundlePath,
        assets: [{ path: '../outside.js', ext: 'js' }],
      },
    });
    expect(() => validateSourceMapOutput(escapeFixture.mobileDir, escapeFixture.outputDir, 'ios')).toThrow(
      'escapes the output directory',
    );

    const symlinkFixture = createMobileFixture('ios');
    const realAssetPath = join(symlinkFixture.outputDir, 'www.bundle', 'real.js');
    const symlinkAssetPath = join(symlinkFixture.outputDir, 'www.bundle', 'linked.js');
    mkdirSync(dirname(realAssetPath), { recursive: true });
    writeFileSync(realAssetPath, 'real');
    symlinkSync(realAssetPath, symlinkAssetPath);
    rewriteMetadata(symlinkFixture, {
      ios: {
        bundle: symlinkFixture.relativeBundlePath,
        assets: [{ path: 'www.bundle/linked.js', ext: 'js' }],
      },
    });
    expect(() => validateSourceMapOutput(symlinkFixture.mobileDir, symlinkFixture.outputDir, 'ios')).toThrow(
      'contains a symbolic link',
    );

    const duplicateFixture = createMobileFixture('ios');
    rewriteMetadata(duplicateFixture, {
      ios: {
        bundle: duplicateFixture.relativeBundlePath,
        assets: [{ path: duplicateFixture.relativeBundlePath, ext: 'hbc' }],
      },
    });
    expect(() => validateSourceMapOutput(duplicateFixture.mobileDir, duplicateFixture.outputDir, 'ios')).toThrow(
      'duplicate path',
    );

    const collisionFixture = createMobileFixture('ios');
    const lowerCasePath = 'www.bundle/chunk.js';
    const upperCasePath = 'www.bundle/CHUNK.js';
    mkdirSync(join(collisionFixture.outputDir, 'www.bundle'), { recursive: true });
    writeFileSync(join(collisionFixture.outputDir, lowerCasePath), 'lower');
    writeFileSync(join(collisionFixture.outputDir, upperCasePath), 'upper');
    rewriteMetadata(collisionFixture, {
      ios: {
        bundle: collisionFixture.relativeBundlePath,
        assets: [
          { path: lowerCasePath, ext: 'js' },
          { path: upperCasePath, ext: 'js' },
        ],
      },
    });
    expect(() => validateSourceMapOutput(collisionFixture.mobileDir, collisionFixture.outputDir, 'ios')).toThrow(
      'paths collide',
    );
  });

  it('rejects missing, malformed, and inconsistent Debug IDs', () => {
    const fixture = createMobileFixture('android');
    writeFileSync(fixture.sourceMapPath, JSON.stringify({ version: 3, mappings: '' }));
    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'android')).toThrow('no valid Debug ID');

    writeFileSync(fixture.sourceMapPath, JSON.stringify({ version: 3, debugId: 'not-a-debug-id' }));
    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'android')).toThrow('no valid Debug ID');

    writeFileSync(
      fixture.sourceMapPath,
      JSON.stringify({ version: 3, debugId: VALID_DEBUG_ID, debug_id: '87654321-4321-4abc-9def-1234567890ab' }),
    );
    expect(() => validateSourceMapOutput(fixture.mobileDir, fixture.outputDir, 'android')).toThrow(
      'mismatched debugId and debug_id',
    );
  });
});

describe('official Sentry uploader invocation', () => {
  it.each(['7.11.0', '8.24.0', '8.28.0', '8.32.0', '8.33.0', '8.35.0', '8.37.0'])(
    'accepts the audited Sentry React Native uploader %s',
    (version) => {
      const fixture = createMobileFixture();
      const uploaderPath = installFixtureSentryUploader(fixture, version);
      if (
        version === '8.24.0' ||
        version === '8.28.0' ||
        version === '8.32.0' ||
        version === '8.33.0' ||
        version === '8.35.0' ||
        version === '8.37.0'
      ) {
        // Only the SDK owns this dependency; resolving from mobile would fail
        // under pnpm's isolated linker even though the real uploader can load it.
        const delegatedUploaderPath = join(
          dirname(dirname(uploaderPath)),
          'node_modules',
          '@sentry',
          'expo-upload-sourcemaps',
          'cli.js',
        );
        mkdirSync(dirname(delegatedUploaderPath), { recursive: true });
        writeFileSync(delegatedUploaderPath, '#!/usr/bin/env node\n');
      }
      expect(resolveInstalledSentryUploader(fixture.mobileDir)).toBe(uploaderPath);
    },
  );

  it.each(['7.12.0', '8.25.0'])('rejects an unaudited SDK %s', (version) => {
    const fixture = createMobileFixture();
    installFixtureSentryUploader(fixture, version);
    expect(() => resolveInstalledSentryUploader(fixture.mobileDir)).toThrow(
      `Unsupported @sentry/react-native version ${version}; audited versions: 7.11.0, 8.24.0, 8.28.0, 8.32.0, 8.33.0, 8.35.0, 8.37.0.`,
    );
  });

  it.each(['8.24.0', '8.32.0', '8.33.0', '8.35.0', '8.37.0'])(
    'rejects SDK %s when its delegated uploader is missing',
    (version) => {
      const fixture = createMobileFixture();
      installFixtureSentryUploader(fixture, version);
      expect(() => resolveInstalledSentryUploader(fixture.mobileDir)).toThrow(
        'Official Sentry Expo source-map uploader dependency @sentry/expo-upload-sourcemaps is missing',
      );
    },
  );

  it.each([
    ['.github/workflows/mobile-ota-production.yml', 'Validate Sentry uploader support before publishing'],
    ['.github/workflows/mobile-ota-backport.yml', 'Validate anchored Sentry uploader support'],
  ])('checks the actual installed mobile SDK with the %s preflight command', (workflowPath, stepName) => {
    const uploaderPath = resolveInstalledSentryUploader(join(REPO_ROOT, 'packages', 'mobile'));
    const step = workflowStep(readRepositoryFile(workflowPath), stepName);
    const command = /--eval '([^']+)'/.exec(step)?.[1];
    expect(command).toBeDefined();
    const preflight = spawnSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', command ?? ''], {
      cwd: REPO_ROOT,
      env: processEnv({ PATH: process.env.PATH }),
      encoding: 'utf8',
    });
    expect(preflight.error).toBeUndefined();
    expect(preflight.status, preflight.stderr).toBe(0);
    expect(preflight.stdout.trim()).toBe(uploaderPath);
  });

  it.each(['ios', 'android'] as const)(
    'runs the validated CLI for every %s pair and propagates CLI failures',
    (platform) => {
      const fixture = createMobileFixture(platform);
      const originalSourceMap = readFileSync(fixture.sourceMapPath, 'utf8');
      const relativeJsBundlePath = 'www.bundle/component.js';
      const jsBundlePath = join(fixture.outputDir, relativeJsBundlePath);
      mkdirSync(dirname(jsBundlePath), { recursive: true });
      writeFileSync(jsBundlePath, `component bundle\n//# debugId=${VALID_DEBUG_ID}`);
      writeFileSync(`${jsBundlePath}.map`, originalSourceMap);
      rewriteMetadata(fixture, {
        [platform]: {
          bundle: fixture.relativeBundlePath,
          assets: [{ path: relativeJsBundlePath, ext: 'js' }],
        },
      });
      const invocationLogPath = join(fixture.mobileDir, 'cli-invocations.jsonl');
      const fakeCliPath = join(fixture.mobileDir, 'fake-sentry-cli');
      writeFileSync(
        fakeCliPath,
        `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const args = process.argv.slice(2);
const sourceMaps = args.filter(argument => argument.endsWith('.map')).map(sourceMapPath => JSON.parse(readFileSync(sourceMapPath, 'utf8')));
appendFileSync(process.env.SENTRY_TEST_INVOCATIONS_PATH, JSON.stringify({ args, sourceMaps, org: process.env.SENTRY_ORG, project: process.env.SENTRY_PROJECT, url: process.env.SENTRY_URL, release: process.env.SENTRY_RELEASE, dist: process.env.SENTRY_DIST }) + '\\n');
process.exit(Number(process.env.SENTRY_TEST_EXIT_CODE));
`,
        { mode: 0o755 },
      );
      const uploaderPath = resolveInstalledSentryUploader(join(REPO_ROOT, 'packages', 'mobile'));
      let cliExitCode = 0;
      const dependencies: UploadSourceMapsDependencies = {
        resolveUploader: () => uploaderPath,
        // One real subprocess per call; the retry policy has its own tests.
        retryDelaysMs: [],
        resolveCli: () => fakeCliPath,
        spawnUploader: (executable, args, options) => {
          // Only the injected test CLI writes these offline invocation receipts.
          // Production retains its installed binary resolver and fixed environment.
          return spawnSync(executable, args, {
            ...options,
            stdio: 'pipe',
            env: {
              ...options.env,
              SENTRY_TEST_INVOCATIONS_PATH: invocationLogPath,
              SENTRY_TEST_EXIT_CODE: String(cliExitCode),
            },
          });
        },
      };
      const options = {
        platform,
        mobileDir: fixture.mobileDir,
        outputDir: fixture.outputDir,
        environment: processEnv({
          PATH: process.env.PATH,
          SENTRY_AUTH_TOKEN: 'offline-test-token',
          SENTRY_RELEASE: 'untrusted-release',
          SENTRY_DIST: 'untrusted-dist',
        }),
      };
      expect(uploadMobileSourceMaps(options, dependencies)).toHaveLength(2);
      const invocations = readFileSync(invocationLogPath, 'utf8')
        .trim()
        .split('\n')
        .map(
          (entry) =>
            JSON.parse(entry) as {
              args: string[];
              sourceMaps: { debug_id: string }[];
              org: string;
              project: string;
              url: string;
              release?: string;
              dist?: string;
            },
        );
      expect(invocations).toHaveLength(2);
      for (const invocation of invocations) {
        expect(invocation.args.slice(0, 4)).toEqual(['sourcemaps', 'upload', '--wait', '--strict']);
        expect(invocation.sourceMaps).toEqual([expect.objectContaining({ debug_id: VALID_DEBUG_ID })]);
        expect(invocation).toMatchObject({ org: 'boardsesh', project: 'boardsesh', url: 'https://sentry.io/' });
        expect(invocation.release).toBeUndefined();
        expect(invocation.dist).toBeUndefined();
        if (invocation.args.some((argument) => argument.endsWith('.hbc'))) {
          expect(invocation.args).toContain('--debug-id-reference');
        } else {
          expect(invocation.args).not.toContain('--debug-id-reference');
        }
      }
      cliExitCode = 17;
      expect(() => uploadMobileSourceMaps(options, dependencies)).toThrow(
        /Sentry CLI uploader failed with exit code 17/,
      );
      expect(readFileSync(fixture.sourceMapPath, 'utf8')).toBe(originalSourceMap);
      expect(readFileSync(`${jsBundlePath}.map`, 'utf8')).toBe(originalSourceMap);
    },
  );

  it('reports missing mobile directories and installed uploader files clearly', () => {
    const fixture = createMobileFixture();
    const sentryRoot = join(fixture.mobileDir, 'node_modules', '@sentry', 'react-native');
    mkdirSync(sentryRoot, { recursive: true });
    writeFileSync(
      join(sentryRoot, 'package.json'),
      JSON.stringify({ name: '@sentry/react-native', version: '7.11.0' }),
    );

    expect(() => resolveInstalledSentryUploader(join(fixture.mobileDir, 'missing'))).toThrow(
      'Mobile directory does not exist or is not a directory',
    );
    expect(() => resolveInstalledSentryUploader(fixture.mobileDir)).toThrow(
      'Official Sentry Expo source-map uploader is missing',
    );
  });

  it('fixes org/project/url and removes release, dist, and CLI overrides', () => {
    const environment = createSentryUploadEnvironment(
      processEnv({
        SENTRY_AUTH_TOKEN: ' token ',
        SENTRY_ORG: 'wrong',
        SENTRY_PROJECT: 'wrong',
        SENTRY_URL: 'https://wrong.invalid/',
        SENTRY_RELEASE: 'synthetic-release',
        SENTRY_DIST: 'synthetic-dist',
        SENTRY_CLI_EXECUTABLE: '/tmp/untrusted-cli',
      }),
    );
    expect(environment).toMatchObject({
      SENTRY_AUTH_TOKEN: 'token',
      SENTRY_ORG: 'boardsesh',
      SENTRY_PROJECT: 'boardsesh',
      SENTRY_URL: 'https://sentry.io/',
    });
    expect(environment.SENTRY_RELEASE).toBeUndefined();
    expect(environment.SENTRY_DIST).toBeUndefined();
    expect(environment.SENTRY_CLI_EXECUTABLE).toBeUndefined();
  });

  it('requires the auth token before starting the uploader', () => {
    expect(() => createSentryUploadEnvironment(processEnv({}))).toThrow('SENTRY_AUTH_TOKEN is required');
  });

  it('fails validation before resolving or starting the official uploader', () => {
    const fixture = createMobileFixture('ios');
    rmSync(fixture.sourceMapPath);
    let resolverCalled = false;
    let spawnCalled = false;

    expect(() =>
      uploadMobileSourceMaps(
        {
          platform: 'ios',
          mobileDir: fixture.mobileDir,
          outputDir: fixture.outputDir,
          environment: processEnv({ SENTRY_AUTH_TOKEN: 'secret-token' }),
        },
        {
          resolveCli: () => '/fake/sentry-cli',
          resolveUploader: () => {
            resolverCalled = true;
            return join(fixture.mobileDir, 'fake-uploader.js');
          },
          spawnUploader: () => {
            spawnCalled = true;
            return { status: 0 };
          },
        },
      ),
    ).toThrow('Primary OTA bundle requires an exact adjacent source map');
    expect(resolverCalled).toBe(false);
    expect(spawnCalled).toBe(false);
  });

  it('surfaces uploader startup errors and cleans its temporary directories', () => {
    const fixture = createMobileFixture('ios');
    let temporaryWorkingDirectory: string | undefined;
    let stagingDirectory: string | undefined;

    expect(() =>
      uploadMobileSourceMaps(
        {
          platform: 'ios',
          mobileDir: fixture.mobileDir,
          outputDir: fixture.outputDir,
          environment: processEnv({ SENTRY_AUTH_TOKEN: 'secret-token' }),
        },
        {
          resolveCli: () => '/fake/sentry-cli',
          resolveUploader: () => join(fixture.mobileDir, 'fake-uploader.js'),
          spawnUploader: (_executable, args, options) => {
            temporaryWorkingDirectory = options.cwd;
            stagingDirectory = join(dirname(options.cwd), 'artifacts');
            return { status: null, error: new Error('spawn EACCES') };
          },
        },
      ),
    ).toThrow('Could not start the Sentry CLI uploader: spawn EACCES');
    expect(existsSync(temporaryWorkingDirectory ?? '')).toBe(false);
    expect(existsSync(stagingDirectory ?? '')).toBe(false);
  });

  it('surfaces nonzero uploader exits and cleans its temporary directories', () => {
    const fixture = createMobileFixture('android');
    let temporaryWorkingDirectory: string | undefined;
    let stagingDirectory: string | undefined;

    expect(() =>
      uploadMobileSourceMaps(
        {
          platform: 'android',
          mobileDir: fixture.mobileDir,
          outputDir: fixture.outputDir,
          environment: processEnv({ SENTRY_AUTH_TOKEN: 'secret-token' }),
        },
        {
          resolveCli: () => '/fake/sentry-cli',
          resolveUploader: () => join(fixture.mobileDir, 'fake-uploader.js'),
          retryDelaysMs: [],
          spawnUploader: (_executable, args, options) => {
            temporaryWorkingDirectory = options.cwd;
            stagingDirectory = join(dirname(options.cwd), 'artifacts');
            return { status: 17 };
          },
        },
      ),
    ).toThrow('Sentry CLI uploader failed with exit code 17');
    expect(existsSync(temporaryWorkingDirectory ?? '')).toBe(false);
    expect(existsSync(stagingDirectory ?? '')).toBe(false);
  });

  it('retries a nonzero uploader exit against the same staged files, waiting 15 s then 45 s', () => {
    const fixture = createMobileFixture('ios');
    const exitCodes = [1, 1, 0];
    const stagingDirectories: string[] = [];
    const waits: number[] = [];

    expect(
      uploadMobileSourceMaps(
        {
          platform: 'ios',
          mobileDir: fixture.mobileDir,
          outputDir: fixture.outputDir,
          environment: processEnv({ SENTRY_AUTH_TOKEN: 'secret-token' }),
        },
        {
          resolveCli: () => '/fake/sentry-cli',
          resolveUploader: () => join(fixture.mobileDir, 'fake-uploader.js'),
          sleepSync: (milliseconds) => waits.push(milliseconds),
          spawnUploader: (_executable, args) => {
            const stagingDirectory = dirname(args[args.length - 1]!);
            expect(readdirSync(stagingDirectory, { recursive: true }).length).toBeGreaterThan(0);
            stagingDirectories.push(stagingDirectory);
            return { status: exitCodes.shift() ?? 99 };
          },
        },
      ),
    ).toHaveLength(1);
    expect(stagingDirectories).toHaveLength(3);
    expect(new Set(stagingDirectories).size).toBe(1);
    expect(waits).toEqual([...SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS]);
    expect(SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS).toEqual([15_000, 45_000]);
  });

  it('cuts each attempt at 8 minutes and retries an attempt that timed out', () => {
    const fixture = createMobileFixture('android');
    const timeouts: number[] = [];
    const results = [
      { status: null, error: Object.assign(new Error('spawnSync node ETIMEDOUT'), { code: 'ETIMEDOUT' }) },
      { status: 0 },
    ];
    const waits: number[] = [];

    uploadMobileSourceMaps(
      {
        platform: 'android',
        mobileDir: fixture.mobileDir,
        outputDir: fixture.outputDir,
        environment: processEnv({ SENTRY_AUTH_TOKEN: 'secret-token' }),
      },
      {
        resolveCli: () => '/fake/sentry-cli',
        resolveUploader: () => join(fixture.mobileDir, 'fake-uploader.js'),
        sleepSync: (milliseconds) => waits.push(milliseconds),
        spawnUploader: (_executable, _args, options) => {
          timeouts.push(options.timeout);
          expect(options.killSignal).toBe('SIGTERM');
          return results.shift() ?? { status: 99 };
        },
      },
    );
    expect(timeouts).toEqual([SOURCE_MAP_UPLOAD_ATTEMPT_TIMEOUT_MS, SOURCE_MAP_UPLOAD_ATTEMPT_TIMEOUT_MS]);
    expect(SOURCE_MAP_UPLOAD_ATTEMPT_TIMEOUT_MS).toBe(8 * 60_000);
    expect(waits).toEqual([SOURCE_MAP_UPLOAD_RETRY_DELAYS_MS[0]]);

    expect(() =>
      uploadMobileSourceMaps(
        {
          platform: 'android',
          mobileDir: fixture.mobileDir,
          outputDir: fixture.outputDir,
          environment: processEnv({ SENTRY_AUTH_TOKEN: 'secret-token' }),
        },
        {
          resolveCli: () => '/fake/sentry-cli',
          resolveUploader: () => join(fixture.mobileDir, 'fake-uploader.js'),
          sleepSync: () => {},
          spawnUploader: () => ({
            status: null,
            error: Object.assign(new Error('spawnSync node ETIMEDOUT'), { code: 'ETIMEDOUT' }),
          }),
        },
      ),
    ).toThrow('Sentry CLI uploader timed out after 8 minutes.');
  });

  it('gives up after three nonzero exits and does not retry an uploader that cannot start', () => {
    const fixture = createMobileFixture('android');
    const uploadOptions = {
      platform: 'android' as const,
      mobileDir: fixture.mobileDir,
      outputDir: fixture.outputDir,
      environment: processEnv({ SENTRY_AUTH_TOKEN: 'secret-token' }),
    };
    let exits = 0;
    expect(() =>
      uploadMobileSourceMaps(uploadOptions, {
        resolveCli: () => '/fake/sentry-cli',
        resolveUploader: () => join(fixture.mobileDir, 'fake-uploader.js'),
        sleepSync: () => {},
        spawnUploader: () => {
          exits += 1;
          return { status: 1 };
        },
      }),
    ).toThrow('Sentry CLI uploader failed with exit code 1');
    expect(exits).toBe(3);

    let starts = 0;
    expect(() =>
      uploadMobileSourceMaps(uploadOptions, {
        resolveCli: () => '/fake/sentry-cli',
        resolveUploader: () => join(fixture.mobileDir, 'fake-uploader.js'),
        sleepSync: () => {},
        spawnUploader: () => {
          starts += 1;
          return { status: null, error: new Error('spawn node ENOENT') };
        },
      }),
    ).toThrow('Could not start the Sentry CLI uploader: spawn node ENOENT');
    expect(starts).toBe(1);
  });

  it('stages exactly declared executable groups, uses a fresh cwd, and cleans only its temporary root', () => {
    const fixture = createMobileFixture('android');
    const fakeUploaderPath = join(fixture.mobileDir, 'fake-uploader.js');
    const relativeDomBundlePath = 'www.bundle/component.js';
    const domBundlePath = join(fixture.outputDir, relativeDomBundlePath);
    const publicWorkerPath = join(fixture.outputDir, 'wasm', 'board-render.worker.js');
    mkdirSync(dirname(domBundlePath), { recursive: true });
    mkdirSync(dirname(publicWorkerPath), { recursive: true });
    writeFileSync(domBundlePath, `bytecode ${VALID_DEBUG_ID}`);
    writeFileSync(
      `${domBundlePath}.map`,
      JSON.stringify({ version: 3, sources: [], mappings: '', debugId: VALID_DEBUG_ID }),
    );
    writeFileSync(publicWorkerPath, 'unmapped public worker');
    rewriteMetadata(fixture, {
      android: {
        bundle: fixture.relativeBundlePath,
        assets: [{ path: relativeDomBundlePath, ext: 'js' }],
      },
    });
    let invocation:
      | {
          executable: string;
          args: string[];
          cwd: string;
          environment: NodeJS.ProcessEnv;
          cwdEntries: string[];
          stagedFiles: string[];
        }
      | undefined;
    let invocationCount = 0;

    const validatedArtifacts = uploadMobileSourceMaps(
      {
        platform: 'android',
        mobileDir: fixture.mobileDir,
        outputDir: fixture.outputDir,
        environment: processEnv({
          SENTRY_AUTH_TOKEN: 'secret-token',
          SENTRY_RELEASE: 'remove-me',
          SENTRY_DIST: 'remove-me-too',
        }),
      },
      {
        resolveCli: () => '/fake/sentry-cli',
        resolveUploader: () => fakeUploaderPath,
        spawnUploader: (executable, args, options) => {
          invocationCount += 1;
          invocation = {
            executable,
            args,
            cwd: options.cwd,
            environment: options.env,
            cwdEntries: readdirSync(options.cwd),
            stagedFiles: listRelativeFiles(join(dirname(options.cwd), 'artifacts')).sort(),
          };
          writeFileSync(args.at(-1) ?? '', 'mutated staged map');
          return { status: 0 };
        },
      },
    );

    // The official uploader accepts one staging directory. One invocation must
    // therefore contain every pair validation accepted, rather than silently
    // dropping a pair or launching a partially independent upload.
    expect(invocationCount).toBe(2);
    expect(validatedArtifacts).toHaveLength(2);
    expect(invocation).toBeDefined();
    expect(invocation?.executable).toBe('/fake/sentry-cli');
    expect(invocation?.args.slice(0, 4)).toEqual(['sourcemaps', 'upload', '--wait', '--strict']);
    expect(invocation?.args[1]).not.toBe(fixture.outputDir);
    expect(invocation?.cwdEntries).toEqual([]);
    expect(invocation?.stagedFiles).toEqual(
      [
        fixture.relativeBundlePath,
        `${fixture.relativeBundlePath}.map`,
        relativeDomBundlePath,
        `${relativeDomBundlePath}.map`,
      ].sort(),
    );
    expect(invocation?.environment.SENTRY_AUTH_TOKEN).toBe('secret-token');
    expect(invocation?.environment.SENTRY_RELEASE).toBeUndefined();
    expect(invocation?.environment.SENTRY_DIST).toBeUndefined();
    expect(invocation?.cwd).toContain('boardsesh-sentry-upload-');
    expect(existsSync(invocation?.cwd ?? '')).toBe(false);
    expect(existsSync(invocation?.args[1] ?? '')).toBe(false);
    expect(existsSync(fixture.outputDir)).toBe(true);
    expect(existsSync(publicWorkerPath)).toBe(true);
    expect(readFileSync(fixture.sourceMapPath, 'utf8')).toContain(VALID_DEBUG_ID);
  });
});

describe('source-map CLI arguments', () => {
  it('requires one native platform', () => {
    expect(parseUploadArgs(['--platform', 'ios'])).toBe('ios');
    expect(parseUploadArgs(['-p', 'ios'])).toBe('ios');
    expect(parseUploadArgs(['--platform=android'])).toBe('android');
    expect(() => parseUploadArgs([])).toThrow('--platform is required');
    expect(() => parseUploadArgs(['--platform', 'all'])).toThrow('--platform is required');
    expect(() => parseUploadArgs(['--other'])).toThrow('Unknown argument');
  });
});
