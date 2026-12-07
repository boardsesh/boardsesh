import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

/**
 * The Boardsesh credit on climb images served to partner apps.
 *
 * A partner image is the climb as Boardsesh renders it, with a credit band
 * added below it: an opaque strip in the field colour, the app icon and the
 * word BOARDSESH at its bottom right, laid out like the share cards' wordmark
 * (`og-family.ts`). The band only adds rows. It is never drawn over the climb,
 * whose pixels are byte-identical to the same render flattened onto the field
 * without a band. The output is always opaque.
 *
 * The band has two tiers, chosen by the delivered width:
 *   - 480 px or wider: the band is 6% of the width (65 px at 1080) and the
 *     letters are about a third of it (21 px at 1080).
 *   - Narrower: the band is 13% of the width, at least 24 px, with 10 px letters
 *     and an 18 px icon at every width.
 *
 * WHY PRE-RENDERED BADGES
 * -----------------------
 * The icon and wordmark come from four committed PNGs, one per tier and theme,
 * in `assets/partner-badge/`. No request runs Pango: fonts on the Alpine backend
 * image differ from a developer's machine (docs/web/og-climb.md, "Three things
 * to know"), and a credit that renders differently per host is not one mark.
 * The full-tier badge is drawn at twice the 1080 band and scaled to each band
 * once per process; the thumbnail badge is drawn at the size it is served at.
 *
 * A badge that cannot be loaded throws. Unlike the share card's icon, which is
 * dropped with a warning (`og-family.ts`), a partner image without its credit
 * must never be served or cached.
 *
 * REGENERATING THE BADGES
 * -----------------------
 *   vp run generate:partner-badges                  # pinned Noto Sans Bold, downloaded and checked
 *   vp run generate:partner-badges -- --font <ttf>  # a local NotoSans-Bold.ttf instead
 *   vp run generate:board-render-version            # then move PARTNER_RENDER_VERSION
 *
 * The generator (`scripts/generate-partner-badges.ts`) reads the recipe below
 * and the app icon at `packages/web/app/icon.png`. This file and the badges are
 * hashed into `PARTNER_RENDER_VERSION` and kept out of `BOARD_RENDER_VERSION`,
 * so a badge edit moves partner image URLs and no public one.
 *
 * The card preset has no band. A share-family card already carries the
 * BOARDSESH wordmark that `og-family.ts` draws, and that wordmark is its credit.
 */

export type PartnerImageTheme = 'light' | 'dark';
export type PartnerImageFormat = 'webp' | 'png' | 'jpeg';
export type PartnerBadgeTier = 'full' | 'thumbnail';

export const PARTNER_IMAGE_THEMES: readonly PartnerImageTheme[] = ['light', 'dark'];
export const PARTNER_IMAGE_FORMATS: readonly PartnerImageFormat[] = ['webp', 'png', 'jpeg'];
export const PARTNER_BADGE_TIERS: readonly PartnerBadgeTier[] = ['full', 'thumbnail'];

/** The play fields the app draws on. Same values as `BOARD_FIELD_COLORS` in `@boardsesh/board-look`. */
export const PARTNER_IMAGE_FIELD_COLORS: Readonly<Record<PartnerImageTheme, string>> = {
  light: '#FFFFFF',
  dark: '#181225',
};

/**
 * Wordmark ink per field. Dark is the share cards' wordmark grey; light is slate
 * at 4.8:1 on white. Never violet and never a hold colour, so the credit cannot
 * be read as part of the climb.
 */
export const PARTNER_WORDMARK_COLORS: Readonly<Record<PartnerImageTheme, string>> = {
  light: '#64748B',
  dark: '#8791A3',
};

/** Delivered widths from here up take the full-tier band. */
export const PARTNER_FULL_TIER_MIN_WIDTH = 480;

const FULL_BAND_WIDTH_RATIO = 0.06;
const FULL_BAND_MIN_HEIGHT = 32;
const THUMBNAIL_BAND_WIDTH_RATIO = 0.13;
const THUMBNAIL_BAND_MIN_HEIGHT = 24;
/** The badge's right margin, as a share of the band height. */
const BADGE_RIGHT_MARGIN_RATIO = 0.45;
/** A hairline in wordmark ink across the band's top rows, so the band reads as part of the frame. */
const HAIRLINE_BAND_RATIO = 1 / 40;
const HAIRLINE_OPACITY = 0.18;

/**
 * What the generator draws for each tier: an icon of `iconSize`, then `gap`,
 * then the wordmark with letters `capHeight` tall, centred on the icon. The
 * lockup is exactly `iconSize` tall, which the loader checks against each
 * committed PNG.
 *
 * `bandHeight` is the band the badge is drawn for. The full badge is drawn for
 * a 130 px band (twice the 1080-wide one) and scaled to each real band, so it
 * is only ever shrunk; the thumbnail badge is served at its drawn size.
 */
export type PartnerBadgeRecipe = {
  bandHeight: number;
  iconSize: number;
  capHeight: number;
  gap: number;
};

export const PARTNER_BADGE_RECIPES: Readonly<Record<PartnerBadgeTier, PartnerBadgeRecipe>> = {
  full: { bandHeight: 130, iconSize: 78, capHeight: 42, gap: 26 },
  thumbnail: { bandHeight: 26, iconSize: 18, capHeight: 10, gap: 6 },
};

/** The icon's corner radius as a share of its size, the same as on the share cards. */
export const PARTNER_BADGE_ICON_CORNER_RATIO = 0.22;

/**
 * The committed badges, resolved from this file rather than the working
 * directory so tests, scripts and the backend container all find the same
 * files. The service Docker context copies the whole package directory, so
 * the badges ship with the source that reads them.
 */
export const PARTNER_BADGE_DIRECTORY = join(dirname(fileURLToPath(import.meta.url)), '../assets/partner-badge');

export function partnerBadgeFileName(tier: PartnerBadgeTier, theme: PartnerImageTheme): string {
  return `${tier}-${theme}.png`;
}

export function partnerBadgeTier(width: number): PartnerBadgeTier {
  return width >= PARTNER_FULL_TIER_MIN_WIDTH ? 'full' : 'thumbnail';
}

/** Height of the band added below an image `width` pixels wide. */
export function partnerBandHeight(width: number): number {
  return partnerBadgeTier(width) === 'full'
    ? Math.max(FULL_BAND_MIN_HEIGHT, Math.round(width * FULL_BAND_WIDTH_RATIO))
    : Math.max(THUMBNAIL_BAND_MIN_HEIGHT, Math.round(width * THUMBNAIL_BAND_WIDTH_RATIO));
}

/** Where the band and its badge land for one delivered width. `badgeTop` is from the band's top edge. */
export type PartnerBandPlan = {
  tier: PartnerBadgeTier;
  bandHeight: number;
  hairlineHeight: number;
  badgeLeft: number;
  badgeTop: number;
  badgeWidth: number;
  badgeHeight: number;
};

/** Badge pixels: opaque RGB, already flattened onto the theme's field. */
type BadgePixels = { pixels: Buffer; width: number; height: number };

const BADGE_CHANNELS = 3;

let badgeDirectory = PARTNER_BADGE_DIRECTORY;
/** The four committed badges, decoded once per process. A failed load is not remembered. */
const sourceBadges = new Map<string, Promise<BadgePixels>>();
/**
 * Full-tier badges scaled to a band height, oldest dropped past the bound. A
 * scaled badge is a few tens of kB, and the catalogue uses six band heights.
 */
const scaledBadges = new Map<string, Promise<BadgePixels>>();
const MAX_SCALED_BADGES = 32;

/**
 * Test seam: forget every decoded badge and read them from `directory` next
 * time, so a test can make a load fail and then put the real files back.
 */
export function resetPartnerWatermarkBadges(directory: string = PARTNER_BADGE_DIRECTORY): void {
  badgeDirectory = directory;
  sourceBadges.clear();
  scaledBadges.clear();
}

/** Remember a pending load under `key`, and forget it again if it fails so the next request retries. */
function rememberUnlessRejected(
  cache: Map<string, Promise<BadgePixels>>,
  key: string,
  pending: Promise<BadgePixels>,
): Promise<BadgePixels> {
  const guarded: Promise<BadgePixels> = pending.catch((error: unknown) => {
    if (cache.get(key) === guarded) cache.delete(key);
    throw error;
  });
  cache.set(key, guarded);
  return guarded;
}

async function decodeSourceBadge(tier: PartnerBadgeTier, theme: PartnerImageTheme): Promise<BadgePixels> {
  const badgePath = join(badgeDirectory, partnerBadgeFileName(tier, theme));
  let decoded: { data: Buffer; info: sharp.OutputInfo };
  try {
    decoded = await sharp(badgePath)
      .flatten({ background: PARTNER_IMAGE_FIELD_COLORS[theme] })
      .raw()
      .toBuffer({ resolveWithObject: true });
  } catch (error) {
    throw new Error(`Partner watermark badge ${badgePath} could not be loaded`, { cause: error });
  }
  const { iconSize } = PARTNER_BADGE_RECIPES[tier];
  if (decoded.info.channels !== BADGE_CHANNELS || decoded.info.height !== iconSize) {
    throw new Error(
      `Partner watermark badge ${badgePath} is ${decoded.info.width}x${decoded.info.height} with ` +
        `${decoded.info.channels} channels; the ${tier} recipe draws it ${iconSize} px tall in RGB. ` +
        'Run `vp run generate:partner-badges`.',
    );
  }
  return { pixels: decoded.data, width: decoded.info.width, height: decoded.info.height };
}

function loadSourceBadge(tier: PartnerBadgeTier, theme: PartnerImageTheme): Promise<BadgePixels> {
  const key = `${tier}:${theme}`;
  const cached = sourceBadges.get(key);
  if (cached) return cached;
  return rememberUnlessRejected(sourceBadges, key, decodeSourceBadge(tier, theme));
}

async function scaleBadge(source: BadgePixels, scale: number): Promise<BadgePixels> {
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  if (width === source.width && height === source.height) return source;
  const pixels = await sharp(source.pixels, {
    raw: { width: source.width, height: source.height, channels: BADGE_CHANNELS },
  })
    .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
    .raw()
    .toBuffer();
  return { pixels, width, height };
}

function loadBadgeForBand(tier: PartnerBadgeTier, theme: PartnerImageTheme, bandHeight: number): Promise<BadgePixels> {
  if (tier === 'thumbnail') return loadSourceBadge(tier, theme);
  const key = `${theme}:${bandHeight}`;
  const cached = scaledBadges.get(key);
  if (cached) return cached;
  const scaled = rememberUnlessRejected(
    scaledBadges,
    key,
    loadSourceBadge(tier, theme).then((source) =>
      scaleBadge(source, bandHeight / PARTNER_BADGE_RECIPES.full.bandHeight),
    ),
  );
  const oldestKey = scaledBadges.keys().next().value;
  if (scaledBadges.size > MAX_SCALED_BADGES && oldestKey !== undefined) scaledBadges.delete(oldestKey);
  return scaled;
}

async function prepareBand(
  width: number,
  theme: PartnerImageTheme,
): Promise<{ plan: PartnerBandPlan; badge: BadgePixels }> {
  const tier = partnerBadgeTier(width);
  const bandHeight = partnerBandHeight(width);
  const badge = await loadBadgeForBand(tier, theme, bandHeight);
  const rightMargin = Math.round(bandHeight * BADGE_RIGHT_MARGIN_RATIO);
  const plan: PartnerBandPlan = {
    tier,
    bandHeight,
    hairlineHeight: Math.max(1, Math.round(bandHeight * HAIRLINE_BAND_RATIO)),
    badgeLeft: width - rightMargin - badge.width,
    badgeTop: Math.round((bandHeight - badge.height) / 2),
    badgeWidth: badge.width,
    badgeHeight: badge.height,
  };
  // The badge keeps at least its right margin on its left, and clear of the
  // hairline. An image too narrow for that gets no image at all, never a
  // cropped or missing credit.
  if (plan.badgeLeft < rightMargin || plan.badgeTop < plan.hairlineHeight) {
    throw new RangeError(
      `A ${width} px wide partner image is too narrow for its ${tier} badge (${badge.width}x${badge.height} ` +
        `in a ${bandHeight} px band).`,
    );
  }
  return { plan, badge };
}

/**
 * The band and badge geometry for one delivered width, with the badge loaded.
 * Throws when the badge is missing or does not fit.
 */
export async function planPartnerBand(width: number, theme: PartnerImageTheme): Promise<PartnerBandPlan> {
  assertPositiveInteger('width', width);
  assertTheme(theme);
  return (await prepareBand(width, theme)).plan;
}

// --- the branded result ----------------------------------------------------

/** Module-private: only `encodeWatermarked` can put this key on an object. */
const WATERMARKED: unique symbol = Symbol('WatermarkedImage');

/**
 * Encoded image bytes that carry the Boardsesh credit band. Only
 * `encodeWatermarked` constructs one, so a function that takes a
 * `WatermarkedImage` cannot be handed bare render bytes.
 */
export type WatermarkedImage = {
  readonly bytes: Buffer;
  /** Delivered width: the climb's width. */
  readonly width: number;
  /** Delivered height: the climb plus the band. */
  readonly height: number;
  readonly bandHeight: number;
  readonly contentType: 'image/webp' | 'image/png' | 'image/jpeg';
  readonly [WATERMARKED]: true;
};

export function isWatermarkedImage(value: unknown): value is WatermarkedImage {
  return typeof value === 'object' && value !== null && (value as { [WATERMARKED]?: unknown })[WATERMARKED] === true;
}

// --- encode ---------------------------------------------------------------

const WEBP_OPTIONS: sharp.WebpOptions = { quality: 80 };
/** Full chroma so the icon and the letters stay crisp at 10 px. */
const JPEG_OPTIONS: sharp.JpegOptions = { quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true };
const PNG_OPTIONS: sharp.PngOptions = { compressionLevel: 9, adaptiveFiltering: true };

const CONTENT_TYPES: Readonly<Record<PartnerImageFormat, WatermarkedImage['contentType']>> = {
  webp: 'image/webp',
  png: 'image/png',
  jpeg: 'image/jpeg',
};

function encodeAs(image: sharp.Sharp, format: PartnerImageFormat): sharp.Sharp {
  if (format === 'png') return image.png(PNG_OPTIONS);
  if (format === 'jpeg') return image.jpeg(JPEG_OPTIONS);
  return image.webp(WEBP_OPTIONS);
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  return {
    r: Number.parseInt(hex.slice(1, 3), 16),
    g: Number.parseInt(hex.slice(3, 5), 16),
    b: Number.parseInt(hex.slice(5, 7), 16),
  };
}

function assertPositiveInteger(name: string, value: number): void {
  if (!Number.isInteger(value) || value <= 0) throw new RangeError(`${name} must be a positive integer, got ${value}`);
}

function assertTheme(theme: string): asserts theme is PartnerImageTheme {
  if (!PARTNER_IMAGE_THEMES.includes(theme as PartnerImageTheme)) {
    throw new RangeError(`Unknown partner image theme ${JSON.stringify(theme)}`);
  }
}

export type EncodeWatermarkedOptions = {
  /** Width of the rendered climb in pixels. */
  width: number;
  /** Height of the rendered climb in pixels, before the band. */
  height: number;
  theme: PartnerImageTheme;
  format: PartnerImageFormat;
};

/**
 * Flatten a rendered climb onto the theme's field, add the credit band below
 * it and encode the result: one sharp pipeline from raw pixels to bytes, so the
 * climb is never decoded or encoded twice.
 *
 * `rawRgba` is the finished render as raw RGBA, `width * height * 4` bytes; any
 * transparency in it ends up over the field colour. Throws when the badge
 * cannot be loaded or does not fit the width.
 */
export async function encodeWatermarked(
  rawRgba: Uint8Array,
  { width, height, theme, format }: EncodeWatermarkedOptions,
): Promise<WatermarkedImage> {
  assertPositiveInteger('width', width);
  assertPositiveInteger('height', height);
  assertTheme(theme);
  if (!PARTNER_IMAGE_FORMATS.includes(format)) {
    throw new RangeError(`Unknown partner image format ${JSON.stringify(format)}`);
  }
  const expectedLength = width * height * 4;
  if (rawRgba.length !== expectedLength) {
    throw new RangeError(
      `Raw climb pixels are ${rawRgba.length} bytes; a ${width}x${height} RGBA render is ${expectedLength}.`,
    );
  }

  const { plan, badge } = await prepareBand(width, theme);
  const field = PARTNER_IMAGE_FIELD_COLORS[theme];
  // flatten -> extend -> composite -> removeAlpha is also sharp's own order.
  // The composites only touch rows below `height`, so the climb's rows are the
  // flattened render, byte for byte.
  const image = sharp(rawRgba, { raw: { width, height, channels: 4 } })
    .flatten({ background: field })
    .extend({ bottom: plan.bandHeight, background: field })
    .composite([
      {
        input: {
          create: {
            width,
            height: plan.hairlineHeight,
            channels: 4,
            background: { ...hexToRgb(PARTNER_WORDMARK_COLORS[theme]), alpha: HAIRLINE_OPACITY },
          },
        },
        left: 0,
        top: height,
      },
      {
        input: badge.pixels,
        raw: { width: badge.width, height: badge.height, channels: BADGE_CHANNELS },
        left: plan.badgeLeft,
        top: height + plan.badgeTop,
      },
    ])
    // Composite adds an alpha channel; every value in it is 255 by now.
    .removeAlpha();

  const bytes = await encodeAs(image, format).toBuffer();
  return Object.freeze({
    bytes,
    width,
    height: height + plan.bandHeight,
    bandHeight: plan.bandHeight,
    contentType: CONTENT_TYPES[format],
    [WATERMARKED]: true as const,
  });
}
