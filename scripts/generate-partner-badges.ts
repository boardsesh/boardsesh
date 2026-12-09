/// <reference types="node" />

/**
 * Generate the four committed badges for the partner image credit band (the app
 * icon and the word BOARDSESH, one PNG per tier and theme) and the manifest that
 * records what they were drawn from, in
 * `packages/shared/board-render/assets/partner-badge/`.
 *
 * Usage:
 *   vp run generate:partner-badges                  # download the pinned font, write badges + manifest
 *   vp run generate:partner-badges -- --font <ttf>  # use a local copy of the pinned NotoSans-Bold.ttf
 *   vp run generate:board-render-version            # then move PARTNER_RENDER_VERSION and commit all of it
 *
 * Why committed PNGs
 * ------------------
 * The badges are drawn here, once, so no request runs Pango. The backend image is
 * Alpine, whose fonts differ from a developer's machine (docs/web/og-climb.md,
 * "Three things to know"), and the credit must be the same mark on every host.
 *
 * What they are drawn from
 * ------------------------
 * Everything comes from `PARTNER_BADGE_SPEC` in `partner-watermark.ts` (sizes,
 * gap, colours, corner radius, tracking, the pinned font) and the app icon at
 * `packages/web/app/icon.png`. The manifest copies the spec, the icon's SHA-256
 * and each badge's SHA-256. At runtime the loader refuses a badge whose bytes or
 * spec disagree with the manifest, and a board-render test fails when the icon
 * or the spec has moved on since the badges were drawn.
 *
 * The wordmark is set in the pinned Noto Sans Bold and nothing else. Pango is
 * forced onto Fontconfig (macOS would otherwise use CoreText, which ignores the
 * `fontfile` option and substitutes a system face), and Fontconfig is given a
 * catalogue that holds only the pinned file. A check then draws the word as
 * generic monospace and serif and requires the pinned font's pixels, so a
 * renderer that reached any other font fails the run instead of writing it.
 *
 * Each badge is flattened onto its theme's field colour, so it has no alpha and
 * composites onto the band as a plain copy.
 */

import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';
import {
  PARTNER_BADGE_DIRECTORY,
  PARTNER_BADGE_MANIFEST_FILE,
  PARTNER_BADGE_SPEC,
  PARTNER_BADGE_TIERS,
  PARTNER_IMAGE_THEMES,
  partnerBadgeFileName,
  type PartnerBadgeManifest,
  type PartnerBadgeRecipe,
  type PartnerImageTheme,
} from '../packages/shared/board-render/src/partner-watermark';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const APP_ICON_SOURCE = path.join(REPO_ROOT, 'packages/web/app/icon.png');
const FONT_CACHE_DIRECTORY = path.join(homedir(), '.cache', 'boardsesh', 'fonts');
const POINTS_PER_PIXEL_AT_96_DPI = 72 / 96;
/**
 * Generic families every system catalogue maps to a monospace and a serif face.
 * The pinned catalogue has neither, so both fall back to the pinned file. A
 * named family is no test: CoreText draws most unknown names, Courier included,
 * in the same fallback face it uses for an uninstalled Noto Sans.
 */
const FAMILIES_OUTSIDE_CATALOGUE = ['monospace', 'serif'];

const { font: pinnedFont, wordmark: wordmarkSpec } = PARTNER_BADGE_SPEC;

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function resolveFontFile(): Promise<string> {
  const fontFlagIndex = process.argv.indexOf('--font');
  if (fontFlagIndex !== -1) {
    const fontPath = process.argv[fontFlagIndex + 1];
    if (!fontPath || !existsSync(fontPath)) {
      throw new Error('--font needs the path to an existing NotoSans-Bold.ttf');
    }
    const fontHash = sha256(readFileSync(fontPath));
    if (fontHash !== pinnedFont.sha256) {
      throw new Error(
        `${fontPath} has sha256 ${fontHash}; the badges are drawn only with the pinned ${pinnedFont.family} ` +
          `(sha256 ${pinnedFont.sha256}). Drop --font to download it.`,
      );
    }
    return fontPath;
  }

  const cachedFont = path.join(FONT_CACHE_DIRECTORY, `NotoSans-Bold-${pinnedFont.sha256.slice(0, 12)}.ttf`);
  if (existsSync(cachedFont) && sha256(readFileSync(cachedFont)) === pinnedFont.sha256) {
    return cachedFont;
  }

  console.info(`Downloading ${pinnedFont.family} from ${pinnedFont.url}`);
  const response = await fetch(pinnedFont.url);
  if (!response.ok) {
    throw new Error(`Font download failed: HTTP ${response.status}. Pass --font <path> instead.`);
  }
  const fontBytes = Buffer.from(await response.arrayBuffer());
  const downloadedHash = sha256(fontBytes);
  if (downloadedHash !== pinnedFont.sha256) {
    throw new Error(`Downloaded font has sha256 ${downloadedHash}, expected ${pinnedFont.sha256}.`);
  }
  mkdirSync(FONT_CACHE_DIRECTORY, { recursive: true });
  writeFileSync(cachedFont, fontBytes);
  return cachedFont;
}

/**
 * Point Pango at a Fontconfig catalogue that holds only the pinned font. Must
 * run before the first text render: Fontconfig reads its configuration once.
 * Returns the catalogue directory, which the caller removes when done.
 */
function pinFontCatalogue(fontFile: string): string {
  const catalogueDirectory = mkdtempSync(path.join(tmpdir(), 'partner-badge-fonts-'));
  copyFileSync(fontFile, path.join(catalogueDirectory, path.basename(fontFile)));
  const configPath = path.join(catalogueDirectory, 'fonts.conf');
  writeFileSync(
    configPath,
    [
      '<?xml version="1.0"?>',
      '<!DOCTYPE fontconfig SYSTEM "urn:fontconfig:fonts.dtd">',
      '<fontconfig>',
      `  <dir>${catalogueDirectory}</dir>`,
      `  <cachedir>${path.join(catalogueDirectory, 'cache')}</cachedir>`,
      '</fontconfig>',
      '',
    ].join('\n'),
  );
  process.env.FONTCONFIG_FILE = configPath;
  // macOS otherwise selects CoreText, which ignores both the catalogue and the
  // fontfile option and silently draws a system face.
  process.env.PANGOCAIRO_BACKEND = 'fc';
  return catalogueDirectory;
}

type Raster = { buffer: Buffer; width: number; height: number };

/** BOARDSESH in the theme's ink, trimmed to its ink so it can be centred on the icon. */
async function renderWordmark(
  capHeight: number,
  color: string,
  fontFile: string,
  family: string = pinnedFont.family,
): Promise<Raster> {
  const pointSize = (capHeight / wordmarkSpec.capHeightEm) * POINTS_PER_PIXEL_AT_96_DPI;
  const letterSpacing = Math.round(wordmarkSpec.letterSpacingPerPoint * pointSize);
  const markup =
    `<span size="${pointSize.toFixed(2)}pt" weight="700" letter_spacing="${letterSpacing}" ` +
    `foreground="${color}">${wordmarkSpec.text}</span>`;
  const raster = await sharp({
    text: { text: markup, font: family, fontfile: fontFile, rgba: true, dpi: 96 },
  })
    .png()
    .toBuffer();
  const trimmed = await sharp(raster).trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true });
  return { buffer: trimmed.data, width: trimmed.info.width, height: trimmed.info.height };
}

/**
 * Fail unless generic monospace and serif draw the pinned font's pixels, which
 * only holds when the renderer can reach no font but the pinned file.
 */
async function assertOnlyPinnedFont(fontFile: string): Promise<void> {
  const { capHeight } = PARTNER_BADGE_SPEC.tiers.full;
  const pinned = await renderWordmark(capHeight, '#000000', fontFile);
  for (const family of FAMILIES_OUTSIDE_CATALOGUE) {
    const outside = await renderWordmark(capHeight, '#000000', fontFile, family);
    if (!pinned.buffer.equals(outside.buffer)) {
      throw new Error(
        `"${family}" drew different letters from "${pinnedFont.family}", so the text renderer can reach fonts ` +
          'other than the pinned file. Check that this sharp build honours PANGOCAIRO_BACKEND=fc and FONTCONFIG_FILE.',
      );
    }
  }
}

/** The app icon with its corners cut, on transparency. */
async function renderIcon(size: number): Promise<Buffer> {
  const radius = size * PARTNER_BADGE_SPEC.iconCornerRatio;
  const mask = Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}">` +
      `<rect width="${size}" height="${size}" rx="${radius}" ry="${radius}" fill="#fff"/></svg>`,
  );
  return sharp(APP_ICON_SOURCE)
    .resize(size, size, { kernel: 'lanczos3' })
    .ensureAlpha()
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
}

async function renderBadge(recipe: PartnerBadgeRecipe, theme: PartnerImageTheme, fontFile: string): Promise<Raster> {
  const icon = await renderIcon(recipe.iconSize);
  const wordmark = await renderWordmark(recipe.capHeight, PARTNER_BADGE_SPEC.wordmarkColors[theme], fontFile);
  if (wordmark.height > recipe.iconSize) {
    throw new Error(`The ${recipe.capHeight} px wordmark is ${wordmark.height} px tall, taller than its icon.`);
  }
  const width = recipe.iconSize + recipe.gap + wordmark.width;
  const height = recipe.iconSize;
  const buffer = await sharp({
    create: { width, height, channels: 3, background: PARTNER_BADGE_SPEC.fieldColors[theme] },
  })
    .composite([
      { input: icon, left: 0, top: 0 },
      {
        input: wordmark.buffer,
        left: recipe.iconSize + recipe.gap,
        top: Math.round((height - wordmark.height) / 2),
      },
    ])
    .removeAlpha()
    .png({ compressionLevel: 9, adaptiveFiltering: true })
    .toBuffer();
  return { buffer, width, height };
}

async function main(): Promise<void> {
  const fontFile = await resolveFontFile();
  const catalogueDirectory = pinFontCatalogue(fontFile);
  try {
    await assertOnlyPinnedFont(fontFile);
    mkdirSync(PARTNER_BADGE_DIRECTORY, { recursive: true });
    const badges: PartnerBadgeManifest['badges'] = {};
    for (const tier of PARTNER_BADGE_TIERS) {
      for (const theme of PARTNER_IMAGE_THEMES) {
        const badge = await renderBadge(PARTNER_BADGE_SPEC.tiers[tier], theme, fontFile);
        const fileName = partnerBadgeFileName(tier, theme);
        const target = path.join(PARTNER_BADGE_DIRECTORY, fileName);
        writeFileSync(target, badge.buffer);
        badges[fileName] = { sha256: sha256(badge.buffer), width: badge.width, height: badge.height };
        console.info(`Wrote ${path.relative(REPO_ROOT, target)} (${badge.width}x${badge.height})`);
      }
    }
    const manifest: PartnerBadgeManifest = {
      generator: 'scripts/generate-partner-badges.ts',
      iconSource: { path: path.relative(REPO_ROOT, APP_ICON_SOURCE), sha256: sha256(readFileSync(APP_ICON_SOURCE)) },
      spec: PARTNER_BADGE_SPEC,
      badges,
    };
    const manifestPath = path.join(PARTNER_BADGE_DIRECTORY, PARTNER_BADGE_MANIFEST_FILE);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    console.info(`Wrote ${path.relative(REPO_ROOT, manifestPath)}`);
  } finally {
    rmSync(catalogueDirectory, { recursive: true, force: true });
  }
  console.info('Now run `vp run generate:board-render-version` to move PARTNER_RENDER_VERSION.');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
