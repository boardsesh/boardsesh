import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import sharp from 'sharp';
import { z } from 'zod';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from './headers';
import {
  OG_FAMILY_WORDMARK_RIGHT,
  OG_FAMILY_WORDMARK_TOP,
  composeOgFamilyCard,
  renderOgFamilyTextLayers,
  type OgFamilyArtLayers,
  type OgFamilyCardContent,
} from './og-family';
import { PARTNER_BADGE_DIRECTORY, partnerBadgeDirectory } from './partner-badge-directory';

/**
 * The Boardsesh credit on climb images served to partner apps.
 *
 * A partner image is the climb as Boardsesh renders it, with a credit band
 * added below it: an opaque strip in the field colour, the app icon and the
 * word BOARDSESH at its bottom right, laid out like the share cards' wordmark
 * (`og-family.ts`). The band only adds rows and is never drawn over the climb.
 * Before encoding, and in PNG output, the climb's rows are byte-identical to
 * the same render flattened onto the field without a band. WebP and JPEG are
 * lossy and code the image in blocks, so their encoders can shift a few values
 * in the climb rows nearest the band. The output is always opaque.
 *
 * The band has two tiers, chosen by the delivered width:
 *   - 480 px or wider: the band is 6% of the width (65 px at 1080), never under
 *     32 px (so every width up to 533 px gets 32), and the letters are about a
 *     third of it (21 px at 1080).
 *   - Narrower: the band is 13% of the width (26 px at 200), held between 24 and
 *     32 px, with 10 px letters and an 18 px icon at every width.
 * The 32 px seam is what keeps the band from shrinking as the width grows: the
 * thumbnail band stops at 32 px and the full band starts there.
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
 * `assets/partner-badge/manifest.json` records what the badges were drawn
 * from (`PARTNER_BADGE_SPEC`, the app icon's hash, the font's hash) and the
 * SHA-256 of each PNG. A badge that is missing, or whose bytes or spec differ
 * from the manifest, throws. Unlike the share card's icon, which is dropped
 * with a warning (`og-family.ts`), a partner image without its credit must
 * never be served or cached.
 *
 * REGENERATING THE BADGES
 * -----------------------
 *   vp run generate:partner-badges         # draw the PNGs and write the manifest
 *   vp run generate:board-render-version   # then move PARTNER_RENDER_VERSION
 *
 * The generator (`scripts/generate-partner-badges.ts`) draws from
 * `PARTNER_BADGE_SPEC` and the app icon at `packages/web/app/icon.png`, with the
 * pinned Noto Sans Bold it downloads and checks. This file, the manifest and
 * the badges are hashed into `PARTNER_RENDER_VERSION` and kept out of
 * `BOARD_RENDER_VERSION`, so a badge edit moves partner image URLs and no
 * public one.
 *
 * The card preset has no band. A share-family card already carries the
 * BOARDSESH wordmark and app icon that `og-family.ts` draws, and those are its
 * credit. `encodeWatermarkedCard` draws the card's words itself, so no caller
 * can hand it text layers without the wordmark, and it throws where the share
 * cards would go out without their icon.
 */

export { PARTNER_BADGE_DIRECTORY };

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
const THUMBNAIL_BAND_WIDTH_RATIO = 0.13;
const THUMBNAIL_BAND_MIN_HEIGHT = 24;
/** The thumbnail band's ceiling and the full band's floor; see the module comment. */
const TIER_SEAM_BAND_HEIGHT = 32;
/** The badge's right margin, as a share of the band height. */
const BADGE_RIGHT_MARGIN_RATIO = 0.45;
/** A hairline in wordmark ink across the band's top rows, so the band reads as part of the frame. */
const HAIRLINE_BAND_RATIO = 1 / 40;
const HAIRLINE_OPACITY = 0.18;

/**
 * What the generator draws for each tier: an icon of `iconSize`, then `gap`,
 * then the wordmark with letters `capHeight` tall, centred on the icon. The
 * lockup is exactly `iconSize` tall.
 *
 * `bandHeight` is the band the badge is drawn for. The full badge is drawn for
 * a 130 px band (twice the 1080-wide one) and scaled to each real band; the
 * thumbnail badge is served at its drawn size.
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

export type PartnerBadgeSpec = {
  tiers: Readonly<Record<PartnerBadgeTier, PartnerBadgeRecipe>>;
  /** The icon's corner radius as a share of its size, the same as on the share cards. */
  iconCornerRatio: number;
  fieldColors: Readonly<Record<PartnerImageTheme, string>>;
  wordmarkColors: Readonly<Record<PartnerImageTheme, string>>;
  wordmark: {
    text: string;
    /** Noto Sans cap height as a share of the em, used to size the letters by their cap height. */
    capHeightEm: number;
    /**
     * Tracking in Pango units (1/1024 pt) per point of type size. The share cards
     * set their 16 pt wordmark with `letter_spacing="1800"` (`og-family.ts`).
     */
    letterSpacingPerPoint: number;
  };
  /** Noto Sans Bold v2.015 (hinted TTF) from the Noto project's site repository, at a fixed commit. */
  font: { family: string; url: string; sha256: string };
};

/**
 * Everything the badges are drawn from. The generator copies it into the
 * manifest, and the loader refuses badges whose manifest disagrees with it, so
 * a change here without regenerating is an error rather than a stale credit.
 */
export const PARTNER_BADGE_SPEC: PartnerBadgeSpec = {
  tiers: PARTNER_BADGE_RECIPES,
  iconCornerRatio: 0.22,
  fieldColors: PARTNER_IMAGE_FIELD_COLORS,
  wordmarkColors: PARTNER_WORDMARK_COLORS,
  wordmark: { text: 'BOARDSESH', capHeightEm: 0.714, letterSpacingPerPoint: 1800 / 16 },
  font: {
    family: 'Noto Sans Bold',
    url: 'https://raw.githubusercontent.com/notofonts/notofonts.github.io/265bd13935d6ceead9fd47043e435612dccb7efa/fonts/NotoSans/hinted/ttf/NotoSans-Bold.ttf',
    sha256: '1df075a380fc7cb898acf64c1f7b3b4dd780de3caa860178bf929de35817a913',
  },
};

/** The manifest's file name inside `PARTNER_BADGE_DIRECTORY`. */
export const PARTNER_BADGE_MANIFEST_FILE = 'manifest.json';

const sha256Schema = z.string().regex(/^[0-9a-f]{64}$/);

export const partnerBadgeManifestSchema = z.object({
  generator: z.string(),
  iconSource: z.object({ path: z.string(), sha256: sha256Schema }),
  spec: z.unknown(),
  badges: z.record(
    z.string(),
    z.object({ sha256: sha256Schema, width: z.number().int().positive(), height: z.number().int().positive() }),
  ),
});

export type PartnerBadgeManifest = z.infer<typeof partnerBadgeManifestSchema>;

export function partnerBadgeFileName(tier: PartnerBadgeTier, theme: PartnerImageTheme): string {
  return `${tier}-${theme}.png`;
}

export function partnerBadgeTier(width: number): PartnerBadgeTier {
  return width >= PARTNER_FULL_TIER_MIN_WIDTH ? 'full' : 'thumbnail';
}

/** Height of the band added below an image `width` pixels wide. Never shrinks as the width grows. */
export function partnerBandHeight(width: number): number {
  if (partnerBadgeTier(width) === 'full') {
    return Math.max(TIER_SEAM_BAND_HEIGHT, Math.round(width * FULL_BAND_WIDTH_RATIO));
  }
  return Math.min(
    TIER_SEAM_BAND_HEIGHT,
    Math.max(THUMBNAIL_BAND_MIN_HEIGHT, Math.round(width * THUMBNAIL_BAND_WIDTH_RATIO)),
  );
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

// --- badge loading ----------------------------------------------------------

/** Badge pixels: opaque RGB, as drawn onto the theme's field. */
type BadgePixels = { pixels: Buffer; width: number; height: number };

const BADGE_CHANNELS = 3;
const REGENERATE_HINT = 'Run `vp run generate:partner-badges`.';

/** The committed manifest, read once per process. A failed read is not remembered. */
let manifestLoad: Promise<PartnerBadgeManifest> | undefined;
/** The four committed badges, decoded once per process. A failed load is not remembered. */
const sourceBadges = new Map<string, Promise<BadgePixels>>();
/**
 * Full-tier badges scaled to a band height, oldest dropped past the bound. A
 * scaled badge is a few tens of kB, and the catalogue uses six band heights.
 */
const scaledBadges = new Map<string, Promise<BadgePixels>>();
const MAX_SCALED_BADGES = 32;

function sha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** Remember a pending load under `key`, and forget it again if it fails so the next request retries. */
function rememberUnlessRejected<Value>(
  cache: Map<string, Promise<Value>>,
  key: string,
  pending: Promise<Value>,
): Promise<Value> {
  const guarded: Promise<Value> = pending.catch((error: unknown) => {
    if (cache.get(key) === guarded) {
      cache.delete(key);
    }
    throw error;
  });
  cache.set(key, guarded);
  return guarded;
}

/**
 * Read and check the committed manifest. Always from `PARTNER_BADGE_DIRECTORY`,
 * whatever directory the badge PNGs are read from.
 */
async function readBadgeManifest(): Promise<PartnerBadgeManifest> {
  const manifestPath = join(PARTNER_BADGE_DIRECTORY, PARTNER_BADGE_MANIFEST_FILE);
  let manifest: PartnerBadgeManifest;
  try {
    manifest = partnerBadgeManifestSchema.parse(JSON.parse(await readFile(manifestPath, 'utf8')));
  } catch (error) {
    throw new Error(`Partner badge manifest ${manifestPath} could not be read. ${REGENERATE_HINT}`, { cause: error });
  }
  if (!isDeepStrictEqual(manifest.spec, PARTNER_BADGE_SPEC)) {
    throw new Error(
      `The partner badges were drawn from a different PARTNER_BADGE_SPEC than this code holds. ${REGENERATE_HINT}`,
    );
  }
  return manifest;
}

function loadBadgeManifest(): Promise<PartnerBadgeManifest> {
  manifestLoad ??= readBadgeManifest().catch((error: unknown) => {
    manifestLoad = undefined;
    throw error;
  });
  return manifestLoad;
}

async function decodeSourceBadge(
  directory: string,
  tier: PartnerBadgeTier,
  theme: PartnerImageTheme,
): Promise<BadgePixels> {
  const manifest = await loadBadgeManifest();
  const fileName = partnerBadgeFileName(tier, theme);
  const badgePath = join(directory, fileName);
  const expected = manifest.badges[fileName];
  if (!expected) {
    throw new Error(`The partner badge manifest has no entry for ${fileName}. ${REGENERATE_HINT}`);
  }

  let badgeBytes: Buffer;
  try {
    badgeBytes = await readFile(badgePath);
  } catch (error) {
    throw new Error(`Partner watermark badge ${badgePath} could not be loaded`, { cause: error });
  }
  if (sha256(badgeBytes) !== expected.sha256) {
    throw new Error(`Partner watermark badge ${badgePath} does not match its manifest entry. ${REGENERATE_HINT}`);
  }

  const decoded = await sharp(badgeBytes).raw().toBuffer({ resolveWithObject: true });
  const { iconSize } = PARTNER_BADGE_RECIPES[tier];
  if (
    decoded.info.channels !== BADGE_CHANNELS ||
    decoded.info.width !== expected.width ||
    decoded.info.height !== expected.height ||
    decoded.info.height !== iconSize
  ) {
    throw new Error(
      `Partner watermark badge ${badgePath} is ${decoded.info.width}x${decoded.info.height} with ` +
        `${decoded.info.channels} channels; the ${tier} recipe draws it ${iconSize} px tall in RGB. ${REGENERATE_HINT}`,
    );
  }
  return { pixels: decoded.data, width: decoded.info.width, height: decoded.info.height };
}

function loadSourceBadge(tier: PartnerBadgeTier, theme: PartnerImageTheme): Promise<BadgePixels> {
  const directory = partnerBadgeDirectory();
  const key = `${directory}|${tier}:${theme}`;
  return sourceBadges.get(key) ?? rememberUnlessRejected(sourceBadges, key, decodeSourceBadge(directory, tier, theme));
}

async function scaleBadge(source: BadgePixels, scale: number): Promise<BadgePixels> {
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  if (width === source.width && height === source.height) {
    return source;
  }
  const pixels = await sharp(source.pixels, {
    raw: { width: source.width, height: source.height, channels: BADGE_CHANNELS },
  })
    .resize(width, height, { fit: 'fill', kernel: 'lanczos3' })
    .raw()
    .toBuffer();
  return { pixels, width, height };
}

function loadBadgeForBand(tier: PartnerBadgeTier, theme: PartnerImageTheme, bandHeight: number): Promise<BadgePixels> {
  if (tier === 'thumbnail') {
    return loadSourceBadge(tier, theme);
  }
  const key = `${partnerBadgeDirectory()}|${theme}:${bandHeight}`;
  const cached = scaledBadges.get(key);
  if (cached) {
    return cached;
  }
  const scaled = rememberUnlessRejected(
    scaledBadges,
    key,
    loadSourceBadge(tier, theme).then((source) =>
      scaleBadge(source, bandHeight / PARTNER_BADGE_RECIPES.full.bandHeight),
    ),
  );
  const oldestKey = scaledBadges.keys().next().value;
  if (scaledBadges.size > MAX_SCALED_BADGES && oldestKey !== undefined) {
    scaledBadges.delete(oldestKey);
  }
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

/** Type-only and module-private, so no other module can name the brand. */
declare const watermarkedBrand: unique symbol;

/**
 * Encoded image bytes that carry the Boardsesh credit: the band below a climb
 * (`encodeWatermarked`) or a share card's own wordmark (`encodeWatermarkedCard`).
 * Only those two construct one, so a function that takes a `WatermarkedImage`
 * cannot be handed bare render bytes.
 *
 * The brand is nominal at compile time only: a spread copy still has this type.
 * `isWatermarkedImage` is the runtime check, and it accepts only the exact
 * objects the two encoders returned.
 */
export type WatermarkedImage = {
  readonly bytes: Buffer;
  /** Delivered width: the climb's width, or the card's. */
  readonly width: number;
  /** Delivered height: the climb plus the band, or the card's. */
  readonly height: number;
  /** Rows the band adds below the climb. 0 for a card, whose credit sits inside it. */
  readonly bandHeight: number;
  readonly contentType: 'image/webp' | 'image/png' | 'image/jpeg';
  readonly [watermarkedBrand]: true;
};

/** Every result the two encoders have issued and nothing else. Frozen, so none can be edited after the fact. */
const issuedImages = new WeakSet<object>();

export function isWatermarkedImage(value: unknown): value is WatermarkedImage {
  return typeof value === 'object' && value !== null && issuedImages.has(value);
}

/**
 * The one place a `WatermarkedImage` is made. Both encoders end here, after
 * their credit is drawn, so the brand cannot be put on bytes any other way.
 */
function brandWatermarkedImage(fields: {
  bytes: Buffer;
  width: number;
  height: number;
  bandHeight: number;
  contentType: WatermarkedImage['contentType'];
}): WatermarkedImage {
  const watermarked = Object.freeze({
    bytes: fields.bytes,
    width: fields.width,
    height: fields.height,
    bandHeight: fields.bandHeight,
    contentType: fields.contentType,
  }) as WatermarkedImage;
  issuedImages.add(watermarked);
  return watermarked;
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
  if (format === 'png') {
    return image.png(PNG_OPTIONS);
  }
  if (format === 'jpeg') {
    return image.jpeg(JPEG_OPTIONS);
  }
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
  if (!Number.isInteger(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive integer, got ${value}`);
  }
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
  // The composites only touch rows below `height`, so before encoding the
  // climb's rows are the flattened render, byte for byte.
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
  return brandWatermarkedImage({
    bytes,
    width,
    height: height + plan.bandHeight,
    bandHeight: plan.bandHeight,
    contentType: CONTENT_TYPES[format],
  });
}

// --- the card ---------------------------------------------------------------

/**
 * The theme a partner card is drawn in, whatever theme was asked for. The share
 * card family has one dark ground (`OG_FAMILY_GROUND`, the same `#181225` as the
 * dark field), so a light card would be a second design, not a recolour.
 */
export const PARTNER_CARD_THEME: PartnerImageTheme = 'dark';

const OPAQUE_ALPHA = 255;
/** A wordmark raster with no pixel at least this opaque drew no letters. */
const WORDMARK_MIN_INK_ALPHA = 128;

export type EncodeWatermarkedCardOptions = {
  /**
   * The frosted backdrop as raw RGBA at `OG_IMAGE_WIDTH` x `OG_IMAGE_HEIGHT`
   * (`renderFrostedBokehBuffer`). It must be opaque: every other layer goes
   * over it, so an opaque backdrop is what makes the card opaque.
   */
  background: Buffer;
  /** The climb's board in the `full` art slot. A partner card always shows its climb. */
  art: OgFamilyArtLayers;
  /** What the card says, on the `full` slot. The server writes it; a partner supplies no text. */
  content: OgFamilyCardContent;
  format: PartnerImageFormat;
};

/**
 * Draw a share-family card for a partner app: the card exactly as
 * `composeOgFamilyCard` draws it, with its own BOARDSESH wordmark and app icon
 * as the credit.
 *
 * The text layers are drawn here, from `content`, by `renderOgFamilyTextLayers`,
 * which always lays the wordmark down last. A caller therefore cannot pass layers
 * that leave it out or cover it. Before encoding this also checks that the last
 * layer is the wordmark in its fixed place with ink in it, so a later change to
 * the family layout that dropped it fails here rather than serving an
 * uncredited card.
 *
 * Throws when the app icon cannot be read. The share cards draw the wordmark
 * alone in that case and skip their cache; a partner image is never served
 * without its whole credit. The card's icon is `og-family.ts`'s own
 * `og-app-icon.png`, not a badge, so the badge manifest does not cover it: its
 * bytes are hashed into `BOARD_RENDER_VERSION` instead.
 *
 * The card has one look whatever theme was asked for: `PARTNER_CARD_THEME`.
 */
export async function encodeWatermarkedCard({
  background,
  art,
  content,
  format,
}: EncodeWatermarkedCardOptions): Promise<WatermarkedImage> {
  if (!PARTNER_IMAGE_FORMATS.includes(format)) {
    throw new RangeError(`Unknown partner image format ${JSON.stringify(format)}`);
  }
  if (content.slot !== 'full') {
    throw new RangeError(`A partner card draws its climb in the full art slot, not ${JSON.stringify(content.slot)}`);
  }
  const expectedLength = OG_IMAGE_WIDTH * OG_IMAGE_HEIGHT * 4;
  if (background.length !== expectedLength) {
    throw new RangeError(
      `The card backdrop is ${background.length} bytes; a ${OG_IMAGE_WIDTH}x${OG_IMAGE_HEIGHT} RGBA plane is ${expectedLength}.`,
    );
  }
  for (let alphaIndex = 3; alphaIndex < background.length; alphaIndex += 4) {
    if (background[alphaIndex] !== OPAQUE_ALPHA) {
      throw new RangeError('The card backdrop must be opaque.');
    }
  }

  const { layers, brand, iconError } = await renderOgFamilyTextLayers(content);
  if (iconError !== null) {
    throw new Error(`The card's app icon could not be drawn, so its credit is incomplete: ${iconError}`);
  }
  await assertWordmarkOnTop(layers, brand);

  const encoded = await composeOgFamilyCard({ background, slot: 'full', art, textLayers: layers, format });
  return brandWatermarkedImage({
    bytes: encoded.buffer,
    width: OG_IMAGE_WIDTH,
    height: OG_IMAGE_HEIGHT,
    bandHeight: 0,
    contentType: CONTENT_TYPES[format],
  });
}

/** The last text layer is the wordmark: right-aligned at its fixed spot, inside the card, and inked. */
async function assertWordmarkOnTop(
  layers: readonly { input: Buffer; left: number; top: number }[],
  brand: { left: number; top: number; width: number; height: number },
): Promise<void> {
  const wordmark = layers.at(-1);
  if (!wordmark || wordmark.top !== OG_FAMILY_WORDMARK_TOP) {
    throw new Error('The card has no wordmark on top of its text layers.');
  }
  const { info: wordmarkSize, data: wordmarkPixels } = await sharp(wordmark.input)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let inked = false;
  for (let alphaIndex = 3; alphaIndex < wordmarkPixels.length && !inked; alphaIndex += 4) {
    inked = wordmarkPixels[alphaIndex] >= WORDMARK_MIN_INK_ALPHA;
  }
  const inside =
    brand.left >= 0 &&
    brand.top >= 0 &&
    brand.left + brand.width <= OG_IMAGE_WIDTH &&
    brand.top + brand.height <= OG_IMAGE_HEIGHT;
  if (wordmark.left + wordmarkSize.width !== OG_FAMILY_WORDMARK_RIGHT || !inked || !inside) {
    throw new Error('The card wordmark is not drawn whole in its place.');
  }
}
