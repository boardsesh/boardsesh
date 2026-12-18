/// <reference types="node" />

/**
 * Generate the committed `BOARD_RENDER_VERSION` constant that `buildBoardRenderUrl`
 * appends to every `/render/board` and `/og/climb` URL as `&v=` (issue #4773).
 *
 * Usage:
 *   vp run generate:board-render-version            # write both constants (board + partner)
 *   vp run check:board-render-version               # fail if either committed one is stale
 *
 * Why the version exists
 * ----------------------
 * Board-render responses are served `immutable` for a year. Until #3837 that was
 * covered by Vercel purging its CDN on every deploy (12-22x/day in practice), so a
 * renderer change reached users within minutes. Cloudflare does not purge on deploy
 * and we hold no `Zone.Cache Purge` token, so without a version in the URL a change
 * to the WASM renderer, the sharp pipeline, board geometry or the board photos would
 * be invisible to everyone already holding the old bytes — for up to a year.
 *
 * Why a committed constant and not a build-time hash
 * --------------------------------------------------
 * `buildBoardRenderUrl` compiles into web's *client* bundle (board-image-layers is
 * reachable from `'use client'` components), so the value must be byte-identical in
 * the RSC graph, the browser chunk and the Node route handler. A source literal is
 * that by construction. A build-time hash would also have to survive
 * `scripts/create-service-docker-context.mjs`, which copies workspace packages only:
 * `packages/board-renderer/core` (the Rust source) is not a workspace and never
 * enters `.docker-context/web`, so a hash computed in the Docker build could differ
 * from one computed on Vercel — two `v` values for identical bytes, which is worse
 * than no version at all.
 *
 * What goes into the hash
 * -----------------------
 * Two halves:
 *   1. A semantic projection of the shipped board catalogue, in
 *      `@boardsesh/board-render`'s `render-version-projection.ts`. See the long
 *      comment there for why a projection beats a hand-kept file list.
 *   2. File hashes for the parts no projection can see: the compiled WASM binary
 *      and its bindgen glue, the imperative Sharp modules, and the shared bokeh
 *      geometry and texture used by climb share cards.
 * Plus the SHA-256 of every board photo the catalogue actually composites — resolved
 * from the projection, so an unreferenced image under `public/images/` does not churn
 * the version and a newly referenced one cannot be missed.
 *
 * The partner image version
 * -------------------------
 * The same run writes `PARTNER_RENDER_VERSION`, the cache version for climb images
 * served to partner apps. It hashes `BOARD_RENDER_VERSION` plus the partner credit
 * band (`partner-watermark.ts`, the badge manifest and each badge PNG it lists),
 * so a board change moves both versions and a badge change moves only the
 * partner one. The partner inputs stay out of `OPAQUE_RENDER_INPUTS` on purpose:
 * a badge edit must not turn over every public board image URL.
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import {
  BOARD_RENDER_VERSION_LENGTH,
  buildBoardRenderProjections,
  combineBoardRenderVersion,
} from '../packages/shared/board-render/src/render-version-projection';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');

export const GENERATED_VERSION_FILE = 'packages/shared/board-render/src/generated/render-version.ts';
export const GENERATED_PARTNER_VERSION_FILE = 'packages/shared/board-render/src/generated/partner-render-version.ts';

/**
 * Inputs the catalogue projection cannot express, hashed by content.
 *
 * The WASM half is a compiled binary — opaque by definition, and committed to git
 * so every checkout and every Docker context agrees on its bytes. The sharp half is
 * imperative code (encode options, composite order, the OG backdrop SVG), not data,
 * so there is nothing to project. Everything else — board geometry, hold colours,
 * dimensions, edges, OG canvas size — is covered by the projection and must NOT be
 * listed here, or unrelated edits to those files churn the version for no pixel change.
 */
export const OPAQUE_RENDER_INPUTS: readonly string[] = [
  // The renderer itself: hold marker shapes, SHAPE_AREA_SCALE, stroke geometry.
  'packages/board-renderer/wasm/pkg/board_renderer_wasm_bg.wasm',
  // wasm-bindgen glue; moves with the toolchain, and the toolchain moves the output.
  'packages/board-renderer/wasm/pkg/board_renderer_wasm.js',
  // sharp composite / dim / encode quality (#4675 changed exactly this).
  'packages/shared/board-render/src/pipeline.ts',
  // The OG social-card backdrop SVG (gradient stops, blur radius, frame geometry).
  // `getBackgroundRelPaths` lives here too and IS covered by the projection, so this
  // file is the one deliberate overlap: a comment-only edit to it churns the version.
  // Worth it — the backdrop is drawn, not derived, and there is nothing to project.
  'packages/shared/board-render/src/background.ts',
  // Per-climb bokeh geometry, native/server falloff stops and shared grain.
  'packages/shared/frosted-bokeh/src/index.ts',
  'packages/shared/frosted-bokeh/assets/grain.png',
  // Server bokeh drawing, text styles and the photo-backed spray card path.
  'packages/shared/board-render/src/frosted-bokeh.ts',
  'packages/shared/board-render/src/og-card.ts',
  'packages/backend/src/services/spray-og-card.ts',
  // The share-card family grid the climb card is drawn on: the scrim, the text
  // stack, the hero fit, the wordmark and the grade-colour lift. Not
  // `og-family-blocks.ts`: the avatar, pill, dots and bars live there because the
  // climb card never draws them, so editing them must not turn over every URL.
  'packages/shared/board-render/src/og-family.ts',
  'packages/shared/board-render/src/og-art-layers.ts',
  // The app icon beside the wordmark. `og-family.ts` places it; these are its pixels.
  'packages/shared/board-render/assets/og-app-icon.png',
  // The grade scale's colours behind the hero. The board line's words are not
  // here: the projection records the line itself for every catalogue entry.
  'packages/board-constants/src/grade-colors.ts',
];

/**
 * The traced board art, hashed as a directory rather than projected.
 *
 * The projection cannot see a single polygon: it probes `buildRenderConfig` with
 * an empty frames string, so no hold is lit and no `outline`, `led_inner` or
 * `silhouette_lightness` is ever attached. Re-tracing a board would therefore
 * move no version, and Cloudflare would keep serving the old silhouettes
 * `immutable` for a year.
 *
 * Hashed whole (sorted, path + bytes) rather than listed file by file: the shards
 * are one generated artefact, and a new board must not be able to slip in
 * unhashed. `wall-lightness.cjs` rides along, which is right — it decides every
 * board's veil strength.
 */
export const BOARD_ART_GEOMETRY_ROOT = 'packages/shared/board-art-geometry/src/generated';

/**
 * The one file under that root that is deliberately NOT hashed.
 *
 * `shards.web.ts` is the browser app's loader index — a map of board key to
 * `import()`, generated beside `shards.ts` purely so Metro can split the shards
 * into per-board chunks. It holds no polygon, no lightness, no LED offset, and
 * nothing in the server render path ever resolves it (Node and Metro-for-native
 * both take `shards.ts`). It therefore cannot move a single rendered pixel, and
 * hashing it would churn the version — and with it a year of `immutable` CDN
 * copies of every board image — every time the web loader is regenerated.
 *
 * This does not reopen the "a new board slips in unhashed" hole the whole-directory
 * hash was chosen to close: the two indexes carry the same key list, `shards.ts`
 * is still hashed, and `shards-web.test.ts` fails if they ever disagree.
 */
export const BOARD_ART_GEOMETRY_UNRENDERED = ['shards.web.ts'];

/**
 * Inputs to `PARTNER_RENDER_VERSION` alone: the code that decides a partner
 * image's bytes and no public image's. Never add these to `OPAQUE_RENDER_INPUTS`,
 * which would turn over every public board image URL for a partner edit.
 *
 * - `partner-watermark.ts`: the credit band and the card's credit check.
 * - `partner-render.ts`: the presets (thumbnail vs native width), the theme's
 *   field colour and art pick, the card's font, words and theme.
 * - `dark-art.ts`: which boards draw their dark art in the dark theme. A public
 *   render carries its colour scheme in its URL, so this set moves no public
 *   bytes; a partner URL names only the theme, so it moves partner bytes.
 *
 * `board-render.ts` (backend) is left out like it is from the public version:
 * what it draws is projected through `buildRenderConfig` and the opaque inputs.
 */
export const PARTNER_RENDER_INPUTS: readonly string[] = [
  'packages/shared/board-render/src/partner-watermark.ts',
  'packages/backend/src/services/partner-render.ts',
  'packages/shared/board-render/src/dark-art.ts',
];

/** The committed credit-band badges and their manifest. */
export const PARTNER_BADGE_ROOT = 'packages/shared/board-render/assets/partner-badge';

/**
 * The badges' manifest (written by `vp run generate:partner-badges`). The version
 * hashes it and exactly the badge files it lists, never a directory walk, so an
 * untracked file such as `.DS_Store` beside the badges cannot move the version.
 */
export const PARTNER_BADGE_MANIFEST = `${PARTNER_BADGE_ROOT}/manifest.json`;

/** Board photos live in web's public tree; the backend gets a copy of the same files. */
const PUBLIC_IMAGE_ROOT = 'packages/web/public';

function hashFile(absolutePath: string): string {
  return createHash('sha256').update(readFileSync(absolutePath)).digest('hex');
}

/** Every file under `directory`, repo-relative and sorted, so the walk is stable. */
function listFilesRecursively(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      found.push(...listFilesRecursively(entryPath));
    } else if (entry.isFile()) {
      found.push(entryPath);
    }
  }
  return found.sort();
}

/** Content hash of a whole generated directory: sorted relative paths plus their bytes. */
function hashDirectory(absoluteRoot: string, skip: readonly string[] = []): string {
  const directoryHash = createHash('sha256');
  for (const filePath of listFilesRecursively(absoluteRoot)) {
    const relativePath = path.relative(absoluteRoot, filePath);
    if (skip.includes(relativePath)) {
      continue;
    }
    directoryHash.update(`${relativePath}=${hashFile(filePath)}\n`);
  }
  return directoryHash.digest('hex');
}

/**
 * Compute the version from the working tree. Throws — loudly, naming the path — if a
 * declared opaque input is missing, rather than silently hashing a shorter list.
 */
export function computeBoardRenderVersion(repoRoot: string): string {
  const fileHashes: Record<string, string> = {};
  for (const relativePath of OPAQUE_RENDER_INPUTS) {
    const absolutePath = path.join(repoRoot, relativePath);
    if (!existsSync(absolutePath)) {
      throw new Error(
        `board-render version input is missing: ${relativePath}. ` +
          'Run `vp run build:wasm` if the WASM package has not been built, or fix OPAQUE_RENDER_INPUTS.',
      );
    }
    fileHashes[relativePath] = hashFile(absolutePath);
  }

  const geometryRoot = path.join(repoRoot, BOARD_ART_GEOMETRY_ROOT);
  if (!existsSync(geometryRoot)) {
    throw new Error(
      `board-render version input is missing: ${BOARD_ART_GEOMETRY_ROOT}. ` +
        'Run `vp run generate:board-art-geometry`, or fix BOARD_ART_GEOMETRY_ROOT.',
    );
  }
  fileHashes[BOARD_ART_GEOMETRY_ROOT] = hashDirectory(geometryRoot, BOARD_ART_GEOMETRY_UNRENDERED);

  const projections = buildBoardRenderProjections();
  const boardHashes: Record<string, string> = {};
  for (const [boardName, projection] of Object.entries(projections)) {
    const boardHash = createHash('sha256');
    boardHash.update(`config=${projection.configDigest}\n`);
    for (const imageRelPath of projection.imageRelPaths) {
      const absolutePath = path.join(repoRoot, PUBLIC_IMAGE_ROOT, imageRelPath);
      // A referenced photo that is absent renders without that layer, so absence is
      // itself part of the output — record it instead of throwing.
      const imageHash = existsSync(absolutePath) ? hashFile(absolutePath) : 'absent';
      boardHash.update(`image:${imageRelPath}=${imageHash}\n`);
    }
    boardHashes[boardName] = boardHash.digest('hex');
  }

  return combineBoardRenderVersion({ fileHashes, boardHashes });
}

/**
 * The exact text of the generated module. Emitted prettier-clean on the first try:
 * `vite.config.ts` skips `/generated/` paths in the staged `vp check --fix` hook, so
 * nothing will reformat this for us.
 */
export function renderVersionModuleSource(version: string): string {
  return `// GENERATED FILE - DO NOT EDIT.
// Run \`vp run generate:board-render-version\` to refresh it.
//
// Cache version for /render/board URLs. Derived from the shipped board
// catalogue plus the compiled renderer and sharp pipeline, so a change that alters
// what the route draws mints new URLs and the old ones age out of Cloudflare instead
// of being served for a year (#4773).
//
// Deliberately import-free: this module is reachable from web's client bundle
// through buildBoardRenderUrl, and must never drag sharp or the WASM glue with it.
export const BOARD_RENDER_VERSION = '${version}';
`;
}

export function writeBoardRenderVersion(repoRoot: string): { version: string; changed: boolean } {
  const version = computeBoardRenderVersion(repoRoot);
  const targetPath = path.join(repoRoot, GENERATED_VERSION_FILE);
  const nextSource = renderVersionModuleSource(version);
  const currentSource = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : null;
  if (currentSource === nextSource) {
    return { version, changed: false };
  }
  writeFileSync(targetPath, nextSource);
  return { version, changed: true };
}

export type BoardRenderVersionDrift = {
  committedSource: string | null;
  expectedSource: string;
};

export type BoardRenderVersionCheck = {
  /** The version the working tree implies, whether or not the committed file agrees. */
  version: string;
  /** Null when the committed file is current; the two sources when it is not. */
  drift: BoardRenderVersionDrift | null;
};

export function checkBoardRenderVersion(repoRoot: string): BoardRenderVersionCheck {
  const version = computeBoardRenderVersion(repoRoot);
  const targetPath = path.join(repoRoot, GENERATED_VERSION_FILE);
  const committedSource = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : null;
  const expectedSource = renderVersionModuleSource(version);
  if (committedSource === expectedSource) {
    return { version, drift: null };
  }
  return { version, drift: { committedSource, expectedSource } };
}

/**
 * Compute the partner image version from the working tree. `boardRenderVersion`
 * defaults to the tree's own, which is what the drift check wants; pass it in to
 * skip walking the catalogue twice.
 */
export function computePartnerRenderVersion(
  repoRoot: string,
  boardRenderVersion: string = computeBoardRenderVersion(repoRoot),
): string {
  const versionHash = createHash('sha256');
  // Schema tag, as in `combineBoardRenderVersion`.
  versionHash.update('partner-render-version/1\n');
  versionHash.update(`board-render-version=${boardRenderVersion}\n`);
  for (const relativePath of PARTNER_RENDER_INPUTS) {
    const absolutePath = path.join(repoRoot, relativePath);
    if (!existsSync(absolutePath)) {
      throw new Error(`partner render version input is missing: ${relativePath}. Fix PARTNER_RENDER_INPUTS.`);
    }
    versionHash.update(`file:${relativePath}=${hashFile(absolutePath)}\n`);
  }
  const manifestPath = path.join(repoRoot, PARTNER_BADGE_MANIFEST);
  if (!existsSync(manifestPath)) {
    throw new Error(
      `partner render version input is missing: ${PARTNER_BADGE_MANIFEST}. Run \`vp run generate:partner-badges\`.`,
    );
  }
  versionHash.update(`file:${PARTNER_BADGE_MANIFEST}=${hashFile(manifestPath)}\n`);
  for (const badgeFile of listPartnerBadgeFiles(repoRoot)) {
    const badgePath = path.join(repoRoot, PARTNER_BADGE_ROOT, badgeFile);
    if (!existsSync(badgePath)) {
      throw new Error(
        `partner render version input is missing: ${PARTNER_BADGE_ROOT}/${badgeFile}, listed in ` +
          `${PARTNER_BADGE_MANIFEST}. Run \`vp run generate:partner-badges\`.`,
      );
    }
    versionHash.update(`file:${PARTNER_BADGE_ROOT}/${badgeFile}=${hashFile(badgePath)}\n`);
  }
  return versionHash.digest('hex').slice(0, BOARD_RENDER_VERSION_LENGTH);
}

/** The badge file names the manifest lists, sorted. Throws if the manifest lists none. */
export function listPartnerBadgeFiles(repoRoot: string): string[] {
  const manifest: unknown = JSON.parse(readFileSync(path.join(repoRoot, PARTNER_BADGE_MANIFEST), 'utf8'));
  const badges =
    typeof manifest === 'object' && manifest !== null && 'badges' in manifest ? manifest.badges : undefined;
  const badgeFiles = typeof badges === 'object' && badges !== null ? Object.keys(badges).sort() : [];
  if (badgeFiles.length === 0 || badgeFiles.some((badgeFile) => badgeFile !== path.basename(badgeFile))) {
    throw new Error(
      `${PARTNER_BADGE_MANIFEST} must list badge files by bare name. Run \`vp run generate:partner-badges\`.`,
    );
  }
  return badgeFiles;
}

/** The exact text of the generated partner module, prettier-clean for the same reason. */
export function partnerRenderVersionModuleSource(version: string): string {
  return `// GENERATED FILE - DO NOT EDIT.
// Run \`vp run generate:board-render-version\` to refresh it.
//
// Cache version for climb images served to partner apps. Derived from
// BOARD_RENDER_VERSION plus the partner credit band (partner-watermark.ts and its
// badge PNGs), so a badge edit mints new partner image URLs without moving any
// public /render/board or /og/climb URL.
//
// Deliberately import-free, like render-version.ts.
export const PARTNER_RENDER_VERSION = '${version}';
`;
}

export function writePartnerRenderVersion(
  repoRoot: string,
  boardRenderVersion: string = computeBoardRenderVersion(repoRoot),
): { version: string; changed: boolean } {
  const version = computePartnerRenderVersion(repoRoot, boardRenderVersion);
  const targetPath = path.join(repoRoot, GENERATED_PARTNER_VERSION_FILE);
  const nextSource = partnerRenderVersionModuleSource(version);
  const currentSource = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : null;
  if (currentSource === nextSource) {
    return { version, changed: false };
  }
  writeFileSync(targetPath, nextSource);
  return { version, changed: true };
}

export function checkPartnerRenderVersion(
  repoRoot: string,
  boardRenderVersion: string = computeBoardRenderVersion(repoRoot),
): BoardRenderVersionCheck {
  const version = computePartnerRenderVersion(repoRoot, boardRenderVersion);
  const targetPath = path.join(repoRoot, GENERATED_PARTNER_VERSION_FILE);
  const committedSource = existsSync(targetPath) ? readFileSync(targetPath, 'utf8') : null;
  const expectedSource = partnerRenderVersionModuleSource(version);
  if (committedSource === expectedSource) {
    return { version, drift: null };
  }
  return { version, drift: { committedSource, expectedSource } };
}

function main(): void {
  const isCheck = process.argv.includes('--check');

  if (isCheck) {
    const board = checkBoardRenderVersion(REPO_ROOT);
    const partner = checkPartnerRenderVersion(REPO_ROOT, board.version);
    if (board.drift === null) {
      console.log(`board-render version is up to date (${board.version}).`);
    } else {
      console.error(
        `${GENERATED_VERSION_FILE} is out of date.\n` +
          `  expected BOARD_RENDER_VERSION = '${board.version}'\n` +
          '  run `vp run generate:board-render-version` and commit the result.',
      );
      process.exitCode = 1;
    }
    if (partner.drift === null) {
      console.log(`partner render version is up to date (${partner.version}).`);
    } else {
      console.error(
        `${GENERATED_PARTNER_VERSION_FILE} is out of date.\n` +
          `  expected PARTNER_RENDER_VERSION = '${partner.version}'\n` +
          '  run `vp run generate:board-render-version` and commit the result.',
      );
      process.exitCode = 1;
    }
    return;
  }

  const board = writeBoardRenderVersion(REPO_ROOT);
  console.log(
    board.changed
      ? `Wrote BOARD_RENDER_VERSION = '${board.version}'.`
      : `BOARD_RENDER_VERSION already '${board.version}'.`,
  );
  const partner = writePartnerRenderVersion(REPO_ROOT, board.version);
  console.log(
    partner.changed
      ? `Wrote PARTNER_RENDER_VERSION = '${partner.version}'.`
      : `PARTNER_RENDER_VERSION already '${partner.version}'.`,
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  main();
}
