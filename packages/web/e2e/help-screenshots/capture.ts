import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { Locator, Page } from '@playwright/test';
import sharp from 'sharp';

/** Where the docs site reads help images from: `/images/help/gym/<name>.webp`. */
export const HELP_GYM_SHOT_DIR = resolve(__dirname, '../../../docs/media/images/help/gym');
/** Each shot's shipped size, kept beside the suite so the asset folder holds only images. */
const MANIFEST_PATH = resolve(__dirname, 'gym-shots.json');

/**
 * Website captures are wider than the docs column (about 768 px), so 1600 px
 * keeps them sharp on a 2x screen without shipping the full 2560 px capture.
 * Quality and effort match the phone help shots (scripts/lib/help-shots.ts).
 */
const MAX_WIDTH = 1600;
const WEBP_ENCODE = { quality: 87, effort: 6 } as const;

type Manifest = Record<string, { width: number; height: number; bytes: number }>;

function readManifest(): Manifest {
  return existsSync(MANIFEST_PATH) ? (JSON.parse(readFileSync(MANIFEST_PATH, 'utf8')) as Manifest) : {};
}

/**
 * Hide what changes between runs (the caret, relative clocks stay as captured)
 * and settle animations, so a re-capture only differs where the UI did.
 */
async function settle(page: Page): Promise<void> {
  await page.addStyleTag({
    content:
      '*, *::before, *::after { caret-color: transparent !important; transition: none !important; animation: none !important; }',
  });
  await page.evaluate(async () => {
    await document.fonts.ready;
    // Dev-server furniture that a production page never shows: Next's dev
    // indicator and the dev translation editor's floating button.
    document.querySelectorAll('nextjs-portal').forEach((portal) => portal.remove());
    for (const button of document.querySelectorAll('button')) {
      if (button.textContent?.trim() !== 'Edit translations') {
        continue;
      }
      let floating: HTMLElement | null = button;
      while (floating && getComputedStyle(floating).position !== 'fixed') {
        floating = floating.parentElement;
      }
      (floating ?? button).style.setProperty('display', 'none', 'important');
    }
  });
}

type ShotOptions = {
  /** Shoot exactly this element. */
  target?: Locator;
  /**
   * Shoot the page from the top of this element down, at most `maxHeight` CSS
   * pixels, padded by 16 px. Keeps the site header and footer out of tab shots.
   */
  region?: Locator;
  /** Start the region at this element's top instead of the region's own. */
  top?: Locator;
  maxHeight?: number;
};

/**
 * Shoot the page, one element or one region, then write `<name>.webp` and record
 * its size in gym-shots.json, which the help pages' `width`/`height` props must match.
 */
export async function shoot(page: Page, name: string, options: ShotOptions = {}): Promise<void> {
  await settle(page);
  let png: Buffer;
  if (options.target) {
    png = await options.target.screenshot({ animations: 'disabled' });
  } else if (options.region) {
    const box = await options.region.boundingBox();
    const topBox = options.top ? await options.top.boundingBox() : box;
    if (!box || !topBox) {
      throw new Error(`${name}: the region to shoot is not on screen`);
    }
    const padding = 16;
    const bottom = box.y + box.height;
    png = await page.screenshot({
      animations: 'disabled',
      fullPage: true,
      clip: {
        x: Math.max(0, box.x - padding),
        y: Math.max(0, topBox.y - padding),
        width: box.width + padding * 2,
        height: Math.min(bottom - topBox.y, options.maxHeight ?? 900) + padding * 2,
      },
    });
  } else {
    png = await page.screenshot({ animations: 'disabled' });
  }
  const { data, info } = await sharp(png)
    .resize({ width: MAX_WIDTH, withoutEnlargement: true })
    .webp(WEBP_ENCODE)
    .toBuffer({ resolveWithObject: true });
  const output = resolve(HELP_GYM_SHOT_DIR, `${name}.webp`);
  mkdirSync(dirname(output), { recursive: true });
  writeFileSync(output, data);

  const manifest = readManifest();
  manifest[name] = { width: info.width, height: info.height, bytes: data.length };
  const sorted = Object.fromEntries(Object.entries(manifest).sort(([left], [right]) => left.localeCompare(right)));
  writeFileSync(MANIFEST_PATH, `${JSON.stringify(sorted, null, 2)}\n`);
}
