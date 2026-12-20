import sharp from 'sharp';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from '../headers';
import { buildOgClimbCardContent } from '../og-card';
import * as ogFamily from '../og-family';
import { encodeWatermarkedCard } from '../partner-watermark';

/**
 * The card's credit check, on the paths a real card never takes: text layers
 * that lost, blanked, moved or covered the wordmark. `renderOgFamilyTextLayers`
 * always lays the wordmark down last, so the only way to reach these is to
 * rewrite what it returns.
 */

type TextLayers = Awaited<ReturnType<typeof ogFamily.renderOgFamilyTextLayers>>;
type LayerEdit = (result: TextLayers) => Promise<TextLayers> | TextLayers;

let editLayers: LayerEdit | null = null;

vi.mock('../og-family', async (importOriginal) => {
  const actual = await importOriginal<typeof ogFamily>();
  return {
    ...actual,
    renderOgFamilyTextLayers: async (content: ogFamily.OgFamilyCardContent) => {
      const result = await actual.renderOgFamilyTextLayers(content);
      return editLayers ? editLayers(result) : result;
    },
  };
});

afterEach(() => {
  editLayers = null;
});

function opaqueBackdrop(): Buffer {
  const pixels = Buffer.alloc(OG_IMAGE_WIDTH * OG_IMAGE_HEIGHT * 4);
  for (let alphaIndex = 3; alphaIndex < pixels.length; alphaIndex += 4) {
    pixels[alphaIndex] = 255;
  }
  return pixels;
}

function boardArt(): ogFamily.OgFamilyArtLayers {
  const width = 300;
  const height = 400;
  return {
    plane: null,
    overlay: Buffer.alloc(width * height * 4, 200),
    width,
    height,
    placement: ogFamily.placeOgFamilyBoard(width, height),
    frame: true,
  };
}

const content = buildOgClimbCardContent({
  name: 'Floats Your Boat',
  grade: '6a/V3',
  angle: 40,
  fontFamily: 'Noto Sans',
});
if (!content) {
  throw new Error('fixture card has nothing to say');
}

const encodeCard = () =>
  encodeWatermarkedCard({ background: opaqueBackdrop(), art: boardArt(), content, format: 'png' });

/** A fully transparent raster the size of the given PNG layer. */
async function blankLike(layer: Buffer): Promise<Buffer> {
  const { width, height } = await sharp(layer).metadata();
  return sharp({ create: { width, height, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .png()
    .toBuffer();
}

describe('encodeWatermarkedCard credit check', () => {
  it('passes the layers the family renderer draws', async () => {
    const image = await encodeCard();
    expect([image.width, image.height]).toEqual([OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT]);
  });

  it('throws when the wordmark layer is missing', async () => {
    editLayers = (result) => ({ ...result, layers: result.layers.slice(0, -1) });
    await expect(encodeCard()).rejects.toThrow(/no wordmark/);
  });

  it('throws when the wordmark layer is drawn with no ink', async () => {
    editLayers = async (result) => {
      const wordmark = result.layers.at(-1);
      if (!wordmark) {
        throw new Error('no wordmark to blank');
      }
      return {
        ...result,
        layers: [...result.layers.slice(0, -1), { ...wordmark, input: await blankLike(wordmark.input) }],
      };
    };
    await expect(encodeCard()).rejects.toThrow(/not drawn whole/);
  });

  it('throws when the wordmark is moved off its place', async () => {
    editLayers = (result) => {
      const wordmark = result.layers.at(-1);
      if (!wordmark) {
        throw new Error('no wordmark to move');
      }
      return { ...result, layers: [...result.layers.slice(0, -1), { ...wordmark, left: wordmark.left - 40 }] };
    };
    await expect(encodeCard()).rejects.toThrow(/not drawn whole/);
  });

  it('throws when another layer is drawn over the wordmark', async () => {
    editLayers = (result) => {
      const [first] = result.layers;
      if (!first) {
        throw new Error('no layer to repeat');
      }
      return { ...result, layers: [...result.layers, { ...first, top: 20 }] };
    };
    await expect(encodeCard()).rejects.toThrow(/no wordmark/);
  });
});
