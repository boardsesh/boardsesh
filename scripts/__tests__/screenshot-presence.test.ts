import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { frameShowcaseComposition } from '../frame-screenshots';
import { readCaptionCatalog } from '../lib/screenshot-presentation';

const caption = readCaptionCatalog('en-US').storePresence;
const panel = (background: string, width = 1206, height = 2622) =>
  sharp({ create: { width, height, channels: 3, background } })
    .png()
    .toBuffer();

describe('live board presence on iPhone', () => {
  it.each([
    [1206, 2622],
    [1320, 2868],
  ])(
    'lifts the Climbs header above the wall without including filters at %i × %i',
    async (width, height) => {
      const climbs = await sharp(await panel('#ff0000', width, height))
        .composite([{ input: await panel('#00ff00', width, 216), top: 156, left: 0 }])
        .png()
        .toBuffer();
      const wall = await panel('#0000ff', width, height);
      const output = await frameShowcaseComposition([climbs, wall], caption, 'store-presence');
      const center = await sharp(output)
        .extract({ left: width / 2, top: 0, width: 1, height })
        .removeAlpha()
        .raw()
        .toBuffer();
      const colors = Array.from({ length: height }, (_, index) => center.toString('hex', index * 3, index * 3 + 3));
      expect(colors.filter((color) => color === '00ff00').length).toBeGreaterThan(100);
      expect(colors.lastIndexOf('00ff00')).toBeLessThan(colors.indexOf('0000ff'));
      expect(colors.filter((color) => color === '0000ff').length).toBeGreaterThan(1000);
      expect(colors).not.toContain('ff0000');
    },
    15000,
  );

  it('requires two matching portrait screens', async () => {
    const raw = await panel('black');
    const landscape = await panel('black', 2622, 1206);
    const frame = (sources: Buffer[]) => frameShowcaseComposition(sources, caption, 'store-presence');
    await expect(frame([raw])).rejects.toThrow(/source count/);
    await expect(frame([raw, landscape])).rejects.toThrow(/same capture device/);
    await expect(frame([landscape, landscape])).rejects.toThrow(/portrait/);
  });
});
