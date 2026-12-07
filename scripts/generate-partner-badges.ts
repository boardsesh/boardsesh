/// <reference types="node" />

/**
 * Generate the four committed badges for the partner image credit band: the
 * app icon and the word BOARDSESH, one PNG per tier (full, thumbnail) and theme
 * (light, dark), in `packages/shared/board-render/assets/partner-badge/`.
 *
 * Usage:
 *   vp run generate:partner-badges                  # download the pinned font, write the badges
 *   vp run generate:partner-badges -- --font <ttf>  # use a local NotoSans-Bold.ttf instead
 *   vp run generate:board-render-version            # then move PARTNER_RENDER_VERSION and commit both
 *
 * Why committed PNGs
 * ------------------
 * The badges are drawn here, once, so no request runs Pango. The backend image is
 * Alpine, whose fonts differ from a developer's machine (docs/web/og-climb.md,
 * "Three things to know"), and the credit must be the same mark on every host.
 *
 * The recipe (sizes, gap, colours, corner radius) lives in `partner-watermark.ts`,
 * which also checks each PNG against it when it loads. The wordmark is Noto Sans
 * Bold with the share cards' tracking, set from a pinned font file rather than
 * whatever `Noto Sans` resolves to locally, so two machines draw the same letters.
 * The icon is `packages/web/app/icon.png`, resampled from its 512 px source with
 * its corners cut like the share cards' icon.
 *
 * Each badge is flattened onto its theme's field colour, so it has no alpha and
 * composites onto the band as a plain copy.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import process from 'node:process';
import sharp from 'sharp';
import {
  PARTNER_BADGE_DIRECTORY,
  PARTNER_BADGE_ICON_CORNER_RATIO,
  PARTNER_BADGE_RECIPES,
  PARTNER_BADGE_TIERS,
  PARTNER_IMAGE_FIELD_COLORS,
  PARTNER_IMAGE_THEMES,
  PARTNER_WORDMARK_COLORS,
  partnerBadgeFileName,
  type PartnerBadgeRecipe,
  type PartnerImageTheme,
} from '../packages/shared/board-render/src/partner-watermark';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const APP_ICON_SOURCE = path.join(REPO_ROOT, 'packages/web/app/icon.png');

/**
 * Noto Sans Bold v2.015, the hinted TTF from the Noto project's site repository
 * at a fixed commit. Checked by SHA-256 so a moved or changed file fails loudly
 * instead of drawing different letters.
 */
const NOTO_SANS_BOLD = {
  url: 'https://raw.githubusercontent.com/notofonts/notofonts.github.io/265bd13935d6ceead9fd47043e435612dccb7efa/fonts/NotoSans/hinted/ttf/NotoSans-Bold.ttf',
  sha256: '1df075a380fc7cb898acf64c1f7b3b4dd780de3caa860178bf929de35817a913',
};
const FONT_CACHE_DIRECTORY = path.join(homedir(), '.cache', 'boardsesh', 'fonts');

/** Noto Sans cap height as a share of the em, used to size the letters by their cap height. */
const NOTO_SANS_CAP_HEIGHT_EM = 0.714;
/**
 * The share cards' tracking: `og-family.ts` sets its 16 pt wordmark with
 * `letter_spacing="1800"` (Pango units, 1/1024 pt), so the badge scales the
 * same ratio to its own size.
 */
const SHARE_CARD_LETTER_SPACING_PER_POINT = 1800 / 16;
const POINTS_PER_PIXEL_AT_96_DPI = 72 / 96;

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function resolveFontFile(): Promise<string> {
  const fontFlagIndex = process.argv.indexOf('--font');
  if (fontFlagIndex !== -1) {
    const fontPath = process.argv[fontFlagIndex + 1];
    if (!fontPath || !existsSync(fontPath)) throw new Error('--font needs the path to an existing NotoSans-Bold.ttf');
    const fontHash = sha256(readFileSync(fontPath));
    if (fontHash !== NOTO_SANS_BOLD.sha256) {
      console.warn(
        `warning: ${fontPath} is not the pinned Noto Sans Bold (sha256 ${fontHash}); the letters may differ.`,
      );
    }
    return fontPath;
  }

  const cachedFont = path.join(FONT_CACHE_DIRECTORY, `NotoSans-Bold-${NOTO_SANS_BOLD.sha256.slice(0, 12)}.ttf`);
  if (existsSync(cachedFont) && sha256(readFileSync(cachedFont)) === NOTO_SANS_BOLD.sha256) return cachedFont;

  console.info(`Downloading Noto Sans Bold from ${NOTO_SANS_BOLD.url}`);
  const response = await fetch(NOTO_SANS_BOLD.url);
  if (!response.ok) throw new Error(`Font download failed: HTTP ${response.status}. Pass --font <path> instead.`);
  const fontBytes = Buffer.from(await response.arrayBuffer());
  const downloadedHash = sha256(fontBytes);
  if (downloadedHash !== NOTO_SANS_BOLD.sha256) {
    throw new Error(`Downloaded font has sha256 ${downloadedHash}, expected ${NOTO_SANS_BOLD.sha256}.`);
  }
  mkdirSync(FONT_CACHE_DIRECTORY, { recursive: true });
  writeFileSync(cachedFont, fontBytes);
  return cachedFont;
}

type Raster = { buffer: Buffer; width: number; height: number };

/** BOARDSESH in the theme's ink, trimmed to its ink so it can be centred on the icon. */
async function renderWordmark(capHeight: number, color: string, fontFile: string): Promise<Raster> {
  const pointSize = (capHeight / NOTO_SANS_CAP_HEIGHT_EM) * POINTS_PER_PIXEL_AT_96_DPI;
  const letterSpacing = Math.round(SHARE_CARD_LETTER_SPACING_PER_POINT * pointSize);
  const markup =
    `<span size="${pointSize.toFixed(2)}pt" weight="700" letter_spacing="${letterSpacing}" ` +
    `foreground="${color}">BOARDSESH</span>`;
  const raster = await sharp({
    text: { text: markup, font: 'Noto Sans Bold', fontfile: fontFile, rgba: true, dpi: 96 },
  })
    .png()
    .toBuffer();
  const trimmed = await sharp(raster).trim({ threshold: 1 }).png().toBuffer({ resolveWithObject: true });
  return { buffer: trimmed.data, width: trimmed.info.width, height: trimmed.info.height };
}

/** The app icon with its corners cut, on transparency. */
async function renderIcon(size: number): Promise<Buffer> {
  const radius = size * PARTNER_BADGE_ICON_CORNER_RATIO;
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
  const wordmark = await renderWordmark(recipe.capHeight, PARTNER_WORDMARK_COLORS[theme], fontFile);
  if (wordmark.height > recipe.iconSize) {
    throw new Error(`The ${recipe.capHeight} px wordmark is ${wordmark.height} px tall, taller than its icon.`);
  }
  const width = recipe.iconSize + recipe.gap + wordmark.width;
  const height = recipe.iconSize;
  const buffer = await sharp({
    create: { width, height, channels: 3, background: PARTNER_IMAGE_FIELD_COLORS[theme] },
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
  mkdirSync(PARTNER_BADGE_DIRECTORY, { recursive: true });
  for (const tier of PARTNER_BADGE_TIERS) {
    for (const theme of PARTNER_IMAGE_THEMES) {
      const badge = await renderBadge(PARTNER_BADGE_RECIPES[tier], theme, fontFile);
      const target = path.join(PARTNER_BADGE_DIRECTORY, partnerBadgeFileName(tier, theme));
      writeFileSync(target, badge.buffer);
      console.info(`Wrote ${path.relative(REPO_ROOT, target)} (${badge.width}x${badge.height})`);
    }
  }
  console.info('Now run `vp run generate:board-render-version` to move PARTNER_RENDER_VERSION.');
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
