import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { PARTNER_RENDER_VERSION } from '../packages/shared/board-render/src/generated/partner-render-version';
import { BOARD_RENDER_VERSION } from '../packages/shared/board-render/src/generated/render-version';
import {
  BOARD_ART_GEOMETRY_ROOT,
  checkBoardRenderVersion,
  checkPartnerRenderVersion,
  computeBoardRenderVersion,
  computePartnerRenderVersion,
  GENERATED_PARTNER_VERSION_FILE,
  GENERATED_VERSION_FILE,
  listPartnerBadgeFiles,
  OPAQUE_RENDER_INPUTS,
  PARTNER_BADGE_MANIFEST,
  PARTNER_BADGE_ROOT,
  PARTNER_RENDER_INPUTS,
  partnerRenderVersionModuleSource,
  renderVersionModuleSource,
} from './generate-board-render-version';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

const scratchRoots: string[] = [];
afterAll(() => {
  for (const scratchRoot of scratchRoots) {
    rmSync(scratchRoot, { recursive: true, force: true });
  }
});

/** The badge manifest and the badge files it lists, repo-relative. */
const PARTNER_BADGE_FILES = [
  PARTNER_BADGE_MANIFEST,
  ...listPartnerBadgeFiles(REPO_ROOT).map((fileName) => `${PARTNER_BADGE_ROOT}/${fileName}`),
];

/**
 * A throwaway tree carrying the real opaque inputs, the partner inputs, the
 * badge manifest and its badges, and one stand-in traced-art shard. It has no
 * board photos, so its version legitimately differs from the repo's — these
 * tests are about which inputs reach the digest, not the value.
 */
function scratchTree({ geometryShard }: { geometryShard: string | null }): string {
  const scratchRoot = mkdtempSync(path.join(tmpdir(), 'board-render-version-'));
  scratchRoots.push(scratchRoot);
  for (const relativePath of [...OPAQUE_RENDER_INPUTS, ...PARTNER_RENDER_INPUTS, ...PARTNER_BADGE_FILES]) {
    const target = path.join(scratchRoot, relativePath);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, readFileSync(path.join(REPO_ROOT, relativePath)));
  }
  if (geometryShard !== null) {
    const shardTarget = path.join(scratchRoot, BOARD_ART_GEOMETRY_ROOT, 'kilter', '1-10.cjs');
    mkdirSync(path.dirname(shardTarget), { recursive: true });
    writeFileSync(shardTarget, geometryShard);
  }
  return scratchRoot;
}

/**
 * Append bytes to one file of a scratch tree, the smallest edit that changes its
 * hash. JSON gets trailing whitespace so the manifest still parses.
 */
function touch(scratchRoot: string, relativePath: string): void {
  const target = path.join(scratchRoot, relativePath);
  const suffix = relativePath.endsWith('.json') ? '\n ' : '\nchanged-render-input';
  writeFileSync(target, Buffer.concat([readFileSync(target), Buffer.from(suffix)]));
}

describe('computeBoardRenderVersion', () => {
  it('is stable across two runs over the same tree', () => {
    expect(computeBoardRenderVersion(REPO_ROOT)).toBe(computeBoardRenderVersion(REPO_ROOT));
  });

  it('emits a 12-char lowercase hex digest', () => {
    expect(computeBoardRenderVersion(REPO_ROOT)).toMatch(/^[0-9a-f]{12}$/);
  });

  it('matches the committed constant', () => {
    // The same gate as the `board-render-version` CI guard step, run again here so a
    // stale constant is a red test locally and not only in CI.
    expect(BOARD_RENDER_VERSION).toBe(computeBoardRenderVersion(REPO_ROOT));
  });

  it('names the missing path when an opaque input is absent', () => {
    const emptyRoot = mkdtempSync(path.join(tmpdir(), 'board-render-version-'));
    expect(() => computeBoardRenderVersion(emptyRoot)).toThrow(OPAQUE_RENDER_INPUTS[0]);
  });

  it('names the traced-art directory when it is absent', () => {
    const withoutGeometry = scratchTree({ geometryShard: null });
    expect(() => computeBoardRenderVersion(withoutGeometry)).toThrow(BOARD_ART_GEOMETRY_ROOT);
  });

  it('still produces a version when the traced-art directory is empty', () => {
    // An empty directory is not the same as a missing one: the tables can
    // legitimately regenerate to nothing for a catalogue with no traced board,
    // and the version must stay a real digest rather than collapse or throw.
    const emptyGeometry = scratchTree({ geometryShard: null });
    mkdirSync(path.join(emptyGeometry, BOARD_ART_GEOMETRY_ROOT), { recursive: true });
    expect(computeBoardRenderVersion(emptyGeometry)).toMatch(/^[0-9a-f]{12}$/);
  });

  it('moves when a traced silhouette changes', () => {
    // The projection cannot see a polygon — it probes with an empty frames
    // string, so no hold is lit and no outline is ever attached. Without the
    // directory hash, re-tracing a board would move no version and Cloudflare
    // would serve the old silhouettes `immutable` for a year.
    const before = computeBoardRenderVersion(scratchTree({ geometryShard: 'module.exports = { outlines: {} };' }));
    const after = computeBoardRenderVersion(scratchTree({ geometryShard: 'module.exports = { outlines: {1:[0]} };' }));
    expect(after).not.toBe(before);
  });

  it.each([
    'packages/shared/frosted-bokeh/src/index.ts',
    'packages/shared/frosted-bokeh/assets/grain.png',
    'packages/shared/board-render/src/frosted-bokeh.ts',
    'packages/shared/board-render/src/og-card.ts',
    'packages/backend/src/services/spray-og-card.ts',
  ])('moves when share-card pixels change in %s', (relativePath) => {
    const scratchRoot = scratchTree({ geometryShard: 'module.exports = {};' });
    const before = computeBoardRenderVersion(scratchRoot);
    const pixelInput = path.join(scratchRoot, relativePath);
    const original = readFileSync(pixelInput);
    writeFileSync(pixelInput, Buffer.concat([original, Buffer.from('\nchanged-render-input')]));
    expect(computeBoardRenderVersion(scratchRoot)).not.toBe(before);
  });
});

describe('OPAQUE_RENDER_INPUTS', () => {
  it('hashes the compiled renderer and the imperative sharp modules', () => {
    expect(OPAQUE_RENDER_INPUTS).toContain('packages/board-renderer/wasm/pkg/board_renderer_wasm_bg.wasm');
    expect(OPAQUE_RENDER_INPUTS).toContain('packages/board-renderer/wasm/pkg/board_renderer_wasm.js');
    expect(OPAQUE_RENDER_INPUTS).toContain('packages/shared/board-render/src/pipeline.ts');
    expect(OPAQUE_RENDER_INPUTS).toContain('packages/shared/board-render/src/background.ts');
  });

  it('hashes the app icon the climb card draws beside the wordmark', () => {
    expect(OPAQUE_RENDER_INPUTS).toContain('packages/shared/board-render/src/og-family.ts');
    expect(OPAQUE_RENDER_INPUTS).toContain('packages/shared/board-render/assets/og-app-icon.png');
  });

  it('does not hash inputs the catalogue projection already covers', () => {
    // Adding any of these back would churn the version on comment-and-adjacent-code
    // edits that change no pixels — the whole reason the projection exists.
    // led-placements is the sharpest case: it is 13 of 48 commits over 180 days and
    // the renderer never reads it (render-config.ts prefers each role's
    // calibrated displayColor over the raw LED colour).
    for (const projectedInput of [
      'packages/board-constants/src/led-placements.ts',
      'packages/board-constants/src/generated/led-placements-data.ts',
      'packages/board-constants/src/hold-states.ts',
      'packages/board-constants/src/hole-placements.ts',
      'packages/board-constants/src/product-sizes.ts',
      'packages/shared/board-config/src/board-data.ts',
      'packages/shared/board-render/src/board-details.ts',
      'packages/shared/board-render/src/render-config.ts',
      'packages/shared/board-render/src/headers.ts',
    ]) {
      expect(OPAQUE_RENDER_INPUTS).not.toContain(projectedInput);
    }
  });

  it('does not hash modules with no bearing on the pixels', () => {
    for (const unrelatedInput of [
      'packages/shared/board-render/src/lru.ts',
      'packages/shared/board-render/src/semaphore.ts',
      'packages/shared/board-render/src/validation.ts',
    ]) {
      expect(OPAQUE_RENDER_INPUTS).not.toContain(unrelatedInput);
    }
  });
});

describe('renderVersionModuleSource', () => {
  it('reproduces the committed file byte-for-byte', () => {
    // `vite.config.ts` skips `/generated/` in the staged `vp check --fix` hook, so
    // nothing reformats this file for us — the generator has to emit it clean.
    const committed = readFileSync(path.join(REPO_ROOT, GENERATED_VERSION_FILE), 'utf8');
    expect(renderVersionModuleSource(BOARD_RENDER_VERSION)).toBe(committed);
  });

  it('ends with a trailing newline and a single-quoted literal', () => {
    const source = renderVersionModuleSource('abcdef123456');
    expect(source.endsWith("export const BOARD_RENDER_VERSION = 'abcdef123456';\n")).toBe(true);
  });

  it('emits no imports', () => {
    expect(renderVersionModuleSource('abcdef123456')).not.toMatch(/^\s*import\s/m);
  });
});

describe('checkBoardRenderVersion', () => {
  it('reports no drift for the committed tree', () => {
    const { version, drift } = checkBoardRenderVersion(REPO_ROOT);
    expect(drift).toBeNull();
    expect(version).toBe(BOARD_RENDER_VERSION);
  });

  it('reports drift when the committed constant is stale', () => {
    // Mirror the real inputs into a scratch tree, then stale only the generated
    // file — proves the check reads the committed file rather than recomputing
    // both sides and always agreeing with itself.
    const scratchRoot = scratchTree({ geometryShard: 'module.exports = { outlines: {} };' });
    const generatedTarget = path.join(scratchRoot, GENERATED_VERSION_FILE);
    mkdirSync(path.dirname(generatedTarget), { recursive: true });
    writeFileSync(generatedTarget, renderVersionModuleSource('000000000000'));

    const { version, drift } = checkBoardRenderVersion(scratchRoot);
    expect(drift).not.toBeNull();
    expect(version).toMatch(/^[0-9a-f]{12}$/);
    // The scratch tree has no board photos, so its version legitimately differs
    // from the repo's — what matters is that the check compares the committed
    // text against the recomputed one instead of agreeing with itself.
    expect(drift?.committedSource).toContain('000000000000');
    expect(drift?.expectedSource).not.toBe(drift?.committedSource);
  });
});

describe('PARTNER_RENDER_VERSION', () => {
  it('matches the committed constant', () => {
    expect(PARTNER_RENDER_VERSION).toBe(computePartnerRenderVersion(REPO_ROOT));
  });

  it('reproduces the committed file byte-for-byte, with no imports', () => {
    const committed = readFileSync(path.join(REPO_ROOT, GENERATED_PARTNER_VERSION_FILE), 'utf8');
    expect(partnerRenderVersionModuleSource(PARTNER_RENDER_VERSION)).toBe(committed);
    expect(committed).not.toMatch(/^\s*import\s/m);
  });

  it('reports no drift for the committed tree', () => {
    expect(checkPartnerRenderVersion(REPO_ROOT).drift).toBeNull();
  });

  it('hashes the four badges the manifest lists', () => {
    expect(listPartnerBadgeFiles(REPO_ROOT)).toEqual([
      'full-dark.png',
      'full-light.png',
      'thumbnail-dark.png',
      'thumbnail-light.png',
    ]);
  });

  it('ignores a file beside the badges that the manifest does not list', () => {
    const scratchRoot = scratchTree({ geometryShard: 'module.exports = {};' });
    const before = computePartnerRenderVersion(scratchRoot, 'abcdef123456');
    writeFileSync(path.join(scratchRoot, PARTNER_BADGE_ROOT, '.DS_Store'), 'finder metadata');
    writeFileSync(path.join(scratchRoot, PARTNER_BADGE_ROOT, 'full-dark-old.png'), 'a stray badge');
    expect(computePartnerRenderVersion(scratchRoot, 'abcdef123456')).toBe(before);
  });

  it('hashes every partner-only file that decides a partner image, and nothing public', () => {
    expect([...PARTNER_RENDER_INPUTS].sort()).toEqual(
      [
        'packages/backend/src/services/partner-render.ts',
        'packages/shared/board-render/src/dark-art.ts',
        'packages/shared/board-render/src/partner-watermark.ts',
      ].sort(),
    );
    for (const partnerInput of PARTNER_RENDER_INPUTS) {
      expect(existsSync(path.join(REPO_ROOT, partnerInput)), partnerInput).toBe(true);
    }
  });

  it('keeps the partner inputs out of BOARD_RENDER_VERSION', () => {
    // A badge edit must never turn over every public board image URL.
    for (const partnerInput of [...PARTNER_RENDER_INPUTS, ...PARTNER_BADGE_FILES]) {
      expect(OPAQUE_RENDER_INPUTS).not.toContain(partnerInput);
    }
    expect(PARTNER_BADGE_ROOT.startsWith(BOARD_ART_GEOMETRY_ROOT)).toBe(false);
  });

  it.each([...PARTNER_RENDER_INPUTS, ...PARTNER_BADGE_FILES])(
    'moves when %s changes, and BOARD_RENDER_VERSION does not',
    (relativePath) => {
      const scratchRoot = scratchTree({ geometryShard: 'module.exports = {};' });
      const boardBefore = computeBoardRenderVersion(scratchRoot);
      const partnerBefore = computePartnerRenderVersion(scratchRoot, boardBefore);
      touch(scratchRoot, relativePath);
      const boardAfter = computeBoardRenderVersion(scratchRoot);
      expect(boardAfter).toBe(boardBefore);
      expect(computePartnerRenderVersion(scratchRoot, boardAfter)).not.toBe(partnerBefore);
    },
  );

  it('moves with BOARD_RENDER_VERSION', () => {
    const scratchRoot = scratchTree({ geometryShard: 'module.exports = {};' });
    const boardBefore = computeBoardRenderVersion(scratchRoot);
    const partnerBefore = computePartnerRenderVersion(scratchRoot, boardBefore);
    touch(scratchRoot, 'packages/shared/board-render/src/pipeline.ts');
    const boardAfter = computeBoardRenderVersion(scratchRoot);
    expect(boardAfter).not.toBe(boardBefore);
    expect(computePartnerRenderVersion(scratchRoot, boardAfter)).not.toBe(partnerBefore);
  });

  it('names the manifest when the badges are gone', () => {
    const scratchRoot = scratchTree({ geometryShard: 'module.exports = {};' });
    rmSync(path.join(scratchRoot, PARTNER_BADGE_ROOT), { recursive: true });
    expect(() => computePartnerRenderVersion(scratchRoot, 'abcdef123456')).toThrow(PARTNER_BADGE_MANIFEST);
  });

  it('names a listed badge that is missing', () => {
    const scratchRoot = scratchTree({ geometryShard: 'module.exports = {};' });
    rmSync(path.join(scratchRoot, PARTNER_BADGE_ROOT, 'thumbnail-light.png'));
    expect(() => computePartnerRenderVersion(scratchRoot, 'abcdef123456')).toThrow(
      `${PARTNER_BADGE_ROOT}/thumbnail-light.png`,
    );
  });

  it('refuses a manifest that lists no badges', () => {
    const scratchRoot = scratchTree({ geometryShard: 'module.exports = {};' });
    writeFileSync(path.join(scratchRoot, PARTNER_BADGE_MANIFEST), JSON.stringify({ badges: {} }));
    expect(() => computePartnerRenderVersion(scratchRoot, 'abcdef123456')).toThrow(PARTNER_BADGE_MANIFEST);
  });

  it('reports drift when the committed constant is stale', () => {
    const scratchRoot = scratchTree({ geometryShard: 'module.exports = {};' });
    const generatedTarget = path.join(scratchRoot, GENERATED_PARTNER_VERSION_FILE);
    mkdirSync(path.dirname(generatedTarget), { recursive: true });
    writeFileSync(generatedTarget, partnerRenderVersionModuleSource('000000000000'));

    const { drift } = checkPartnerRenderVersion(scratchRoot);
    expect(drift?.committedSource).toContain('000000000000');
    expect(drift?.expectedSource).not.toBe(drift?.committedSource);
  });
});
