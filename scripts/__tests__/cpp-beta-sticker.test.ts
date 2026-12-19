import sharp from 'sharp';
import { describe, expect, it, vi } from 'vitest';
import { cppBetaSticker } from '../lib/cpp-beta-sticker';
import { isCppBetaStickerSource } from '../lib/screenshot-capture-source';

describe('custom page Reel stickers', () => {
  it('includes the production artwork, overlay renderer and board photos in capture provenance', () => {
    for (const path of [
      'packages/backend/src/services/board-render.ts',
      'packages/backend/src/services/instagram-artwork/render.ts',
      'packages/backend/src/services/instagram-artwork/render-frame.ts',
      'packages/backend/src/services/og-family/card-model.ts',
      'packages/board-renderer/wasm/pkg/board_renderer_wasm_bg.wasm',
      'packages/web/public/images/kilter/product_sizes_layouts_sets/45-1.webp',
      'packages/web/public/images/moonboard/moonboard2024/holdsetd.webp',
      'packages/web/public/images/tension/product_sizes_layouts_sets/21-2.webp',
    ]) {
      expect(isCppBetaStickerSource(path), path).toBe(true);
    }
    expect(isCppBetaStickerSource('packages/backend/src/services/instagram-artwork/__tests__/render.test.ts')).toBe(
      false,
    );
    expect(isCppBetaStickerSource('app-stores/apple/cpp/kilter/screenshots/en-US/iphone-16-pro/06-search.png')).toBe(
      false,
    );
  });

  it('rejects unsupported spray wall stickers', async () => {
    // @ts-expect-error The same check is required when called from plain JavaScript.
    await expect(cppBetaSticker('spray')).rejects.toThrow('supported catalogue board');
  });

  it('stops on an unreadable hold-set photo instead of exporting a partial board', async () => {
    const resize = vi.spyOn(sharp.prototype, 'resize').mockImplementationOnce(() => sharp(Buffer.from('not a WebP')));
    try {
      await expect(cppBetaSticker('kilter')).rejects.toThrow('Unusable kilter board photo');
    } finally {
      resize.mockRestore();
    }
  }, 30_000);

  it.each(['kilter', 'moonboard', 'tension'] as const)(
    'renders a transparent %s sticker with lit start, hand and finish holds',
    async (target) => {
      const root = process.env.BOARD_IMAGES_ROOT;
      const threads = sharp.concurrency();
      const sticker = await cppBetaSticker(target);
      expect(process.env.BOARD_IMAGES_ROOT).toBe(root);
      expect(sharp.concurrency()).toBe(threads);
      expect(await sharp(sticker).metadata()).toMatchObject({ format: 'png', hasAlpha: true });
      const { data: pixels, info } = await sharp(sticker).raw().toBuffer({ resolveWithObject: true });
      expect(pixels[3]).toBe(0);
      // Sample the board only, excluding the white title and the coloured wordmark.
      const first = info.width * 4 * 120;
      const end = info.width * 4 * (info.height - 170);
      let start = 0;
      let hand = 0;
      let finish = 0;
      for (let offset = first; offset < end; offset += 4) {
        const red = pixels[offset];
        const green = pixels[offset + 1];
        const blue = pixels[offset + 2];
        if (green > 185 && red < 95 && blue < 95) {
          start++;
        }
        if (green > 185 && blue > 185 && red < 95) {
          hand++;
        }
        if (red > 185 && green < 95 && (target === 'kilter' ? blue > 185 : blue < 95)) {
          finish++;
        }
      }
      expect(Math.min(start, hand, finish)).toBeGreaterThan(40);
    },
    30_000,
  );
});
