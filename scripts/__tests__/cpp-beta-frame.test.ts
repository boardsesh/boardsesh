import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { frameShowcaseComposition } from '../frame-screenshots';
import { firstBetaRow } from '../lib/cpp-beta-frame';
import { readCaptionCatalog } from '../lib/screenshot-presentation';

async function sample(width: number, height: number, top: number, rowHeight: number, background = 0, row = 28) {
  const pixels = Buffer.alloc(width * height * 3, background);
  pixels.fill(row, width * top * 3, width * (top + rowHeight) * 3);
  return sharp(pixels, { raw: { width, height, channels: 3 } })
    .png()
    .toBuffer();
}

describe('Reel and beta composition', () => {
  it('tracks a translated native prompt and preserves only a real suggestion heading', async () => {
    const raw = await sample(1206, 2622, 1049, 276);
    expect(await firstBetaRow(raw, 'kilter', false)).toEqual({ left: 0, top: 945, width: 1206, height: 380 });
    expect(await firstBetaRow(raw, 'moonboard', false)).toEqual({ left: 0, top: 1049, width: 1206, height: 276 });
  });
  it('finds the first row when the capture uses the light theme', async () => {
    const raw = await sample(1206, 2622, 980, 276, 255, 242);
    expect(await firstBetaRow(raw, 'moonboard', false)).toEqual({ left: 0, top: 980, width: 1206, height: 276 });
  });
  it('enlarges the ascent on a landscape tablet without the empty right side', async () => {
    const raw = await sample(2420, 1668, 536, 184);
    expect(await firstBetaRow(raw, 'spray', true)).toEqual({ left: 0, top: 536, width: 880, height: 184 });
    expect(await firstBetaRow(raw, 'tension', true)).toEqual({ left: 0, top: 467, width: 880, height: 253 });
  });
  it('rejects an empty screen, a clipped row and a missing wall photo', async () => {
    const blank = await sample(1206, 2622, 0, 0);
    const clipped = await sample(1206, 2622, 990, 93);
    await expect(firstBetaRow(blank, 'moonboard', false)).rejects.toThrow('native beta ascent');
    await expect(firstBetaRow(clipped, 'kilter', false)).rejects.toThrow('native beta ascent');
    await expect(
      frameShowcaseComposition([blank], readCaptionCatalog('en-US').cppLinkBeta, 'store-beta', { cpp: 'spray' }),
    ).rejects.toThrow('source count');
  });
});
