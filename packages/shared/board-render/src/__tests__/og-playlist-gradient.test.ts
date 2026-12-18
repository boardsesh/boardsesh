import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { composeOgFamilyCard, placeOgFamilyBoard } from '../og-family';
import { OG_IMAGE_WIDTH, OG_IMAGE_HEIGHT } from '../headers';

describe('playlist share preview', () => {
  it('keeps the gradient visible through the board without mutating the shared plane', async () => {
    const plane = Buffer.from([255, 255, 255, 255, 0, 0, 0, 0]);
    const placement = placeOgFamilyBoard(2, 1);
    const { buffer } = await composeOgFamilyCard({
      background: ['#000000', '#0000FF'],
      slot: 'full',
      art: { plane, overlay: null, width: 2, height: 1, placement, frame: true },
      textLayers: [],
      format: 'png',
    });
    const pixels = await sharp(buffer).removeAlpha().raw().toBuffer();
    const boardOffset = 3 * (placement.canvasTop * OG_IMAGE_WIDTH + placement.canvasLeft);
    expect(pixels[boardOffset]).toBe(102);
    expect(pixels[boardOffset + 3]).toBe(0);
    expect(plane[3]).toBe(255);
    expect(pixels[2]).toBeLessThan(2);
    expect(pixels[3 * OG_IMAGE_HEIGHT * OG_IMAGE_WIDTH - 1]).toBeGreaterThan(253);
  });
});
