import { createHash } from 'node:crypto';
import type { BoardName } from '@boardsesh/board-constants';
import {
  BoundedLru,
  MAX_CARD_NAME_CODEPOINTS,
  MAX_CARD_SETTER_CODEPOINTS,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_WIDTH,
  isValidFramesString,
  normalizeOgCardText,
} from '@boardsesh/board-render';
import { BOARDS_WITH_DARK_ART } from '@boardsesh/board-render/dark-art';
import { renderFrostedBokehBuffer } from '@boardsesh/board-render/frosted-bokeh';
import { describeBoardConfig } from '@boardsesh/board-render/og-board-line';
import { buildOgClimbCardContent } from '@boardsesh/board-render/og-card';
import { PARTNER_RENDER_VERSION } from '@boardsesh/board-render/partner-version';
import {
  PARTNER_CARD_THEME,
  PARTNER_IMAGE_FIELD_COLORS,
  PARTNER_IMAGE_FORMATS,
  PARTNER_IMAGE_THEMES,
  encodeWatermarked,
  encodeWatermarkedCard,
  isWatermarkedImage,
  partnerBandHeight,
  type PartnerImageFormat,
  type PartnerImageTheme,
  type WatermarkedImage,
} from '@boardsesh/board-render/partner-watermark';
import {
  PARTNER_RENDER_RETRY_AFTER_SECONDS,
  PartnerRenderQueueSaturatedError,
  prepareRender,
  renderBoardPlane,
  renderOgFamilyArtLayers,
  runOnPartnerRenderLane,
} from './board-render';

/**
 * Climb images for partner apps: one climb, drawn the way the app draws it, with
 * the Boardsesh credit on it. Every image leaves here as a `WatermarkedImage`,
 * which only `@boardsesh/board-render/partner-watermark` can make, so nothing in
 * this file can hand out a render without its credit.
 *
 * Presets:
 *   - `thumbnail`: the board alone at 200 px wide, the credit band below it.
 *   - `board`: the board alone at its native width, the credit band below it.
 *   - `card`: the 1200x630 share-family card. Its own BOARDSESH wordmark and app
 *     icon are the credit. Its words are read from the database by the caller
 *     (`public-api/tick-images.ts`); a partner supplies no text.
 *
 * Drawing: Aura, as the app draws it, with the defaults www and the app send
 * (soft glow, no glyphs). The theme picks the play field (white or `#181225`)
 * and, on the boards that ship dark art, the dark art. The card has one look,
 * the dark share card, whatever the theme.
 *
 * Capacity: a miss runs in the partner lane (`runOnPartnerRenderLane` in
 * `board-render.ts`), one at a time, on a low-priority slot of the shared render
 * semaphore. Public renders always go first. A full lane throws
 * `PartnerRenderQueueSaturatedError`, which the route answers 503 with
 * `Retry-After: 5`.
 *
 * Caching: finished bytes go in this file's own 16 MB LRU, apart from the
 * public byte cache, keyed on what is drawn. The key holds no app id, so two
 * apps asking for the same climb share one render. Board photo bases come from
 * the shared caches in `board-render.ts`.
 */

export type PartnerImagePreset = 'thumbnail' | 'board' | 'card';
export const PARTNER_IMAGE_PRESETS: readonly PartnerImagePreset[] = ['thumbnail', 'board', 'card'];

export { PARTNER_CARD_THEME, PARTNER_RENDER_RETRY_AFTER_SECONDS, PartnerRenderQueueSaturatedError };

/** Where a climb is drawn, and which holds. */
export type PartnerClimbArt = {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: readonly number[];
  /** Flat frames (`toFlatFrames`): `p<id>r<role>` pairs. */
  frames: string;
  /** Already resolved through `resolveRenderMirrored`, so false on a board that does not mirror. */
  mirrored: boolean;
};

/** A card's words, read from the database. */
export type PartnerCardText = {
  /** Catalogue-derived size and hold sets for a public Kilter preview. */
  boardLine?: string;
  /** Only public share cards include the catalogue setter. */
  setter?: string;
  name: string | null;
  /** The grade label at `angle`, e.g. `7a/V6`. */
  grade: string | null;
  /** The wall angle the climb was logged at. */
  angle: number;
};

/** One climb ready to draw: its art, and its card words when they were read. */
export type PartnerRenderSubject = {
  climb: PartnerClimbArt;
  card: PartnerCardText | null;
};

export type PartnerRenderRequest =
  | {
      preset: 'thumbnail' | 'board';
      format: PartnerImageFormat;
      theme: PartnerImageTheme;
      climb: PartnerClimbArt;
    }
  | {
      preset: 'card';
      format: PartnerImageFormat;
      theme: PartnerImageTheme;
      climb: PartnerClimbArt;
      card: PartnerCardText;
    };

export type PartnerRenderResult = {
  image: WatermarkedImage;
  /** `miss` cost a render; `hit` and `coalesced` did not. */
  cache: 'hit' | 'coalesced' | 'miss';
};

const MIB = 1024 * 1024;
const PARTNER_IMAGE_CACHE_MAX_BYTES = 16 * MIB;
/** A thumbnail is ~10 kB, so the byte bound is what binds; this only caps the key overhead. */
const PARTNER_IMAGE_CACHE_MAX_ENTRIES = 4_000;

/**
 * The theme an image is actually drawn in. Every preset honours the asked theme
 * except `card`, which is the dark share card whatever was asked
 * (`PARTNER_CARD_THEME`), so a light and a dark card request key to one entry.
 * Callers report this, not the asked theme, as the image's theme.
 */
export function partnerImageDeliveredTheme(preset: PartnerImagePreset, theme: PartnerImageTheme): PartnerImageTheme {
  return preset === 'card' ? PARTNER_CARD_THEME : theme;
}

/** `Noto Sans` for the reason `/og/climb` names it: see `OG_CARD_FONT_FAMILY` there. */
const PARTNER_CARD_FONT_FAMILY = process.env.OG_CARD_FONT_FAMILY?.trim() || 'Noto Sans';

const partnerImageCache = new BoundedLru<WatermarkedImage>({
  maxEntries: PARTNER_IMAGE_CACHE_MAX_ENTRIES,
  maxBytes: PARTNER_IMAGE_CACHE_MAX_BYTES,
  sizeOf: (image) => image.bytes.length,
});
const partnerRendersInFlight = new Map<string, Promise<WatermarkedImage>>();
/** Callers waiting on a render another caller started (`coalesced`). */
let partnerRendersJoined = 0;

/** The request for one preset of a resolved climb. Throws for a card whose words were not read. */
export function buildPartnerRenderRequest(
  subject: PartnerRenderSubject,
  { preset, format, theme }: { preset: PartnerImagePreset; format: PartnerImageFormat; theme: PartnerImageTheme },
): PartnerRenderRequest {
  if (preset !== 'card') {
    return { preset, format, theme, climb: subject.climb };
  }
  if (!subject.card) {
    throw new Error('A card needs its words read from the database first.');
  }
  return { preset, format, theme, climb: subject.climb, card: subject.card };
}

function canonicalSetIds(setIds: readonly number[]): string {
  return [...new Set(setIds)].sort((first, second) => first - second).join(',');
}

/** Normalised to the bound `/og/climb` puts on a climb card's name. */
function cardName(card: PartnerCardText): string {
  return normalizeOgCardText(card.name ?? '', MAX_CARD_NAME_CODEPOINTS);
}

function cardSetter(card: PartnerCardText): string {
  return normalizeOgCardText(card.setter ?? '', MAX_CARD_SETTER_CODEPOINTS);
}

function cardGrade(card: PartnerCardText): string {
  return card.grade?.trim() ?? '';
}

/**
 * Digest of the words drawn on a card, or `none`. Hashed rather than joined
 * into the key because a climb name may hold a colon; the font is in it because
 * it changes the pixels. Include any custom board line so a public preview cannot
 * reuse a logbook card with the same name and setup.
 */
function cardDigest(request: PartnerRenderRequest): string {
  if (request.preset !== 'card') {
    return 'none';
  }
  const { card } = request;
  return createHash('sha256')
    .update(
      JSON.stringify([
        cardName(card),
        cardGrade(card),
        card.angle,
        PARTNER_CARD_FONT_FAMILY,
        cardSetter(card),
        card.boardLine,
      ]),
    )
    .digest('base64url')
    .slice(0, 16);
}

/**
 * Cache key for one partner image. Starts with `partner:` and lives in its own
 * LRU, so it can never share an entry with a public render, whose keys start
 * with a board name. Every field before the digest is free of colons.
 */
export function buildPartnerImageCacheKey(request: PartnerRenderRequest): string {
  const { climb } = request;
  return [
    'partner',
    request.preset,
    request.format,
    partnerImageDeliveredTheme(request.preset, request.theme),
    climb.boardName,
    climb.layoutId,
    climb.sizeId,
    canonicalSetIds(climb.setIds),
    climb.frames,
    climb.mirrored ? 'm1' : 'm0',
    cardDigest(request),
    PARTNER_RENDER_VERSION,
  ].join(':');
}

function assertRequest(request: PartnerRenderRequest): void {
  if (!PARTNER_IMAGE_PRESETS.includes(request.preset)) {
    throw new RangeError(`Unknown partner image preset ${JSON.stringify(request.preset)}`);
  }
  if (!PARTNER_IMAGE_FORMATS.includes(request.format)) {
    throw new RangeError(`Unknown partner image format ${JSON.stringify(request.format)}`);
  }
  if (!PARTNER_IMAGE_THEMES.includes(request.theme)) {
    throw new RangeError(`Unknown partner image theme ${JSON.stringify(request.theme)}`);
  }
  if (request.climb.frames === '' || !isValidFramesString(request.climb.frames)) {
    throw new RangeError('A partner image needs the flat frames of a climb with holds.');
  }
}

/** Bytes already cached for this request, without rendering. Lets a caller tell a free hit from a miss. */
export function peekPartnerImage(request: PartnerRenderRequest): WatermarkedImage | undefined {
  return partnerImageCache.get(buildPartnerImageCacheKey(request));
}

/**
 * Whether this image is being drawn right now. A `renderPartnerImage` call made
 * in the same synchronous step joins that render (`coalesced`) instead of
 * drawing it again, so a caller can count it as free, like a hit.
 */
export function isPartnerImageInFlight(request: PartnerRenderRequest): boolean {
  return partnerRendersInFlight.has(buildPartnerImageCacheKey(request));
}

/**
 * Render one partner image, or serve it from the partner cache.
 *
 * Callers run their gates first: the climb must be one a partner may see
 * (`public-api/tick-images.ts`), because the cache is keyed on what is drawn.
 * A hit or a coalesced render takes no slot.
 *
 * @throws PartnerRenderQueueSaturatedError when the partner lane is full.
 */
export async function renderPartnerImage(request: PartnerRenderRequest): Promise<PartnerRenderResult> {
  assertRequest(request);
  const key = buildPartnerImageCacheKey(request);
  const cached = partnerImageCache.get(key);
  if (cached) {
    return { image: cached, cache: 'hit' };
  }
  const alreadyRendering = partnerRendersInFlight.get(key);
  if (alreadyRendering) {
    partnerRendersJoined += 1;
    try {
      return { image: await alreadyRendering, cache: 'coalesced' };
    } finally {
      partnerRendersJoined -= 1;
    }
  }

  // Throws synchronously when the lane is full, before anything is remembered.
  const rendering = runOnPartnerRenderLane(() => drawPartnerImage(request))
    .then((image) => {
      // The encoders throw rather than return an image without its credit, so
      // this only guards against a future path that skips them.
      if (!isWatermarkedImage(image)) {
        throw new Error('A partner render came back without its credit.');
      }
      partnerImageCache.set(key, image);
      return image;
    })
    .finally(() => {
      partnerRendersInFlight.delete(key);
    });
  partnerRendersInFlight.set(key, rendering);
  return { image: await rendering, cache: 'miss' };
}

export function partnerCardArt(climb: PartnerClimbArt) {
  return { ...climb, setIds: canonicalSetIds(climb.setIds) };
}

/** Shared card layout for public previews and credited partner images. */
export function partnerCardContent(request: Extract<PartnerRenderRequest, { preset: 'card' }>) {
  const { climb } = request;
  const content = buildOgClimbCardContent({
    name: cardName(request.card),
    setter: cardSetter(request.card),
    grade: cardGrade(request.card),
    angle: request.card.angle,
    boardLine: request.card.boardLine ?? describeBoardConfig(climb.boardName, climb.layoutId, climb.sizeId),
    fontFamily: PARTNER_CARD_FONT_FAMILY,
  });
  // The angle is always there, so the card always has something to say.
  if (!content) {
    throw new Error('A partner card came out with nothing to say.');
  }
  return content;
}

async function drawPartnerImage(request: PartnerRenderRequest): Promise<WatermarkedImage> {
  const { climb, format } = request;
  if (request.preset === 'card') {
    const art = await renderOgFamilyArtLayers(partnerCardArt(climb));
    const content = partnerCardContent(request);
    const background = await renderFrostedBokehBuffer(art.bokeh);
    return encodeWatermarkedCard({ background, art: art.layers, content, format });
  }

  const setIds = canonicalSetIds(climb.setIds);
  const { theme } = request;
  const plane = await renderBoardPlane({
    boardName: climb.boardName,
    layoutId: climb.layoutId,
    sizeId: climb.sizeId,
    setIds,
    frames: climb.frames,
    thumbnail: request.preset === 'thumbnail',
    fieldColor: PARTNER_IMAGE_FIELD_COLORS[theme],
    colorScheme: theme === 'dark' && BOARDS_WITH_DARK_ART.has(climb.boardName) ? 'dark' : 'light',
    mirrored: climb.mirrored,
  });
  return encodeWatermarked(plane.rgba, { width: plane.width, height: plane.height, theme, format });
}

/**
 * The pixel size `renderPartnerImage` delivers for this request, worked out
 * without drawing, so the image API can name it before anything is rendered.
 *
 * A card is always the share card's 1200x630. A board is the renderer's own
 * size plus the credit band: the width from the render config, the height as
 * the Rust renderer rounds it (`output_size` in
 * packages/board-renderer/core/src/renderer.rs), which works in 32-bit floats,
 * so `Math.fround` repeats each step. partner-render.test.ts checks this
 * against real renders.
 *
 * @throws when the board config cannot be drawn, as the render itself would.
 */
export function partnerImageSize(request: PartnerRenderRequest): { width: number; height: number } {
  if (request.preset === 'card') {
    return { width: OG_IMAGE_WIDTH, height: OG_IMAGE_HEIGHT };
  }
  const { climb } = request;
  const { config } = prepareRender(
    {
      boardName: climb.boardName,
      layoutId: climb.layoutId,
      sizeId: climb.sizeId,
      setIds: canonicalSetIds(climb.setIds),
      frames: climb.frames,
      format: 'png',
      renderMode: 'aura',
      thumbnail: request.preset === 'thumbnail',
      includeBackground: true,
      dimBackground: 0,
      isOgVariant: false,
    },
    { mirrored: climb.mirrored },
  );
  const width = config.output_width;
  const scaled = Math.fround(Math.fround(width) * Math.fround(config.board_height));
  const boardHeight = Math.round(Math.fround(scaled / Math.fround(config.board_width)));
  return { width, height: boardHeight + partnerBandHeight(width) };
}

export function getPartnerRenderStats(): {
  cacheBytes: number;
  cacheMaxBytes: number;
  inFlight: number;
  joined: number;
} {
  return {
    cacheBytes: partnerImageCache.byteSize,
    cacheMaxBytes: PARTNER_IMAGE_CACHE_MAX_BYTES,
    inFlight: partnerRendersInFlight.size,
    joined: partnerRendersJoined,
  };
}

/** Test-only reset for the partner cache. */
export function resetPartnerRenderCaches(): void {
  partnerImageCache.clear();
  partnerRendersInFlight.clear();
}
