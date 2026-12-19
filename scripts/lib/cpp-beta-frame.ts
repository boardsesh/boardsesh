import sharp from 'sharp';
import { cppBetaSticker } from './cpp-beta-sticker';
import type { CppTarget } from './screenshot-cpp';
import type { ScreenshotCaption } from './screenshot-presentation';
import { renderShowcaseText } from './screenshot-text';

const cream = '#FFF9EE';
const lime = '#DAFF81';
const violet = '#6943F5';

function backdrop(width: number, height: number, wide: boolean) {
  const step = Math.round(width * (wide ? 0.023 : 0.05));
  return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
      <pattern id="dots" width="${step}" height="${step}" patternUnits="userSpaceOnUse">
        <circle cx="${step / 2}" cy="${step / 2}" r="${step / 24}" fill="#fff" opacity=".135"/>
      </pattern>
      <radialGradient id="glow">
        <stop stop-color="#A75DFF" stop-opacity=".96"/>
        <stop offset=".55" stop-color="${violet}" stop-opacity=".54"/>
        <stop offset="1" stop-color="#150D2F" stop-opacity="0"/>
      </radialGradient>
    </defs>
    <rect width="100%" height="100%" fill="#110D20"/>
    <ellipse cx="${wide ? 73 : 52}%" cy="51%" rx="${wide ? 44 : 88}%" ry="${wide ? 87 : 39}%" fill="url(#glow)"/>
    <rect width="100%" height="100%" fill="url(#dots)"/>
  </svg>`);
}

async function titleLines(caption: ScreenshotCaption, copyWidth: number, maxSize: number) {
  const lines = caption.headline.split('\n');
  if (lines.length !== 2 || lines[1] !== caption.emphasis) {
    throw new Error('Reel caption requires two lines and emphasis on the second');
  }
  for (let size = Math.round(maxSize); size > maxSize * 0.64; size -= 2) {
    const first = await renderShowcaseText(lines[0], size, copyWidth, cream, { bold: true });
    const second = await renderShowcaseText(lines[1], Math.round(size * 1.1), copyWidth, lime, { emphasis: lines[1] });
    if ([first, second].every(({ info }) => info.height <= size * 1.2 && info.width <= copyWidth)) {
      return [first, second];
    }
  }
  throw new Error(`Beta headline does not fit: ${caption.headline}`);
}

// A longer translation can push the results down. The full-width, 92pt
// ascent row is the first solid band on the left edge of ShareBetaView.
// Keep the caption match heading only on boards where the app shows it.
export async function firstBetaRow(raw: Buffer, target: CppTarget, wide: boolean) {
  const scale = wide ? 2 : 3;
  const { width, height } = await sharp(raw).metadata();
  const edge = await sharp(raw)
    .extract({ left: 0, top: 0, width: 1, height })
    .removeAlpha()
    .greyscale()
    .raw()
    .toBuffer();
  const start = 210 * scale;
  const rowTop = edge.findIndex((tone, index) => index > start && tone !== edge[start]);
  const rowBottom = edge.findIndex((tone, index) => index > rowTop && tone !== edge[rowTop]);
  if (rowTop < 0 || Math.abs(rowBottom - rowTop - 92 * scale) > 2) {
    throw new Error('Missing first native beta ascent');
  }
  const heading = target === 'kilter' || target === 'tension' ? Math.round(34.5 * scale) : 0;
  return { left: 0, top: rowTop - heading, width: wide ? 440 * scale : width, height: rowBottom - rowTop + heading };
}

async function pickerPanel(raw: Buffer, target: CppTarget, wide: boolean, panelWidth: number) {
  const crop = await firstBetaRow(raw, target, wide);
  const panelHeight = Math.round((panelWidth * crop.height) / crop.width);
  const radius = Math.round(panelWidth * 0.054);
  const border = Math.round(panelWidth * 0.004);
  const depth = Math.round(panelWidth * 0.016);
  const rounded = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${panelWidth}" height="${panelHeight}">
    <rect width="100%" height="100%" rx="${radius}" fill="white"/>
  </svg>`);
  const capture = await sharp(raw)
    .extract(crop)
    .resize(panelWidth, panelHeight)
    .composite([{ input: rounded, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const panel =
    Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${panelWidth + 2 * border + depth}" height="${panelHeight + 2 * border + depth}">
    <rect x="${depth}" y="${depth}" width="${panelWidth + 2 * border}" height="${panelHeight + 2 * border}" rx="${radius + border}" fill="${violet}"/>
    <rect width="${panelWidth + 2 * border}" height="${panelHeight + 2 * border}" rx="${radius + border}" fill="#A18DFF"/>
  </svg>`);
  return sharp(panel)
    .composite([{ input: capture, left: border, top: border }])
    .png()
    .toBuffer({ resolveWithObject: true });
}

// The Spray wall has no sticker export. Use the actual player photo, including
// the selected holds, with the same climb in the native share-back picker.
async function sprayClimb(player?: Buffer) {
  if (!player) {
    throw new Error('Spray beta requires the native climb');
  }
  const { width, height } = await sharp(player).metadata();
  const wide = width > height;
  const size = Math.round(wide ? height * 0.689 : width * 0.922);
  return sharp(player)
    .extract({
      left: Math.round((width - size) / 2),
      top: Math.round((wide ? 0.5 : 0.51) * height - size * 0.485),
      width: size,
      height: Math.round(size * 0.97),
    })
    .png()
    .toBuffer();
}

export async function frameCppBeta(raw: Buffer, caption: ScreenshotCaption, target: CppTarget, player?: Buffer) {
  const { width, height } = await sharp(raw).metadata();
  const wide = width > height;
  const margin = Math.round(width * 0.06);
  const copyWidth = Math.round(width * (wide ? 0.413 : 0.88));
  const gap = Math.round(height * 0.018);
  const wordmark = await renderShowcaseText(
    'boardsesh',
    Math.round(width * (wide ? 0.016 : 0.029)),
    copyWidth,
    '#AF99FF',
    { bold: true },
  );
  const [headline, emphasis] = await titleLines(caption, copyWidth, width * (wide ? 0.06 : 0.125));
  const description = await renderShowcaseText(
    caption.description,
    Math.round(width * (wide ? 0.022 : 0.042)),
    copyWidth,
    cream,
  );
  const layers: sharp.OverlayOptions[] = [];
  const panel = await pickerPanel(raw, target, wide, Math.round(copyWidth * 0.97));
  const copyHeight =
    wordmark.info.height + headline.info.height + emphasis.info.height + description.info.height + gap * 2.5;
  const top = Math.round(wide ? (height - copyHeight - gap * 3 - panel.info.height) / 2 : height * 0.047);
  if (top < height * 0.025 || copyHeight > height * (wide ? 0.52 : 0.305)) {
    throw new Error(`Beta copy overflow: ${caption.headline}`);
  }
  let cursor = top;
  for (const part of [wordmark, headline, emphasis]) {
    layers.push({ input: part.data, left: margin, top: cursor });
    cursor += part.info.height + Math.round(part === headline ? gap / 2 : gap);
  }
  const panelTop = wide
    ? cursor + description.info.height + gap * 2
    : height - Math.round(height * 0.046) - panel.info.height;
  const descriptionTop = panelTop - description.info.height - gap;
  layers.push({ input: description.data, left: margin, top: descriptionTop });
  layers.push({ input: panel.data, left: margin, top: panelTop });
  const artHeight = wide ? Math.round(height * 0.84) : descriptionTop - cursor - gap * 2;
  if (artHeight < 0.33 * height) {
    throw new Error('No room left for the featured climb');
  }
  const artWidth = Math.round(width * (wide ? 0.41 : 0.86));
  const artwork = target === 'spray' ? await sprayClimb(player) : await cppBetaSticker(target);
  const result = await sharp(artwork)
    .resize(artWidth, artHeight, { fit: 'inside' })
    .png()
    .toBuffer({ resolveWithObject: true });
  layers.push({
    input: result.data,
    left: Math.round(width * (wide ? 0.721 : 0.5) - result.info.width / 2),
    top: Math.round((wide ? height : cursor + descriptionTop) / 2 - result.info.height / 2),
  });
  return sharp(backdrop(width, height, wide))
    .composite(layers)
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}
