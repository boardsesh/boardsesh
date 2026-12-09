import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getDefaultRenderBoard } from '@boardsesh/board-config';
import { OG_FAMILY_ICON_PATH, resetOgFamilyIcon } from '@boardsesh/board-render/og-family';
import { isWatermarkedImage, planPartnerBand, type PartnerImageTheme } from '@boardsesh/board-render/partner-watermark';

process.env.BOARD_IMAGES_ROOT ??= resolve(dirname(fileURLToPath(import.meta.url)), '../../../web/public');

let boardRender: typeof import('../services/board-render');
let partner: typeof import('../services/partner-render');

beforeAll(async () => {
  boardRender = await import('../services/board-render');
  partner = await import('../services/partner-render');
  await boardRender.initBoardRenderer();
  await boardRender.waitForBoardRenderWarmup();
}, 60_000);

afterEach(() => {
  resetOgFamilyIcon();
  partner.resetPartnerRenderCaches();
});

const kilter = {
  boardName: 'kilter' as const,
  layoutId: 1,
  sizeId: 10,
  setIds: [1, 20],
  frames: 'p1080r15p1202r12',
  mirrored: false,
};
const card = { name: 'Floats Your Boat', grade: '6a/V3', angle: 40 };
const THEMES: readonly PartnerImageTheme[] = ['light', 'dark'];

/** The public renderer's size for the same board, which a partner image adds its band to. */
async function publicBoardSize(thumbnail: boolean): Promise<{ width: number; height: number }> {
  const { buffer } = await boardRender.renderBoardImage({
    boardName: kilter.boardName,
    layoutId: kilter.layoutId,
    sizeId: kilter.sizeId,
    setIds: kilter.setIds.join(','),
    frames: kilter.frames,
    format: 'png',
    thumbnail,
    includeBackground: true,
    dimBackground: 0,
    isOgVariant: false,
    renderMode: 'aura',
  });
  const metadata = await sharp(buffer).metadata();
  return { width: metadata.width ?? 0, height: metadata.height ?? 0 };
}

describe('renderPartnerImage', () => {
  it.each(THEMES.flatMap((theme) => (['thumbnail', 'board'] as const).map((preset) => [preset, theme] as const)))(
    'draws the %s preset in the %s theme as the board plus its credit band',
    async (preset, theme) => {
      const request = partner.buildPartnerRenderRequest(
        { climb: kilter, card: null },
        { preset, format: 'webp', theme },
      );
      const { image, cache } = await partner.renderPartnerImage(request);
      const board = await publicBoardSize(preset === 'thumbnail');
      const band = await planPartnerBand(board.width, theme);

      expect(cache).toBe('miss');
      expect(isWatermarkedImage(image)).toBe(true);
      expect(board.width).toBe(preset === 'thumbnail' ? 200 : 1080);
      expect(image.bandHeight).toBe(band.bandHeight);
      expect([image.width, image.height]).toEqual([board.width, board.height + band.bandHeight]);
      const metadata = await sharp(image.bytes).metadata();
      expect([metadata.width, metadata.height, metadata.format]).toEqual([image.width, image.height, 'webp']);
      expect(metadata.hasAlpha).toBe(false);
    },
    30_000,
  );

  it.each(THEMES)(
    'draws the card preset in the %s theme as the 1200x630 share card',
    async (theme) => {
      const request = partner.buildPartnerRenderRequest(
        { climb: kilter, card },
        { preset: 'card', format: 'png', theme },
      );
      const { image } = await partner.renderPartnerImage(request);

      expect(isWatermarkedImage(image)).toBe(true);
      expect([image.width, image.height, image.bandHeight]).toEqual([1200, 630, 0]);
      expect(image.contentType).toBe('image/png');
      const metadata = await sharp(image.bytes).metadata();
      expect([metadata.width, metadata.height]).toEqual([1200, 630]);
    },
    30_000,
  );

  it('draws the light and dark boards apart, and the card once for both themes', async () => {
    const board = (theme: PartnerImageTheme) =>
      partner.buildPartnerRenderRequest({ climb: kilter, card: null }, { preset: 'board', format: 'webp', theme });
    const cardIn = (theme: PartnerImageTheme) =>
      partner.buildPartnerRenderRequest({ climb: kilter, card }, { preset: 'card', format: 'webp', theme });

    expect(partner.buildPartnerImageCacheKey(board('light'))).not.toBe(
      partner.buildPartnerImageCacheKey(board('dark')),
    );
    // The card ignores the asked theme, and says so.
    expect(partner.partnerImageDeliveredTheme('card', 'light')).toBe('dark');
    expect(partner.PARTNER_CARD_THEME).toBe('dark');
    expect(partner.partnerImageDeliveredTheme('board', 'light')).toBe('light');
    expect(partner.partnerImageDeliveredTheme('thumbnail', 'dark')).toBe('dark');
    // The card has one look, so both themes share one entry.
    expect(partner.buildPartnerImageCacheKey(cardIn('light'))).toBe(partner.buildPartnerImageCacheKey(cardIn('dark')));

    const lightCard = await partner.renderPartnerImage(cardIn('light'));
    const darkCard = await partner.renderPartnerImage(cardIn('dark'));
    expect(lightCard.cache).toBe('miss');
    expect(darkCard.cache).toBe('hit');
  }, 30_000);

  it('keys a mirrored climb, a different card text and different set order correctly', () => {
    const key = (climb: typeof kilter, text = card) =>
      partner.buildPartnerImageCacheKey(
        partner.buildPartnerRenderRequest({ climb, card: text }, { preset: 'card', format: 'webp', theme: 'dark' }),
      );
    expect(key({ ...kilter, mirrored: true })).not.toBe(key(kilter));
    expect(key(kilter, { ...card, angle: 45 })).not.toBe(key(kilter));
    expect(key({ ...kilter, setIds: [20, 1] })).toBe(key(kilter));
    expect(key(kilter)).toMatch(/^partner:card:webp:dark:kilter:1:10:1,20:p1080r15p1202r12:m0:/);
  });

  it('refuses a card with no words and a climb with no holds', () => {
    expect(() =>
      partner.buildPartnerRenderRequest(
        { climb: kilter, card: null },
        { preset: 'card', format: 'webp', theme: 'dark' },
      ),
    ).toThrow();
    const noHolds = partner.buildPartnerRenderRequest(
      { climb: { ...kilter, frames: '' }, card: null },
      { preset: 'board', format: 'webp', theme: 'light' },
    );
    return expect(partner.renderPartnerImage(noHolds)).rejects.toBeInstanceOf(RangeError);
  });

  it('never returns or caches a card without its whole credit', async () => {
    const request = partner.buildPartnerRenderRequest(
      { climb: kilter, card },
      { preset: 'card', format: 'webp', theme: 'dark' },
    );
    const cachedBefore = partner.getPartnerRenderStats().cacheBytes;

    resetOgFamilyIcon(`${OG_FAMILY_ICON_PATH}.missing`);
    await expect(partner.renderPartnerImage(request)).rejects.toThrow(/credit/);
    expect(partner.peekPartnerImage(request)).toBeUndefined();
    expect(partner.getPartnerRenderStats()).toMatchObject({ cacheBytes: cachedBefore, inFlight: 0 });

    // Once the icon reads again, the same request draws: nothing failed was remembered.
    resetOgFamilyIcon();
    const { image, cache } = await partner.renderPartnerImage(request);
    expect(cache).toBe('miss');
    expect(isWatermarkedImage(image)).toBe(true);
  }, 30_000);

  it('coalesces identical misses into one render', async () => {
    const request = partner.buildPartnerRenderRequest(
      { climb: kilter, card: null },
      { preset: 'thumbnail', format: 'jpeg', theme: 'dark' },
    );
    const [first, second] = await Promise.all([
      partner.renderPartnerImage(request),
      partner.renderPartnerImage(request),
    ]);
    expect([first.cache, second.cache].sort()).toEqual(['coalesced', 'miss']);
    expect(second.image).toBe(first.image);
    expect(first.image.contentType).toBe('image/jpeg');
  }, 30_000);
});

describe('partnerImageSize', () => {
  const defaultBoard = (boardName: 'tension' | 'moonboard', layoutId: number) => {
    const board = getDefaultRenderBoard(boardName, layoutId);
    if (!board) {
      throw new Error(`No default ${boardName} board for layout ${layoutId}`);
    }
    return { boardName, layoutId: board.layoutId, sizeId: board.sizeId, setIds: board.setIds };
  };
  // Boards of different shapes, so the rounding of the height is exercised on
  // more than one aspect ratio, one of them mirrored.
  const climbs = {
    kilter,
    tension: { ...defaultBoard('tension', 10), frames: 'p561r6p685r8p699r6p704r5', mirrored: true },
    moonboard: { ...defaultBoard('moonboard', 2), frames: 'p50r42p82r43p107r43', mirrored: false },
  };

  it.each(
    // `partner` loads in beforeAll, after the cases are collected, so the presets are spelled out.
    (['kilter', 'tension', 'moonboard'] as const).flatMap((board) =>
      (['thumbnail', 'board', 'card'] as const).map((preset) => [board, preset] as const),
    ),
  )(
    'names the size of the %s %s image without drawing it',
    async (board, preset) => {
      const request = partner.buildPartnerRenderRequest(
        { climb: climbs[board], card },
        { preset, format: 'png', theme: 'light' },
      );
      const named = partner.partnerImageSize(request);
      const { image } = await partner.renderPartnerImage(request);

      expect(named).toEqual({ width: image.width, height: image.height });
      const metadata = await sharp(image.bytes).metadata();
      expect([metadata.width, metadata.height]).toEqual([named.width, named.height]);
    },
    30_000,
  );

  it('throws for a board config the renderer cannot draw', () => {
    const request = partner.buildPartnerRenderRequest(
      { climb: { ...kilter, sizeId: 999_999 }, card: null },
      { preset: 'thumbnail', format: 'webp', theme: 'light' },
    );
    expect(() => partner.partnerImageSize(request)).toThrow();
  });
});
