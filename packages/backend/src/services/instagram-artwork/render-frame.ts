import sharp from 'sharp';
import { OG_FAMILY_GROUND, OG_FAMILY_WHITE as WHITE } from '@boardsesh/board-render/og-family';
import { escapePangoMarkup, normalizeOgCardText } from '@boardsesh/board-render/validation';
import type { ArtworkCopy } from './render-copy';

const FONT = process.env.OG_CARD_FONT_FAMILY?.trim() || 'Noto Sans';
const LILAC = '#D1C7FF';
export type Layer = { input: Buffer; left: number; top: number };

export function svg(width: number, height: number, body: string): Buffer {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" font-family="${escapePangoMarkup(FONT)}, sans-serif">${body}</svg>`,
  );
}

/** Keep the brightest glow behind the artwork and out of the text bands. */
export function portraitBackground(): Buffer {
  const contours = Array.from(
    { length: 22 },
    (_, line) =>
      `<path d="M -20 ${95 + line * 18} C 200 ${-110 + line * 26}, ${375 + line * 14} ${280 - line * 7}, ${520 + line * 25} -20"/>`,
  ).join('');
  return svg(
    1080,
    1920,
    `
    <defs>
      <radialGradient id="glow" cx=".5" cy=".46" r=".59">
        <stop stop-color="#6145C5"/><stop offset=".6" stop-color="#302056"/><stop offset="1" stop-color="${OG_FAMILY_GROUND}"/>
      </radialGradient>
      <g id="contours" fill="none" stroke="#A797FF" stroke-width="2" stroke-opacity=".16">${contours}</g>
    </defs>
    <rect width="1080" height="1920" fill="url(#glow)"/>
    <use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#contours"/>
    <use xmlns:xlink="http://www.w3.org/1999/xlink" xlink:href="#contours" transform="rotate(180 540 960)"/>
    <path d="M 96 1350 H 984" stroke="${LILAC}" stroke-width="2" opacity=".27"/>
  `,
  );
}

type TextBlock = {
  text: string;
  x: number;
  y: number;
  size: number;
  width: number;
  height?: number;
  color?: string;
  weight?: number;
  tracking?: number;
};

/**
 * Fit actual Pango ink to the box, including CJK and emoji fallback glyphs.
 * Give long names room for two lines before shrinking to fit. Do not embed
 * user names in SVG, and never interpolate them as Pango markup.
 */
export async function lettering(block: TextBlock): Promise<Layer & { height: number }> {
  const { size, width, color = WHITE, weight = 800, tracking = 0 } = block;
  const text = normalizeOgCardText(block.text, 64);
  const visible = text.replace(/[\s\p{Default_Ignorable_Code_Point}]/gu, '') ? text : '–';
  const wrapped = block.height !== undefined;
  // For long names, wrap at roughly half the run first (about .6 em per
  // character), then shrink both lines together into the reserved space.
  const lineWidth = Math.max(width, Math.round(Array.from(visible).length * size * 0.3));
  const { data, info } = await sharp({
    text: {
      text: `<span foreground="${color}" weight="${weight}" size="${size}pt" letter_spacing="${tracking * 1024}">${escapePangoMarkup(visible)}</span>`,
      font: FONT,
      dpi: 72,
      rgba: true,
      ...(wrapped ? ({ width: lineWidth, align: 'center', wrap: 'word-char' } as const) : {}),
    },
  })
    .resize({ width, height: block.height ?? Math.round(size * 1.2), fit: 'inside', withoutEnlargement: true })
    .png()
    .toBuffer({ resolveWithObject: true });
  return {
    input: data,
    left: Math.round(block.x - info.width / 2),
    top: Math.round(block.y - info.height / 2),
    height: info.height,
  };
}

export async function headingLayers(copy: ArtworkCopy, card: boolean, y: number): Promise<Layer[]> {
  const x = card ? 540 : 450;
  return Promise.all([
    lettering({
      text: copy.eyebrow.toUpperCase(),
      x,
      y,
      width: card ? 850 : 810,
      size: card ? 32 : 33,
      weight: 700,
      tracking: 4,
      color: card ? LILAC : WHITE,
    }),
    lettering({
      text: copy.headline,
      x,
      y: y + (card ? 124 : 118),
      width: card ? 916 : 816,
      height: card ? 172 : 148,
      size: card ? 108 : 87,
      weight: 900,
    }),
  ]);
}

export async function metricLayers(copy: ArtworkCopy, card: boolean, y: number): Promise<Layer[]> {
  const pitch = Math.min(card ? 392 : 346, (card ? 946 : 824) / copy.metrics.length);
  const layers = copy.metrics.flatMap(({ label, text }, index) => {
    const x = (card ? 540 : 450) + pitch * (index - (copy.metrics.length - 1) / 2);
    const width = Math.floor(pitch - 16);
    return [
      lettering({
        text,
        x,
        y,
        width,
        size: card ? 68 : 65,
        ...(label === 'Setter' ? { height: 78, size: 44 } : {}),
      }),
      lettering({
        text: label.toUpperCase(),
        x,
        y: y + 79,
        width,
        size: card ? 24 : 25,
        color: card ? LILAC : WHITE,
        weight: 700,
        tracking: 2,
      }),
    ];
  });
  return Promise.all(layers);
}

// A soft dark outline follows the actual sticker shape, so the same white
// lettering stays readable over sunlit footage without filling the PNG.
export async function outlinedSticker(layers: Layer[], width: number, height: number): Promise<Buffer> {
  const pixels = await sharp({ create: { width, height, channels: 4, background: '#00000000' } })
    .composite(layers)
    .raw()
    .toBuffer();
  const raw = { width, height, channels: 4 as const };
  // Sharp erodes dark pixels, expanding the white (opaque) part of the mask.
  const alpha = await sharp(pixels, { raw }).extractChannel('alpha').erode(3).blur(4).raw().toBuffer();
  const shadow = await sharp({ create: { width, height, channels: 3, background: '#110B22' } })
    .joinChannel(alpha, { raw: { width, height, channels: 1 } })
    .raw()
    .toBuffer();
  return sharp(shadow, { raw })
    .composite([{ input: pixels, raw }])
    .png()
    .toBuffer();
}
