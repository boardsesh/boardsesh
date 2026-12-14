import { createHash } from 'node:crypto';
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import { BOARD_FIELD_COLORS } from '@boardsesh/board-look';
import { getBoardDetailsForBoard } from '../board-details';
import { setPartnerBadgeDirectoryForTests } from '../partner-badge-directory';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from '../headers';
import { buildOgClimbCardContent } from '../og-card';
import {
  OG_FAMILY_GROUND,
  OG_FAMILY_ICON_PATH,
  OG_FAMILY_WORDMARK_RIGHT,
  OG_FAMILY_WORDMARK_TOP,
  placeOgFamilyBoard,
  resetOgFamilyIcon,
  type OgFamilyArtLayers,
} from '../og-family';
import {
  PARTNER_BADGE_DIRECTORY,
  PARTNER_BADGE_MANIFEST_FILE,
  PARTNER_BADGE_RECIPES,
  PARTNER_BADGE_SPEC,
  PARTNER_BADGE_TIERS,
  PARTNER_CARD_THEME,
  PARTNER_FULL_TIER_MIN_WIDTH,
  PARTNER_IMAGE_FIELD_COLORS,
  PARTNER_IMAGE_FORMATS,
  PARTNER_IMAGE_THEMES,
  PARTNER_WORDMARK_COLORS,
  encodeWatermarked,
  encodeWatermarkedCard,
  isWatermarkedImage,
  partnerBadgeFileName,
  partnerBadgeManifestSchema,
  partnerBadgeTier,
  partnerBandHeight,
  planPartnerBand,
  type PartnerImageTheme,
  type WatermarkedImage,
} from '../partner-watermark';
import { THUMBNAIL_WIDTH } from '../render-config';
import { listCatalogueEntries } from '../render-version-projection';

/**
 * A stand-in render with every kind of pixel a real one has: opaque, fully
 * transparent (the board photos are transparent between holds) and partial.
 */
function syntheticRender(width: number, height: number): Buffer {
  const pixels = Buffer.alloc(width * height * 4);
  for (let index = 0; index < width * height; index++) {
    pixels[index * 4] = (index * 7) % 256;
    pixels[index * 4 + 1] = (index * 13) % 256;
    pixels[index * 4 + 2] = (index * 29) % 256;
    const resolveFixtureChannel = () => {
      if (index % 3 === 0) {
        return 255 as const;
      }
      if (index % 3 === 1) {
        return 0 as const;
      }
      return (index * 31) % 256;
    };
    pixels[index * 4 + 3] = resolveFixtureChannel();
  }
  return pixels;
}

function hexToRgb(hex: string): [number, number, number] {
  return [1, 3, 5].map((offset) => Number.parseInt(hex.slice(offset, offset + 2), 16)) as [number, number, number];
}

async function decodeRgba(bytes: Buffer) {
  return sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
}

function sha256(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

async function readCommittedManifest() {
  const manifestText = await readFile(join(PARTNER_BADGE_DIRECTORY, PARTNER_BADGE_MANIFEST_FILE), 'utf8');
  return partnerBadgeManifestSchema.parse(JSON.parse(manifestText));
}

const APP_ICON_PATH = join(import.meta.dirname, '../../../../web/app/icon.png');
const REGENERATE = 'Run `vp run generate:partner-badges`, then `vp run generate:board-render-version`.';

afterEach(() => setPartnerBadgeDirectoryForTests());

/**
 * Every board the render route serves, at the two widths a partner gets it at:
 * the 200 px thumbnail and the board's native width. Modelled on
 * `set-ids-catalogue.test.ts`: the boards are named, so a board dropping out of
 * the catalogue is a red test rather than a smaller loop.
 */
describe('every catalogue board fits its credit badge', () => {
  const configs = listCatalogueEntries().map((entry) => {
    const details = getBoardDetailsForBoard({
      board_name: entry.boardName,
      layout_id: entry.layoutId,
      size_id: entry.sizeId,
      set_ids: entry.setIds,
    });
    return {
      label: `${entry.boardName}/${entry.layoutId}-${entry.sizeId}`,
      boardName: entry.boardName,
      nativeWidth: details.boardWidth,
    };
  });

  it('walks the whole static catalogue', () => {
    expect([...new Set(configs.map((config) => config.boardName))].sort()).toEqual([
      'decoy',
      'grasshopper',
      'kilter',
      'moonboard',
      'quantum',
      'soill',
      'tension',
      'touchstone',
      'woods',
    ]);
  });

  it('serves the thumbnail at the thumbnail tier and every native width at the full tier', () => {
    expect(partnerBadgeTier(THUMBNAIL_WIDTH)).toBe('thumbnail');
    for (const config of configs) {
      expect(partnerBadgeTier(config.nativeWidth), config.label).toBe('full');
    }
  });

  it.each(PARTNER_IMAGE_THEMES)('places the %s badge inside the band at both widths of every board', async (theme) => {
    const misfits: string[] = [];
    const tiersSeen = new Set<string>();
    for (const config of configs) {
      for (const width of [THUMBNAIL_WIDTH, config.nativeWidth]) {
        const plan = await planPartnerBand(width, theme);
        tiersSeen.add(plan.tier);
        const inside =
          plan.badgeLeft >= 0 &&
          plan.badgeLeft + plan.badgeWidth <= width &&
          plan.badgeTop >= plan.hairlineHeight &&
          plan.badgeTop + plan.badgeHeight <= plan.bandHeight;
        if (!inside) {
          misfits.push(`${config.label} at ${width}px`);
        }
      }
    }
    expect(misfits).toEqual([]);
    expect([...tiersSeen].sort()).toEqual([...PARTNER_BADGE_TIERS].sort());
  });
});

describe('band geometry', () => {
  it('draws the full tier at 6% of a 1080 board, letters about 21 px', async () => {
    const plan = await planPartnerBand(1080, 'dark');
    expect(plan).toMatchObject({ tier: 'full', bandHeight: 65, badgeHeight: 39 });
    // The badge is drawn for a 130 px band, so a 65 px band halves its 42 px letters.
    const letterHeight =
      (PARTNER_BADGE_RECIPES.full.capHeight * plan.bandHeight) / PARTNER_BADGE_RECIPES.full.bandHeight;
    expect(letterHeight).toBe(21);
  });

  it('draws the thumbnail tier at 13% of the width with an 18 px icon and 10 px letters', async () => {
    const plan = await planPartnerBand(THUMBNAIL_WIDTH, 'light');
    expect(plan).toMatchObject({ tier: 'thumbnail', bandHeight: 26, badgeHeight: 18 });
    expect(PARTNER_BADGE_RECIPES.thumbnail).toMatchObject({ iconSize: 18, capHeight: 10 });
  });

  it('switches tier at 480 px on a 32 px band, and keeps the thumbnail band at least 24 px', async () => {
    expect(await planPartnerBand(PARTNER_FULL_TIER_MIN_WIDTH - 1, 'dark')).toMatchObject({
      tier: 'thumbnail',
      bandHeight: 32,
    });
    expect(await planPartnerBand(PARTNER_FULL_TIER_MIN_WIDTH, 'dark')).toMatchObject({ tier: 'full', bandHeight: 32 });
    expect((await planPartnerBand(150, 'dark')).bandHeight).toBe(24);
  });

  it('never shrinks the band as the width grows', () => {
    const shrinks: string[] = [];
    for (let width = 143; width <= 2500; width++) {
      if (partnerBandHeight(width) < partnerBandHeight(width - 1)) {
        shrinks.push(`${width - 1}px: ${partnerBandHeight(width - 1)}, ${width}px: ${partnerBandHeight(width)}`);
      }
    }
    expect(shrinks).toEqual([]);
  });

  it('fits the badge at every width from 142 to 2500 px', async () => {
    const misfits: number[] = [];
    for (let width = 142; width <= 2500; width++) {
      const plan = await planPartnerBand(width, 'dark').catch(() => null);
      if (!plan || plan.badgeLeft + plan.badgeWidth > width || plan.badgeTop + plan.badgeHeight > plan.bandHeight) {
        misfits.push(width);
      }
    }
    expect(misfits).toEqual([]);
  });

  it('refuses an image too narrow to carry the badge', async () => {
    await expect(planPartnerBand(120, 'dark')).rejects.toThrow(RangeError);
    await expect(
      encodeWatermarked(syntheticRender(120, 50), { width: 120, height: 50, theme: 'dark', format: 'png' }),
    ).rejects.toThrow(/too narrow/);
  });

  it('uses the app field colours', () => {
    expect(PARTNER_IMAGE_FIELD_COLORS).toEqual(BOARD_FIELD_COLORS);
  });
});

describe('encodeWatermarked', () => {
  const cases = PARTNER_IMAGE_THEMES.flatMap((theme) =>
    [
      { width: THUMBNAIL_WIDTH, height: 236 },
      { width: 650, height: 700 },
    ].map((size) => ({ theme, ...size })),
  );

  it.each(cases)(
    'keeps the $theme climb rows byte-identical to the render without a band ($width px)',
    async ({ theme, width, height }) => {
      const raw = syntheticRender(width, height);
      const image = await encodeWatermarked(raw, { width, height, theme, format: 'png' });
      const decoded = await sharp(image.bytes).raw().toBuffer({ resolveWithObject: true });
      const withoutBand = await sharp(raw, { raw: { width, height, channels: 4 } })
        .flatten({ background: PARTNER_IMAGE_FIELD_COLORS[theme] })
        .raw()
        .toBuffer();

      expect(decoded.info.channels).toBe(3);
      expect(decoded.info.height).toBe(height + image.bandHeight);
      expect(Buffer.compare(decoded.data.subarray(0, withoutBand.length), withoutBand)).toBe(0);
    },
  );

  it.each(cases)(
    'paints the $theme band in its field colour and inks the badge ($width px)',
    async ({ theme, width, height }) => {
      const image = await encodeWatermarked(syntheticRender(width, height), { width, height, theme, format: 'png' });
      const plan = await planPartnerBand(width, theme);
      const { data } = await sharp(image.bytes).raw().toBuffer({ resolveWithObject: true });
      const pixelAt = (column: number, row: number) => [
        ...data.subarray((row * width + column) * 3, (row * width + column) * 3 + 3),
      ];

      // Left of the badge, below the hairline: plain field.
      expect(pixelAt(2, height + plan.bandHeight - 2)).toEqual(hexToRgb(PARTNER_IMAGE_FIELD_COLORS[theme]));
      // Somewhere in the wordmark the ink reaches its own colour.
      const ink = hexToRgb(PARTNER_WORDMARK_COLORS[theme]);
      let inkPixels = 0;
      for (let row = height + plan.badgeTop; row < height + plan.badgeTop + plan.badgeHeight; row++) {
        for (let column = plan.badgeLeft; column < plan.badgeLeft + plan.badgeWidth; column++) {
          const [red, green, blue] = pixelAt(column, row);
          if (Math.abs(red - ink[0]) <= 8 && Math.abs(green - ink[1]) <= 8 && Math.abs(blue - ink[2]) <= 8) {
            inkPixels++;
          }
        }
      }
      expect(inkPixels).toBeGreaterThan(0);
    },
  );

  it.each(PARTNER_IMAGE_FORMATS.flatMap((format) => PARTNER_IMAGE_THEMES.map((theme) => ({ format, theme }))))(
    'encodes $format on $theme with no transparency and the right size and type',
    async ({ format, theme }) => {
      const width = THUMBNAIL_WIDTH;
      const height = 236;
      const image = await encodeWatermarked(syntheticRender(width, height), { width, height, theme, format });
      const metadata = await sharp(image.bytes).metadata();
      const decoded = await decodeRgba(image.bytes);

      expect(image.contentType).toBe(`image/${format}`);
      expect(metadata.format).toBe(format);
      expect(metadata.hasAlpha).toBe(false);
      expect([metadata.width, metadata.height]).toEqual([width, height + image.bandHeight]);
      expect([image.width, image.height]).toEqual([width, height + 26]);
      let translucentPixels = 0;
      for (let index = 3; index < decoded.data.length; index += 4) {
        if (decoded.data[index] < 255) {
          translucentPixels++;
        }
      }
      expect(translucentPixels).toBe(0);
    },
  );

  it('brands its result, and nothing else carries the brand', async () => {
    const image = await encodeWatermarked(syntheticRender(THUMBNAIL_WIDTH, 50), {
      width: THUMBNAIL_WIDTH,
      height: 50,
      theme: 'light',
      format: 'webp',
    });
    expect(isWatermarkedImage(image)).toBe(true);
    expect(Object.isFrozen(image)).toBe(true);
    const { bytes, width, height, bandHeight, contentType } = image;
    expect(isWatermarkedImage({ bytes, width, height, bandHeight, contentType })).toBe(false);
    expect(isWatermarkedImage(null)).toBe(false);
  });

  it('rejects a spread copy, with or without its bytes swapped for a bare render', async () => {
    const image = await encodeWatermarked(syntheticRender(THUMBNAIL_WIDTH, 50), {
      width: THUMBNAIL_WIDTH,
      height: 50,
      theme: 'dark',
      format: 'png',
    });
    // Both still have the type: the brand is compile-time only, the runtime check is the guard.
    const copied: WatermarkedImage = { ...image };
    const forged: WatermarkedImage = { ...image, bytes: Buffer.from(syntheticRender(THUMBNAIL_WIDTH, 50)) };
    expect(isWatermarkedImage(copied)).toBe(false);
    expect(isWatermarkedImage(forged)).toBe(false);
    expect(isWatermarkedImage(Object.assign({}, image))).toBe(false);
    expect(isWatermarkedImage(image)).toBe(true);
  });

  it('rejects pixels that do not match the stated size', async () => {
    await expect(
      encodeWatermarked(Buffer.alloc(10), { width: THUMBNAIL_WIDTH, height: 50, theme: 'dark', format: 'png' }),
    ).rejects.toThrow(RangeError);
  });
});

describe('when a badge cannot be loaded', () => {
  async function badgeDirectoryWith(files: Partial<Record<string, string>>): Promise<string> {
    const directory = await mkdtemp(join(tmpdir(), 'partner-badge-'));
    for (const [target, source] of Object.entries(files)) {
      if (source) {
        await copyFile(join(PARTNER_BADGE_DIRECTORY, source), join(directory, target));
      }
    }
    return directory;
  }

  it.each(PARTNER_BADGE_TIERS.flatMap((tier) => PARTNER_IMAGE_THEMES.map((theme) => ({ tier, theme }))))(
    'throws for a missing $tier $theme badge, and loads it once it is back',
    async ({ tier, theme }: { tier: (typeof PARTNER_BADGE_TIERS)[number]; theme: PartnerImageTheme }) => {
      const width = tier === 'full' ? 1080 : THUMBNAIL_WIDTH;
      const emptyDirectory = await badgeDirectoryWith({});
      try {
        setPartnerBadgeDirectoryForTests(emptyDirectory);
        await expect(
          encodeWatermarked(syntheticRender(width, 40), { width, height: 40, theme, format: 'webp' }),
        ).rejects.toThrow(partnerBadgeFileName(tier, theme));

        // A failed load is not remembered: the real files work on the next call.
        setPartnerBadgeDirectoryForTests();
        const image = await encodeWatermarked(syntheticRender(width, 40), { width, height: 40, theme, format: 'webp' });
        expect(isWatermarkedImage(image)).toBe(true);
      } finally {
        await rm(emptyDirectory, { recursive: true, force: true });
      }
    },
  );

  it.each([
    { label: 'the other theme', source: partnerBadgeFileName('full', 'light') },
    { label: 'the thumbnail', source: partnerBadgeFileName('thumbnail', 'dark') },
  ])("throws for a badge whose bytes are not the manifest's ($label filed as full-dark)", async ({ source }) => {
    const directory = await badgeDirectoryWith({ [partnerBadgeFileName('full', 'dark')]: source });
    try {
      setPartnerBadgeDirectoryForTests(directory);
      await expect(planPartnerBand(1080, 'dark')).rejects.toThrow(/does not match its manifest entry/);
      await expect(planPartnerBand(1080, 'dark')).rejects.toThrow(/generate:partner-badges/);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});

describe('the committed badge manifest', () => {
  it('was drawn from the current app icon', async () => {
    const manifest = await readCommittedManifest();
    const iconHash = sha256(await readFile(APP_ICON_PATH));
    expect(manifest.iconSource.path).toBe('packages/web/app/icon.png');
    expect(
      manifest.iconSource.sha256,
      `packages/web/app/icon.png changed since the badges were drawn. ${REGENERATE}`,
    ).toBe(iconHash);
  });

  it('was drawn from the current PARTNER_BADGE_SPEC', async () => {
    const manifest = await readCommittedManifest();
    expect(manifest.spec, `PARTNER_BADGE_SPEC changed since the badges were drawn. ${REGENERATE}`).toEqual(
      PARTNER_BADGE_SPEC,
    );
  });

  it('lists exactly the four badges, each with its committed bytes and size', async () => {
    const manifest = await readCommittedManifest();
    const expectedFiles = PARTNER_BADGE_TIERS.flatMap((tier) =>
      PARTNER_IMAGE_THEMES.map((theme) => partnerBadgeFileName(tier, theme)),
    );
    expect(Object.keys(manifest.badges).sort()).toEqual([...expectedFiles].sort());
    for (const fileName of expectedFiles) {
      const badgeBytes = await readFile(join(PARTNER_BADGE_DIRECTORY, fileName));
      const { width, height } = await sharp(badgeBytes).metadata();
      expect(manifest.badges[fileName], `${fileName} differs from the manifest. ${REGENERATE}`).toEqual({
        sha256: sha256(badgeBytes),
        width,
        height,
      });
    }
  });

  it('pins the font by hash', () => {
    expect(PARTNER_BADGE_SPEC.font).toMatchObject({
      family: 'Noto Sans Bold',
      sha256: '1df075a380fc7cb898acf64c1f7b3b4dd780de3caa860178bf929de35817a913',
    });
  });
});

describe('encodeWatermarkedCard', () => {
  const [groundRed, groundGreen, groundBlue] = [1, 3, 5].map((offset) =>
    Number.parseInt(OG_FAMILY_GROUND.slice(offset, offset + 2), 16),
  );

  /** A flat, opaque backdrop in the card's ground colour, so anything else on it was drawn. */
  function flatBackdrop(alpha = 255): Buffer {
    const pixels = Buffer.alloc(OG_IMAGE_WIDTH * OG_IMAGE_HEIGHT * 4);
    for (let index = 0; index < pixels.length; index += 4) {
      pixels[index] = groundRed;
      pixels[index + 1] = groundGreen;
      pixels[index + 2] = groundBlue;
      pixels[index + 3] = alpha;
    }
    return pixels;
  }

  function boardArt(): OgFamilyArtLayers {
    const width = 300;
    const height = 400;
    return {
      plane: null,
      overlay: syntheticRender(width, height),
      width,
      height,
      placement: placeOgFamilyBoard(width, height),
      frame: true,
    };
  }

  const content = buildOgClimbCardContent({
    name: 'Floats Your Boat',
    grade: '6a/V3',
    angle: 40,
    boardLine: 'Kilter · 12 x 12',
    fontFamily: 'Noto Sans',
  });
  if (!content) {
    throw new Error('fixture card has nothing to say');
  }

  /** Pixels in the strip left of the wordmark's right edge that are not the backdrop. */
  async function inkInWordmarkStrip(bytes: Buffer): Promise<number> {
    const strip = { left: OG_FAMILY_WORDMARK_RIGHT - 240, top: OG_FAMILY_WORDMARK_TOP, width: 240, height: 30 };
    const pixels = await sharp(bytes).extract(strip).removeAlpha().raw().toBuffer();
    let inked = 0;
    for (let index = 0; index < pixels.length; index += 3) {
      const distance =
        Math.abs(pixels[index] - groundRed) +
        Math.abs(pixels[index + 1] - groundGreen) +
        Math.abs(pixels[index + 2] - groundBlue);
      if (distance > 120) {
        inked++;
      }
    }
    return inked;
  }

  it.each(PARTNER_IMAGE_FORMATS)('draws the card at 1200x630 with its wordmark as the credit (%s)', async (format) => {
    const image = await encodeWatermarkedCard({ background: flatBackdrop(), art: boardArt(), content, format });

    expect(isWatermarkedImage(image)).toBe(true);
    expect(Object.isFrozen(image)).toBe(true);
    expect([image.width, image.height, image.bandHeight]).toEqual([OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT, 0]);
    expect(image.contentType).toBe(`image/${format}`);
    const metadata = await sharp(image.bytes).metadata();
    expect([metadata.width, metadata.height]).toEqual([OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT]);
    // White letters on the dark ground where the wordmark sits.
    expect(await inkInWordmarkStrip(image.bytes)).toBeGreaterThan(200);
  });

  it('draws every card in the dark theme, on the dark field colour', () => {
    expect(PARTNER_CARD_THEME).toBe('dark');
    expect(PARTNER_IMAGE_FIELD_COLORS[PARTNER_CARD_THEME].toUpperCase()).toBe(OG_FAMILY_GROUND.toUpperCase());
  });

  it('refuses a card with no art slot, a translucent backdrop, or a backdrop of the wrong size', async () => {
    await expect(
      encodeWatermarkedCard({
        background: flatBackdrop(),
        art: boardArt(),
        content: { ...content, slot: 'none' },
        format: 'png',
      }),
    ).rejects.toThrow(RangeError);
    await expect(
      encodeWatermarkedCard({ background: flatBackdrop(254), art: boardArt(), content, format: 'png' }),
    ).rejects.toThrow(/opaque/);
    await expect(
      encodeWatermarkedCard({ background: Buffer.alloc(16), art: boardArt(), content, format: 'png' }),
    ).rejects.toThrow(RangeError);
  });

  it('throws rather than send a card whose app icon could not be drawn', async () => {
    resetOgFamilyIcon(`${OG_FAMILY_ICON_PATH}.missing`);
    try {
      await expect(
        encodeWatermarkedCard({ background: flatBackdrop(), art: boardArt(), content, format: 'webp' }),
      ).rejects.toThrow(/credit is incomplete/);
    } finally {
      resetOgFamilyIcon();
    }
    // The icon back, the same card goes out.
    const image = await encodeWatermarkedCard({ background: flatBackdrop(), art: boardArt(), content, format: 'webp' });
    expect(isWatermarkedImage(image)).toBe(true);
  });
});
