/**
 * Draws the Home tab icons for long tasks: the house of the tab bar inside a
 * progress ring, one per quarter, one for "no number yet" and one with a "!".
 * The native tab bar can only show a picture, so each look is a template image
 * (black and alpha, tinted by the bar). Vector paths only, so a run gives the
 * same pixels every time.
 *
 * Usage: vp exec tsx scripts/generate-task-tab-icons.ts
 */
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const OUTPUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../packages/mobile/assets/task-tab');

/** The icon's size in points; iOS phones and iPads are all 2x or 3x. */
const POINTS = 28;
const SCALES = [2, 3];
const CENTRE = POINTS / 2;
const RING_RADIUS = 12.5;
const RING_WIDTH = 2.5;
/** The part of the ring not yet done: thinner and faint, so progress reads without colour. */
const RAIL = { width: 1.5, opacity: 0.3 };

// The house on a 24 unit grid, after the `house` tab symbol: roof, walls, door.
const HOUSE_OUTLINE = 'M3.5 11.5 L12 4 L20.5 11.5 M6 10 V19.5 H18 V10 M10 19.5 V14.5 H14 V19.5';
const HOUSE_FILLED = 'M12 3 L22 11.8 H19 V20.5 H14.2 V14.5 H9.8 V20.5 H5 V11.8 H2 Z';

type Variant = 'outline' | 'filled';

/** `size` is the house's width in points, centred on the given point. */
function house(variant: Variant, size: number, centreX = CENTRE, centreY = CENTRE): string {
  const scale = size / 24;
  const place = `translate(${centreX - size / 2} ${centreY - size / 2}) scale(${scale})`;
  if (variant === 'filled') {
    return `<path transform="${place}" d="${HOUSE_FILLED}" fill="black"/>`;
  }
  return `<path transform="${place}" d="${HOUSE_OUTLINE}" fill="none" stroke="black" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"/>`;
}

const circle = (width: number, opacity = 1) =>
  `<circle cx="${CENTRE}" cy="${CENTRE}" r="${RING_RADIUS}" fill="none" stroke="black" stroke-width="${width}" stroke-opacity="${opacity}"/>`;

/** An arc clockwise from `from`, both as shares of a turn from 12 o'clock. */
function arc(from: number, share: number): string {
  if (share <= 0) {
    return '';
  }
  if (share >= 1) {
    return circle(RING_WIDTH);
  }
  const point = (turn: number) => {
    const angle = turn * 2 * Math.PI - Math.PI / 2;
    return `${(CENTRE + RING_RADIUS * Math.cos(angle)).toFixed(3)} ${(CENTRE + RING_RADIUS * Math.sin(angle)).toFixed(3)}`;
  };
  const large = share > 0.5 ? 1 : 0;
  return `<path d="M${point(from)} A${RING_RADIUS} ${RING_RADIUS} 0 ${large} 1 ${point(from + share)}" fill="none" stroke="black" stroke-width="${RING_WIDTH}" stroke-linecap="round"/>`;
}

const ring = (variant: Variant, from: number, share: number) =>
  `${share >= 1 ? '' : circle(RAIL.width, RAIL.opacity)}${arc(from, share)}${house(variant, 15)}`;

/** The house with a "!" at its top trailing corner: a different shape, not a colour. */
const attention = (variant: Variant) =>
  `${house(variant, 24, CENTRE - 2, CENTRE + 2)}<rect x="23" y="2" width="3.4" height="9" rx="1.7" fill="black"/><circle cx="24.7" cy="14.2" r="1.9" fill="black"/>`;

const ICONS: Record<string, (variant: Variant) => string> = {
  'ring-0': (variant) => ring(variant, 0, 0),
  'ring-25': (variant) => ring(variant, 0, 0.25),
  'ring-50': (variant) => ring(variant, 0, 0.5),
  'ring-75': (variant) => ring(variant, 0, 0.75),
  'ring-100': (variant) => ring(variant, 0, 1),
  // No total yet: a short arc away from 12 o'clock, so it never reads as a quarter done.
  'ring-unknown': (variant) => ring(variant, 0.12, 0.16),
  attention,
};

async function main(): Promise<void> {
  await mkdir(OUTPUT, { recursive: true });
  const jobs = Object.entries(ICONS).flatMap(([name, draw]) =>
    (['outline', 'filled'] as const).flatMap((variant) =>
      SCALES.map((scale) => {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${POINTS * scale}" height="${POINTS * scale}" viewBox="0 0 ${POINTS} ${POINTS}">${draw(variant)}</svg>`;
        return sharp(Buffer.from(svg))
          .png({ compressionLevel: 9 })
          .toFile(path.join(OUTPUT, `${name}-${variant}@${scale}x.png`));
      }),
    ),
  );
  await Promise.all(jobs);
  console.log(`Wrote ${jobs.length} icons to ${OUTPUT}`);
}

void main();
