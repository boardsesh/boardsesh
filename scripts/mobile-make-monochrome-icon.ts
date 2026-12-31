/// <reference types="node" />

/**
 * Derives the Android 13+ themed-icon layer (`monochromeImage`) from the
 * production adaptive icon. Nothing is drawn: the coloured parts of the brand
 * mark (four panels and the centre hold) become the silhouette, and the black
 * phone frames between them become the gaps that keep it readable. The 16 lit
 * holds are cut out of the panels.
 *
 * Android only reads the alpha channel and applies the theme colour itself, so
 * one file serves both the production and the "Boardsesh Dev" app.
 *
 * Re-run this whenever the brand mark changes: `vp exec tsx scripts/mobile-make-monochrome-icon.ts`.
 * If the holds moved, update LIT_HOLD_CENTRES first.
 * To use a hand-drawn silhouette instead, replace the PNG and delete this script.
 */

import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS_DIR = resolve(ROOT_DIR, 'packages', 'mobile', 'assets');
const SOURCE_PATH = resolve(ASSETS_DIR, 'adaptive-icon.png');
const OUTPUT_PATH = resolve(ASSETS_DIR, 'monochrome-icon.png');

// The frames are near-neutral black; the panels and hold are saturated.
const MIN_PANEL_CHROMA = 55;
const MIN_OPAQUE_ALPHA = 128;
// Smooths the jagged edge the hard threshold leaves, without rounding the phone shapes.
const MEDIAN_WINDOW_PX = 9;
const EDGE_BLUR_SIGMA = 1.2;
// Centres of the lit holds in adaptive-icon.png, in its 1024px space.
const LIT_HOLD_CENTRES = [
  [342, 286],
  [330, 374],
  [426, 374],
  [407, 449],
  [639, 326],
  [717, 332],
  [592, 379],
  [638, 423],
  [394, 604],
  [442, 652],
  [317, 679],
  [366, 721],
  [630, 603],
  [606, 678],
  [706, 680],
  [676, 742],
] as const;
// The mark draws them at 13.5px. Slightly larger cut-outs survive launcher size.
const HOLD_CUTOUT_RADIUS_PX = 18;
// No launcher mask crops the central 66dp circle of the 108dp layer.
const SAFE_ZONE_RATIO = 66 / 108;

async function main(): Promise<void> {
  const { data: pixels, info } = await sharp(SOURCE_PATH).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width, height, channels } = info;
  const maskFormat = { raw: { width, height, channels: 1 as const } };

  const panelMask = Buffer.alloc(width * height);
  for (let pixelIndex = 0; pixelIndex < panelMask.length; pixelIndex++) {
    const [red, green, blue, alpha] = pixels.subarray(pixelIndex * channels, (pixelIndex + 1) * channels);
    const chroma = Math.max(red, green, blue) - Math.min(red, green, blue);
    panelMask[pixelIndex] = alpha >= MIN_OPAQUE_ALPHA && chroma >= MIN_PANEL_CHROMA ? 255 : 0;
  }

  const silhouette = await sharp(panelMask, maskFormat)
    .median(MEDIAN_WINDOW_PX)
    .blur(EDGE_BLUR_SIGMA)
    .toColourspace('b-w')
    .raw()
    .toBuffer();

  let silhouetteRadius = 0;
  for (let pixelIndex = 0; pixelIndex < silhouette.length; pixelIndex++) {
    if (silhouette[pixelIndex] < MIN_OPAQUE_ALPHA) {
      continue;
    }
    const offsetX = (pixelIndex % width) - width / 2;
    const offsetY = Math.floor(pixelIndex / width) - height / 2;
    silhouetteRadius = Math.max(silhouetteRadius, Math.hypot(offsetX, offsetY));
  }

  const scale = Math.min(1, (width * SAFE_ZONE_RATIO) / 2 / silhouetteRadius);
  const scaledSize = Math.floor((width * scale) / 2) * 2;
  const margin = (width - scaledSize) / 2;
  const holdCutouts = LIT_HOLD_CENTRES.map(
    ([centreX, centreY]) => `<circle cx="${centreX}" cy="${centreY}" r="${HOLD_CUTOUT_RADIUS_PX}"/>`,
  ).join('');
  const holdLayer = Buffer.from(`<svg width="${width}" height="${height}">${holdCutouts}</svg>`);
  const silhouetteLayer = await sharp({ create: { width, height, channels: 3, background: '#ffffff' } })
    .joinChannel(silhouette, maskFormat)
    .png()
    .toBuffer();
  const layerWithHolds = await sharp(silhouetteLayer)
    .composite([{ input: holdLayer, blend: 'dest-out' }])
    .png()
    .toBuffer();

  await sharp(layerWithHolds)
    .resize(scaledSize, scaledSize)
    .extend({ top: margin, bottom: margin, left: margin, right: margin, background: '#ffffff00' })
    .png({ compressionLevel: 9 })
    .toFile(OUTPUT_PATH);

  console.log(
    `[mobile:make-monochrome-icon] adaptive-icon.png -> assets/monochrome-icon.png (scale ${scale.toFixed(3)})`,
  );
}

main().catch((error: unknown) => {
  console.error('[mobile:make-monochrome-icon] Failed to generate the themed icon layer.');
  console.error(error);
  process.exit(1);
});
