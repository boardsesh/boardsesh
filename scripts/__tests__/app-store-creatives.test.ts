/// <reference types="node" />
import { randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_HEADER_SOURCES,
  parseCreativeArguments,
  renderStoreCreatives,
  STORE_CREATIVE_VARIANTS,
} from '../app-store-creatives';
import { CPP_TARGETS, readCppPage } from '../lib/screenshot-cpp';
import { extractScreenshotIsland } from '../lib/screenshot-island';
import {
  frameShowcaseComposition,
  FAN_HEADER_SLOTS,
  frameStoreHeader,
  renderShowcaseText,
  STORE_CREATIVE_PLACEMENTS,
} from '../frame-screenshots';
import {
  CAPTION_LOCALES,
  IOS_CAMPAIGN_CAPTURE_NAMES,
  PRESENTATION_ROOT,
  readCaptionCatalog,
  resolveScreenshotRecipes,
  sha256Screenshot,
} from '../lib/screenshot-presentation';

const directories: string[] = [];
const directory = () => {
  const pathname = mkdtempSync(join(tmpdir(), 'store-creative-'));
  directories.push(pathname);
  return pathname;
};
afterEach(() => {
  for (const pathname of directories.splice(0)) {
    rmSync(pathname, { recursive: true, force: true });
  }
});

async function capture(width = 1206, height = 2622): Promise<Buffer> {
  return sharp({ create: { width, height, channels: 3, background: '#214736' } })
    .composite([{ input: randomBytes(256 * 128 * 3), raw: { width: 256, height: 128, channels: 3 } }])
    .png()
    .toBuffer();
}

async function islandCapture(width = 1206, height = 2622): Promise<Buffer> {
  return sharp(
    Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <rect width="100%" height="100%" fill="#ff0000"/>
    <rect x="42" y="42" width="${width - 84}" height="450" rx="150" fill="black"/>
    <rect x="250" y="400" width="200" height="40" fill="#00ff00"/>
  </svg>`),
  )
    .png()
    .toBuffer();
}

describe('multiboard App Store campaign', () => {
  it.each([
    [1206, 2622],
    [1320, 2868],
  ])('centers native Island controls without wallpaper at %i×%i', async (width, height) => {
    const source = await islandCapture(width, height);
    const cutout = await extractScreenshotIsland(source);
    const isolated = await sharp(cutout).raw().toBuffer({ resolveWithObject: true });
    expect(isolated.info.channels).toBe(4);
    expect(isolated.data[3]).toBe(0);
    const framed = await frameShowcaseComposition([source], readCaptionCatalog('en-US').storeIsland, 'store-island');
    const pixels = await sharp(framed).removeAlpha().raw().toBuffer();
    let controlPixels = 0;
    let wallpaperPixels = 0;
    let left = width;
    let right = 0;
    let top = height;
    let bottom = 0;
    for (let offset = 0; offset < pixels.length; offset += 3) {
      if (pixels[offset] === 0 && pixels[offset + 1] === 255 && pixels[offset + 2] === 0) {
        controlPixels++;
      }
      if (pixels[offset] === 255 && pixels[offset + 1] === 0 && pixels[offset + 2] === 0) {
        wallpaperPixels++;
      }
      if (pixels[offset] === 0 && pixels[offset + 1] === 0 && pixels[offset + 2] === 0) {
        const column = (offset / 3) % width;
        const row = Math.floor(offset / 3 / width);
        left = Math.min(left, column);
        right = Math.max(right, column);
        top = Math.min(top, row);
        bottom = Math.max(bottom, row);
      }
    }
    expect(controlPixels).toBeGreaterThan(1000);
    expect(wallpaperPixels).toBe(0);
    expect(Math.abs((left + right) / 2 - width / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs((top + bottom) / 2 - height / 2)).toBeLessThanOrEqual(1);
  });

  it('refuses an Island crop when the native silhouette is missing', async () => {
    await expect(extractScreenshotIsland(await capture())).rejects.toThrow('silhouette is missing');
    const blackScreen = await sharp({
      create: { width: 1206, height: 2622, channels: 3, background: '#000000' },
    })
      .png()
      .toBuffer();
    await expect(extractScreenshotIsland(blackScreen)).rejects.toThrow('outline does not match');
  });

  it('keeps every native footer visible below a longer localized headline', async () => {
    const colors = ['#ff0000', '#00ff00', '#0000ff'];
    const sources = await Promise.all(
      colors.map(async (color) =>
        sharp({ create: { width: 1206, height: 2622, channels: 3, background: '#214736' } })
          .composite([
            {
              input: await sharp({ create: { width: 1206, height: 80, channels: 3, background: color } })
                .png()
                .toBuffer(),
              left: 0,
              top: 2542,
            },
          ])
          .png()
          .toBuffer(),
      ),
    );
    const caption = {
      ...readCaptionCatalog('de').storeMoreBoards,
      headline: 'Mehr Boards.\nDieselbe App.\nFür deine Crew.',
    };
    const framed = await frameShowcaseComposition(sources, caption, 'store-boards');
    const pixels = await sharp(framed).raw().toBuffer();
    const footerPixels = [0, 0, 0];
    for (let offset = 0; offset < pixels.length; offset += 3) {
      for (let channel = 0; channel < 3; channel++) {
        if (
          pixels[offset + channel] === 255 &&
          pixels[offset + ((channel + 1) % 3)] === 0 &&
          pixels[offset + ((channel + 2) % 3)] === 0
        ) {
          footerPixels[channel]++;
        }
      }
    }
    for (const count of footerPixels) {
      expect(count).toBeGreaterThan(1000);
    }
  });

  it('loads Instrument Serif rather than substituting the sans-serif italic face', async () => {
    const sample = 'app. queue.';
    const serif = await renderShowcaseText(sample, 120, 1100, '#FFFFFF', { emphasis: sample });
    const sans = await sharp({
      text: {
        text: '<span foreground="#FFFFFF">app. queue.</span>',
        font: 'Inter Tight Italic 120',
        fontfile: join(PRESENTATION_ROOT, 'fonts', 'InterTight-Regular.ttf'),
        width: 1100,
        dpi: 72,
        rgba: true,
      },
    })
      .png()
      .toBuffer({ resolveWithObject: true });
    // With CoreText fallback both faces have identical pixels and widths.
    // The pinned Instrument Serif glyphs are distinctly narrower than Inter.
    expect(serif.info.width).toBeLessThan(sans.info.width * 0.9);
    expect(sha256Screenshot(serif.data)).not.toBe(sha256Screenshot(sans.data));
  });

  it('requires the complete native scenario and names the exact hardware in source order', () => {
    const recipes = resolveScreenshotRecipes('ios', 'iphone-16-pro', IOS_CAMPAIGN_CAPTURE_NAMES);
    expect(recipes).toHaveLength(9);
    expect(recipes.map((recipe) => recipe.output)).toEqual([
      '00-your-boards.png',
      '01-spray-wall.png',
      '02-more-boards.png',
      '03-your-crew.png',
      '04-on-the-wall.png',
      '05-one-logbook.png',
      '06-session-plan.png',
      '07-live-activity.png',
      '08-next-project.png',
    ]);
    expect(recipes[0].sources).toEqual(['00-board-view.png', '14-spray-board-view.png', '10-moonboard-board-view.png']);
    expect(recipes[1]).toMatchObject({ layout: 'store-spray', sources: ['14-spray-board-view.png'] });
    expect(recipes[2].sources).toEqual([
      '11-woods-board-view.png',
      '12-decoy-board-view.png',
      '13-grasshopper-board-view.png',
    ]);
    expect(recipes[2].sources).toContain('12-decoy-board-view.png');
    expect(recipes[3].sources).toEqual(['15-crew-queue.png']);
    expect(recipes[7]).toMatchObject({ sources: [], liveActivity: { boardFamily: 'kilter' } });
    for (const missing of ['14-spray-board-view.png', '12-decoy-board-view.png', '16-wall-status.png']) {
      expect(() =>
        resolveScreenshotRecipes(
          'ios',
          'iphone-16-pro',
          IOS_CAMPAIGN_CAPTURE_NAMES.filter((name) => name !== missing),
        ),
      ).toThrow('Incomplete or unknown');
    }
    expect(() =>
      resolveScreenshotRecipes('ios', 'iphone-16-pro', [...IOS_CAMPAIGN_CAPTURE_NAMES, 'unknown.png']),
    ).toThrow();
    expect(() =>
      resolveScreenshotRecipes('ios', 'iphone-16-pro', [...IOS_CAMPAIGN_CAPTURE_NAMES, IOS_CAMPAIGN_CAPTURE_NAMES[0]]),
    ).toThrow();
  });

  it.each(CAPTION_LOCALES)(
    'renders localized opening, crew and island without overflowing: %s',
    async (locale) => {
      const raw = await capture();
      const catalog = readCaptionCatalog(locale);
      for (const [caption, layout] of [
        [catalog.storeBoards, 'store-boards'],
        [catalog.storeSpray, 'store-spray'],
        [catalog.storeCrew, 'store-queue'],
        [catalog.storeIsland, 'store-island'],
      ] as const) {
        const sources =
          layout === 'store-boards' ? [raw, raw, raw] : [layout === 'store-island' ? await islandCapture() : raw];
        const framed = await frameShowcaseComposition(sources, caption, layout);
        expect(await sharp(framed).metadata()).toMatchObject({ width: 1206, height: 2622, hasAlpha: false });
        if (layout === 'store-spray') {
          const corner = await sharp(framed)
            .extract({ left: 0, top: 0, width: 1, height: 1 })
            .removeAlpha()
            .raw()
            .toBuffer();
          expect([...corner]).toEqual([244, 241, 251]);
        }
      }
    },
    60_000,
  );

  it('exports opaque dedicated placements with source provenance outside screenshot uploads', async () => {
    const input = directory();
    const output = directory();
    const raw = await capture();
    const names = ['00-board-view.png', '14-spray-board-view.png', '10-moonboard-board-view.png'];
    const fanOnly = DEFAULT_HEADER_SOURCES.filter((name) => !names.includes(name));
    for (const name of [...names, ...fanOnly].filter((name) => name !== '14-spray-board-view.png')) {
      writeFileSync(join(input, name), raw);
    }
    await expect(renderStoreCreatives({ input, output, locale: 'en-US', device: 'iphone-16-pro' })).rejects.toThrow(
      '14-spray-board-view.png',
    );
    writeFileSync(join(input, names[1]), raw);
    const saved = await renderStoreCreatives({ input, output, locale: 'en-US', device: 'iphone-16-pro' });
    const localizedOutput = join(output, 'default', 'en-US');
    expect(saved).toEqual(['header.png', 'search-results.png'].map((name) => join(localizedOutput, name)));
    for (const [placement, dimensions] of Object.entries(STORE_CREATIVE_PLACEMENTS)) {
      const rendered = readFileSync(join(localizedOutput, `${placement}.png`));
      expect(await sharp(rendered).metadata()).toMatchObject({ ...dimensions, hasAlpha: false });
    }
    const manifest = JSON.parse(readFileSync(join(localizedOutput, 'creative-assets.json'), 'utf8')) as {
      header: { sourceOrder: string[]; slots: unknown[] };
      sources: Record<string, { sha256: string }>;
      assets: Array<{ file: string; sha256: string }>;
    };
    expect(Object.keys(manifest.sources)).toEqual([...names, ...fanOnly]);
    expect(manifest.header.sourceOrder).toEqual([...DEFAULT_HEADER_SOURCES]);
    expect(manifest.header.slots).toHaveLength(7);
    expect(manifest.sources[names[0]].sha256).toBe(sha256Screenshot(raw));
    for (const asset of manifest.assets) {
      expect(asset.sha256).toBe(sha256Screenshot(readFileSync(join(localizedOutput, asset.file))));
    }
    await expect(
      renderStoreCreatives({
        input,
        output: 'app-stores/apple/screenshots/en-US',
        locale: 'en-US',
        device: 'iphone-16-pro',
      }),
    ).rejects.toThrow('screenshot upload tree');
    await expect(
      renderStoreCreatives({ input, output: input, locale: 'en-US', device: 'iphone-16-pro' }),
    ).rejects.toThrow('separate');
  }, 60_000);

  it.each(CPP_TARGETS.flatMap((variant) => CAPTION_LOCALES.map((locale) => [variant, locale] as const)))(
    'exports the %s CPP from its own fresh %s sources',
    async (variant, locale) => {
      const input = directory();
      const output = directory();
      const raw = await capture();
      for (const name of ['hero-1.png', 'hero-2.png', 'hero-3.png']) {
        writeFileSync(join(input, name), raw);
      }
      const saved = await renderStoreCreatives({ input, output, locale, variant, device: 'iphone-16-pro' });
      expect(saved).toEqual(['header.png', 'search-results.png'].map((name) => join(output, variant, locale, name)));
      const manifest = JSON.parse(readFileSync(join(output, variant, locale, 'creative-assets.json'), 'utf8')) as {
        variant: string;
        locale: string;
        cppManifestSha256: string;
        sources: Record<string, { sha256: string }>;
        header: { textless: boolean; sourceOrder: string[]; needsAppStoreConnectPreview: boolean };
        photo?: { file: string; sha256: string; dimOpacity: number; consent: string };
      };
      expect(manifest).toMatchObject({
        variant,
        locale,
        header: { textless: true, needsAppStoreConnectPreview: true },
      });
      expect(manifest.cppManifestSha256).toMatch(/^[a-f0-9]{64}$/);
      const recipe = readCppPage(variant).recipes.phone[0];
      expect(Object.keys(manifest.sources)).toEqual(recipe.sources);
      expect(manifest.header.sourceOrder).toEqual(
        variant === 'spray' ? ['hero-2.png', 'hero-1.png', 'hero-3.png'] : recipe.sources,
      );
      if (variant === 'spray') {
        expect(manifest.photo).toMatchObject({ file: readCppPage('spray').primaryBoard.photo, dimOpacity: 0.3 });
        expect(manifest.photo?.consent).toContain('consent record');
        expect(manifest.photo?.sha256).toBe(sha256Screenshot(readFileSync(readCppPage('spray').primaryBoard.photo!)));
      } else {
        expect(manifest.photo).toBeUndefined();
      }
      for (const savedFile of saved) {
        expect(await sharp(savedFile).metadata()).toMatchObject({ hasAlpha: false });
      }
      await expect(
        renderStoreCreatives({
          input,
          output: `app-stores/apple/cpp/${variant}/screenshots/${locale}`,
          locale,
          variant,
          device: 'iphone-16-pro',
        }),
      ).rejects.toThrow('screenshot upload tree');
    },
    60_000,
  );

  it('centers textless header panels with complete native footer pixels', async () => {
    const colors = ['#ff0000', '#00ff00', '#0000ff'];
    const sources = await Promise.all(
      colors.map((color) =>
        sharp({ create: { width: 1206, height: 2622, channels: 3, background: color } })
          .png()
          .toBuffer(),
      ),
    );
    const header = await frameStoreHeader(sources);
    expect(await sharp(header).metadata()).toMatchObject({ ...STORE_CREATIVE_PLACEMENTS.header, hasAlpha: false });
    const pixels = await sharp(header).removeAlpha().raw().toBuffer();
    const pixel = (left: number, top: number) => [
      ...pixels.subarray((top * 3840 + left) * 3, (top * 3840 + left) * 3 + 3),
    ];
    // Inside the true native panels, including their lower native content.
    expect(pixel(1320, 200)).toEqual([255, 0, 0]);
    expect(pixel(1920, 200)).toEqual([0, 255, 0]);
    expect(pixel(2520, 200)).toEqual([0, 0, 255]);
    expect(pixel(1320, 1280)).toEqual([255, 0, 0]);
    expect(pixel(1920, 1400)).toEqual([0, 255, 0]);
    expect(pixel(2520, 1280)).toEqual([0, 0, 255]);
    expect(pixel(0, 0)).toEqual([17, 10, 32]);
    const sprayHeader = await frameStoreHeader(sources, { sprayPhoto: sources[0] });
    const photoPixels = await sharp(sprayHeader)
      .extract({ left: 1920, top: 1500, width: 1, height: 1 })
      .removeAlpha()
      .raw()
      .toBuffer();
    // A real, dimmed photo remains visible below the native foreground capture.
    expect(photoPixels[0]).toBeGreaterThan(170);
    expect(photoPixels[0]).toBeLessThan(190);
    expect([...photoPixels.subarray(1)]).toEqual([0, 0]);
    await expect(frameStoreHeader(sources.slice(0, 2))).rejects.toThrow('3 native');
  });

  it('fans seven default boards with the hero in front and the three middle boards inside the iPhone crop', async () => {
    const colors = ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff', '#ff00ff', '#ffffff'];
    const sources = await Promise.all(
      colors.map((color) =>
        sharp({ create: { width: 1206, height: 2622, channels: 3, background: color } })
          .png()
          .toBuffer(),
      ),
    );
    const header = await frameStoreHeader(sources, { slots: FAN_HEADER_SLOTS });
    expect(await sharp(header).metadata()).toMatchObject({ ...STORE_CREATIVE_PLACEMENTS.header, hasAlpha: false });
    const pixels = await sharp(header).removeAlpha().raw().toBuffer();
    const pixel = (left: number, top: number) => [
      ...pixels.subarray((top * 3840 + left) * 3, (top * 3840 + left) * 3 + 3),
    ];
    // Undimmed middle trio, hero on top where it overlaps its neighbours.
    expect(pixel(1320, 400)).toEqual([0, 0, 255]);
    expect(pixel(1920, 400)).toEqual([255, 255, 0]);
    expect(pixel(1640, 400)).toEqual([255, 255, 0]);
    expect(pixel(2520, 400)).toEqual([0, 255, 255]);
    // Outer phones are shaded, never replaced: still their own hue, darker.
    const outer = pixel(290, 600);
    expect(outer[0]).toBeGreaterThan(150);
    expect(outer[0]).toBeLessThan(255);
    expect(outer.slice(1)).toEqual([0, 0]);
    expect(pixel(3550, 600)[0]).toBeLessThan(255);
    await expect(frameStoreHeader(sources.slice(0, 3), { slots: FAN_HEADER_SLOTS })).rejects.toThrow('7 native');
  });

  it('rejects compressed video frames, blank images and mismatched devices', async () => {
    const input = directory();
    const output = directory();
    const raw = await capture(800, 1738);
    for (const name of ['00-board-view.png', '14-spray-board-view.png', '10-moonboard-board-view.png']) {
      writeFileSync(join(input, name), raw);
    }
    await expect(renderStoreCreatives({ input, output, locale: 'en-US', device: 'iphone-16-pro' })).rejects.toThrow();
    const blank = await sharp({
      create: { width: 1206, height: 2622, channels: 3, background: '#000000' },
    })
      .png()
      .toBuffer();
    for (const name of DEFAULT_HEADER_SOURCES) {
      writeFileSync(join(input, name), blank);
    }
    await expect(renderStoreCreatives({ input, output, locale: 'en-US', device: 'iphone-16-pro' })).rejects.toThrow(
      'likely blank',
    );
    const native = await capture();
    await expect(
      frameShowcaseComposition([native, raw, native], readCaptionCatalog('en-US').storeBoards, 'store-boards'),
    ).rejects.toThrow('same capture device');
  });

  it.each(['header', 'search-results'] as const)(
    'preserves all three native footers in the %s placement',
    async (placement) => {
      const markers = ['#ff0000', '#00ff00', '#0000ff'];
      const sources = await Promise.all(
        markers.map(async (color) =>
          sharp({ create: { width: 1320, height: 2868, channels: 3, background: '#214736' } })
            .composite([
              {
                input: await sharp({ create: { width: 1320, height: 100, channels: 3, background: color } })
                  .png()
                  .toBuffer(),
                left: 0,
                top: 2768,
              },
            ])
            .png()
            .toBuffer(),
        ),
      );
      const framed = await frameShowcaseComposition(sources, readCaptionCatalog('es').storeBoards, 'store-boards', {
        placement,
      });
      expect(await sharp(framed).metadata()).toMatchObject({
        ...STORE_CREATIVE_PLACEMENTS[placement],
        hasAlpha: false,
      });
      const pixels = await sharp(framed).removeAlpha().raw().toBuffer();
      const counts = [0, 0, 0];
      const colors = [
        [255, 0, 0],
        [0, 255, 0],
        [0, 0, 255],
      ];
      for (let offset = 0; offset < pixels.length; offset += 3) {
        for (const [index, color] of colors.entries()) {
          if (color.every((channel, channelIndex) => pixels[offset + channelIndex] === channel)) {
            counts[index]++;
          }
        }
      }
      for (const count of counts) {
        expect(count).toBeGreaterThan(1000);
      }
      await expect(
        frameShowcaseComposition(sources.slice(0, 2), readCaptionCatalog('en-US').storeBoards, 'store-boards', {
          placement,
        }),
      ).rejects.toThrow('source count');
    },
    60_000,
  );

  it('requires an explicit supported locale and capture device', () => {
    const args = [
      '--input',
      '/tmp/native',
      '--output',
      '/tmp/creatives',
      '--device',
      'iphone-16-pro',
      '--locale',
      'es',
    ];
    expect(parseCreativeArguments(args)).toMatchObject({ locale: 'es', device: 'iphone-16-pro' });
    for (const variant of STORE_CREATIVE_VARIANTS) {
      expect(parseCreativeArguments([...args, '--variant', variant])).toMatchObject({ variant });
    }
    expect(() => parseCreativeArguments([...args, '--variant', 'woods'])).toThrow('Usage');
    expect(() => parseCreativeArguments(args.slice(0, -2))).toThrow('Usage');
    expect(() => parseCreativeArguments([...args, '--locale', 'en-US'])).toThrow('Invalid');
    expect(parseCreativeArguments([...args.slice(0, -1), 'it']).locale).toBe('it');
    expect(() => parseCreativeArguments([...args.slice(0, -1), 'nl'])).toThrow('Usage');
  });
});
