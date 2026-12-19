import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { isCppBetaStickerSource } from './cpp-beta-sticker';
import { canonicalJson } from './screenshot-fixtures';
import { isReplayCapturePath } from './screenshot-capture-source';
import { cppStoryCaptures, cppStoryRecipes } from './mobile-visual-stories';
import { readCppPage, resolveCppRecipes, type CppTarget } from './screenshot-cpp';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const digest = (bytes: string | Buffer) => createHash('sha256').update(bytes).digest('hex');
export interface CppStoryCapture {
  version: 1;
  kind: 'view-stories';
  target: CppTarget;
  sourceSha256: string;
  locale: string;
  device: string;
  theme: 'dark' | 'light';
  variant: 'liquidGlass' | 'material';
  renderMode: string;
  captures: Array<{ name: string; storyId: string; nativeActivityBoard?: string; sha256: string }>;
}

/** The native Island thumbnail is served from the page's pinned backend replay. */
export function isCppStorySource(path: string) {
  return (
    path === 'packages/shared-schema/src/caption-climb-match.ts' ||
    isReplayCapturePath(path) ||
    isCppBetaStickerSource(path) ||
    /^app-stores\/apple\/cpp-fixtures\/[^/]+\.json$/.test(path)
  );
}

/** Hash the actual checkout, including new source files, rather than claiming a backend recording. */
export function cppStorySourceSha256(root = ROOT, include = isCppStorySource): string {
  const paths = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', '-z'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  })
    .split('\0')
    .filter((path) => include(path) && existsSync(join(root, path)));
  if (!paths.length) {
    throw new Error('No story capture sources found');
  }
  return digest(
    canonicalJson(
      Object.fromEntries([...new Set(paths)].sort().map((path) => [path, digest(readFileSync(join(root, path)))])),
    ),
  );
}

export function createCppStoryCapture(
  options: Omit<CppStoryCapture, 'version' | 'kind' | 'captures'>,
  rawDirectory: string,
): CppStoryCapture {
  const captures = cppStoryCaptures(readCppPage(options.target), options.device.startsWith('ipad-') ? 'ipad' : 'phone');
  return {
    version: 1,
    kind: 'view-stories',
    ...options,
    captures: captures.map((capture) => ({
      ...capture,
      sha256: digest(readFileSync(join(rawDirectory, capture.name + '.png'))),
    })),
  };
}

/** Require the exact scene inventory, source bytes, locale/device and captured PNGs. */
export function assertCppStoryCapture(
  candidate: unknown,
  expected: { target: CppTarget; locale: string; device: string; sourceSha256: string },
  rawDirectory: string,
): asserts candidate is CppStoryCapture {
  if (!candidate || typeof candidate !== 'object') {
    throw new Error('Missing CPP story provenance');
  }
  const capture = candidate as CppStoryCapture;
  if (
    capture.kind !== 'view-stories' ||
    capture.version !== 1 ||
    capture.target !== expected.target ||
    capture.locale !== expected.locale ||
    capture.device !== expected.device ||
    capture.sourceSha256 !== expected.sourceSha256 ||
    !/^[a-f0-9]{64}$/.test(capture.sourceSha256) ||
    !['dark', 'light'].includes(capture.theme) ||
    !['liquidGlass', 'material'].includes(capture.variant) ||
    !['classic', 'aura'].includes(capture.renderMode)
  ) {
    throw new Error('Stale or invalid CPP story provenance');
  }
  const rebuilt = createCppStoryCapture(
    { ...expected, theme: capture.theme, variant: capture.variant, renderMode: capture.renderMode },
    rawDirectory,
  );
  if (canonicalJson(candidate) !== canonicalJson(rebuilt)) {
    throw new Error('CPP story scene or pixel provenance changed');
  }
}

/** Recorded replays include unused native scenes. View stories capture the exact
 * input set for the current recipes and obtain physical cards separately. */
export function resolveCppFrameInput(
  input: string,
  names: readonly string[],
  expected: Pick<CppStoryCapture, 'target' | 'locale' | 'device'>,
) {
  const page = readCppPage(expected.target);
  const proof: unknown = JSON.parse(readFileSync(join(input, 'cpp-capture.json'), 'utf8'));
  if (!proof || typeof proof !== 'object' || !('target' in proof) || proof.target !== expected.target) {
    throw new Error('CPP raw captures lack target and fixture provenance');
  }
  if ('kind' in proof && proof.kind === 'view-stories') {
    assertCppStoryCapture(proof, { ...expected, sourceSha256: cppStorySourceSha256() }, input);
    const required = proof.captures.map(({ name }) => name + '.png').sort();
    const actual = [...names].sort();
    if (actual.length !== required.length || required.some((name, index) => actual[index] !== name)) {
      throw new Error(`Incomplete CPP story capture: expected ${required.join(', ')}; found ${actual.join(', ')}`);
    }
    return {
      recipes: cppStoryRecipes(page, expected.device.startsWith('ipad-') ? 'ipad' : 'phone'),
      provenance: { storyCapture: proof },
    };
  }
  if ('kind' in proof || !('verified' in proof)) {
    throw new Error('Unknown CPP capture provenance');
  }
  // A first recording is diagnostic only. Never copy a fixture pin from
  // unverified input into the presentation used by the upload gate.
  const fixtureSha256 = 'fixtureSha256' in proof ? proof.fixtureSha256 : undefined;
  if (fixtureSha256 !== undefined && (typeof fixtureSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(fixtureSha256))) {
    throw new Error('Invalid CPP recording fixture pin');
  }
  if (proof.verified !== (fixtureSha256 !== undefined)) {
    throw new Error('Invalid CPP recording verification');
  }
  return { recipes: resolveCppRecipes(page, expected.device, names), provenance: { fixtureSha256 } };
}
