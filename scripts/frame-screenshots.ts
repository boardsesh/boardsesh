import { assertCppStoryCapture, cppStorySourceSha256, type CppStoryCapture } from './lib/cpp-story-provenance';
/// <reference types="node" />

import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import sharp from 'sharp';
import { extractScreenshotIsland } from './lib/screenshot-island';
import { loadFullScreenLiveActivityFixture, type NativeCaptureSize } from './lib/screenshot-live-activity';
import { brandColors, brandColorsDark, materialSurfaces } from '../packages/shared/velvet-tokens/src/index';
import {
  findGooglePlayImageOffenders,
  findGooglePlayOffenders,
  findOffenders,
  readPngDimensions,
} from './assert-screenshot-dimensions';
import {
  CAPTION_LOCALES,
  PRESENTATION_MANIFEST,
  PRESENTATION_ROOT,
  PRESENTATION_VERSION,
  STORE_CAPTION_LOCALES,
  readCaptionCatalog,
  resolveScreenshotRecipes,
  sha256Screenshot,
  sha256ScreenshotSources,
  validateScreenshotBoardLabels,
  type CaptionLocale,
  type PresentationManifest,
  type ScreenshotCaption,
  type ScreenshotLayout,
} from './lib/screenshot-presentation';

import { readCppPage, resolveCppRecipes, isCppTarget, CPP_MANIFEST_PATH, type CppTarget } from './lib/screenshot-cpp';

type MaterialSurface = Record<keyof (typeof materialSurfaces)['dark'], string>;

/**
 * The iPad shell's trailing "Now on the wall" column is 300 points wide
 * (`WALL_COLUMN_WIDTH`, packages/mobile/src/theme/size-class.ts) and every iPad
 * capture is @2x, so its share of a capture is 600px / capture width: 21.8% on
 * the 13" slot, 24.8% on the 11". One expression covers both devices — unlike
 * the Android rail crop, which is pinned to a single resolution.
 */
const IPAD_WALL_COLUMN_PIXELS = 300 * 2;

const LOG = '[screenshot:frame]';
const COLORS = materialSurfaces.dark;
const MIN_RAW_BYTES = 61_440;

// Pango markup can reference more than one face. `fontfile` alone registers only
// the current face, so pin Fontconfig's catalogue too instead of silently using
// a runner's sans-serif fallback for Instrument Serif.
process.env.FONTCONFIG_FILE = join(PRESENTATION_ROOT, 'fonts', 'fonts.conf');
// macOS otherwise selects CoreText, which ignores Pango's fontfile catalogue
// and silently substitutes system fonts even when these TTFs are present.
process.env.PANGOCAIRO_BACKEND = 'fc';

function escapeMarkup(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

async function renderText(text: string, size: number, width: number, color: string, bold = false) {
  return sharp({
    text: {
      text: `<span foreground="${color}">${escapeMarkup(text)}</span>`,
      font: `Roboto ${bold ? 'Bold ' : ''}${size}`,
      fontfile: join(PRESENTATION_ROOT, 'fonts', `Roboto-${bold ? 'Bold' : 'Regular'}.ttf`),
      width,
      dpi: 72,
      rgba: true,
      wrap: 'word',
      spacing: bold ? -Math.round(size * 0.12) : 0,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

/** Keep native pixels intact; explanatory copy always sits outside the captures. */
export async function frameScreenshot(raw: Buffer, caption: ScreenshotCaption): Promise<Buffer> {
  return frameComposition([raw], caption, 'screen');
}

interface NativePanel {
  raw: Buffer;
  left: number;
  top: number;
  width: number;
  /**
   * A detail from the real capture, kept as a separate panel. Fractions of the
   * source, so one recipe serves every capture size. `top`/`height` alone take a
   * full-width band (the Android wall rail); adding `left`/`width` takes a
   * vertical slice instead (the iPad wall column on the trailing edge).
   */
  crop?: { top: number; height: number; left?: number; width?: number };
}

async function renderNativePanel(panel: NativePanel, unit: number): Promise<Buffer> {
  const dimensions = readPngDimensions(panel.raw);
  const sourceTop = panel.crop ? Math.round(dimensions.height * panel.crop.top) : 0;
  const sourceHeight = panel.crop ? Math.round(dimensions.height * panel.crop.height) : dimensions.height;
  const sourceLeft = panel.crop?.left ? Math.round(dimensions.width * panel.crop.left) : 0;
  const sourceWidth = panel.crop?.width
    ? Math.min(Math.round(dimensions.width * panel.crop.width), dimensions.width - sourceLeft)
    : dimensions.width;
  const width = Math.round(panel.width);
  const height = Math.round((width * sourceHeight) / sourceWidth);
  const radius = Math.round(unit * 0.025);
  const border = Math.max(2, Math.round(unit * 0.002));
  const mask = Buffer.from(
    `<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" rx="${radius}" fill="white"/></svg>`,
  );
  const capture = await sharp(panel.raw)
    .extract({ left: sourceLeft, top: sourceTop, width: sourceWidth, height: sourceHeight })
    .resize(width, height, { kernel: 'lanczos3' })
    .composite([{ input: mask, blend: 'dest-in' }])
    .png()
    .toBuffer();
  const surface =
    Buffer.from(`<svg width="${width + border * 2}" height="${height + border * 2 + 8}" xmlns="http://www.w3.org/2000/svg">
    <rect y="8" width="100%" height="${height + border * 2}" rx="${radius + border}" fill="#000000" fill-opacity="0.3"/>
    <rect width="100%" height="${height + border * 2}" rx="${radius + border}" fill="${brandColorsDark.tint}" fill-opacity="0.55"/>
  </svg>`);
  return sharp(surface)
    .composite([{ input: capture, left: border, top: border }])
    .png()
    .toBuffer();
}

/** Compose only actual captures. Overlap/canvas crops never replace or invent app content. */
export async function frameComposition(
  sources: readonly Buffer[],
  caption: ScreenshotCaption,
  layout: ScreenshotLayout,
  showcase = false,
  options: { boardLabels?: readonly string[]; outputCanvas?: NativeCaptureSize } = {},
): Promise<Buffer> {
  validateScreenshotBoardLabels(options.boardLabels, layout, sources.length);
  if (showcase || layout.startsWith('store-')) {
    return frameShowcaseComposition(sources, caption, layout, options);
  }
  if (
    ((layout === 'screen' || layout === 'wall-status' || layout === 'wall-column') && sources.length !== 1) ||
    (layout === 'board-family' && sources.length !== 2 && sources.length !== 3) ||
    ((layout === 'more-boards' || layout === 'cross-board-logbook') && sources.length !== 3) ||
    (layout === 'live-climb' && sources.length !== 2)
  ) {
    throw new Error(`Invalid native source count for ${layout}: ${sources.length}`);
  }
  const { width, height } = readPngDimensions(sources[0]);
  // iPad ships landscape. A 4:3 canvas has no room for a copy band above a 4:3
  // capture, so the copy moves into a left column beside it.
  if (width > height) {
    return frameLandscape(sources, caption, layout, width, height);
  }
  // `wall-column` is not listed: it is the iPad's layout, and the landscape path
  // above has already returned by the time this runs.
  const light = layout === 'live-climb' || layout === 'wall-status';
  const colors = light ? materialSurfaces.light : COLORS;
  const tint = light ? brandColors.tint : brandColorsDark.tint;
  const unit = Math.min(width, height * 0.8);
  const margin = Math.round(width * 0.065);
  const textWidth = width - margin * 2;
  const top = Math.round(height * 0.035);
  const wordmark = await renderText('Boardsesh', Math.round(unit * 0.026), textWidth, tint, true);
  const headline = await renderText(caption.headline, Math.round(unit * 0.078), textWidth, colors.label, true);
  const description = await renderText(caption.description, Math.round(unit * 0.036), textWidth, colors.secondaryLabel);
  const headlineTop = top + wordmark.info.height + Math.round(height * 0.018);
  const descriptionTop = headlineTop + headline.info.height + Math.round(height * 0.013);
  const descriptionBottom = descriptionTop + description.info.height;
  // Brand product names stay untranslated. Only name hardware represented by a real source capture.
  const boardNames =
    layout === 'board-family'
      ? await renderText(
          sources.length === 3 ? 'Tension · Kilter · MoonBoard 2016' : 'Tension · Kilter',
          Math.round(unit * 0.029),
          textWidth,
          tint,
          true,
        )
      : undefined;
  const boardNamesTop = descriptionBottom + Math.round(height * 0.018);
  const copyBottom = boardNames ? boardNamesTop + boardNames.info.height : descriptionBottom;
  if (headline.info.width > textWidth || description.info.width > textWidth || copyBottom > height * 0.3) {
    throw new Error(`Caption overflows ${width}×${height}: ${caption.headline}`);
  }
  const screenshotTop = Math.round(Math.max(height * 0.215, copyBottom + height * 0.038));
  const panels: NativePanel[] = [];
  if (layout === 'screen') {
    const scale = Math.min((width - margin * 2) / width, (height * 0.96 - screenshotTop) / height);
    const panelWidth = Math.floor(width * scale);
    panels.push({ raw: sources[0], left: Math.floor((width - panelWidth) / 2), top: screenshotTop, width: panelWidth });
  } else if (layout === 'wall-status') {
    // The current-climb row occupies y390–620 in the 1080×1920 capture.
    // Enlarge those pixels separately; retain the complete native screen below
    // so the different locally selected climb remains visible in its context.
    const crop = { top: 390 / 1920, height: 230 / 1920 };
    const railHeight = Math.round((textWidth * height * crop.height) / width);
    const screenTop = screenshotTop + railHeight + Math.round(height * 0.028);
    const scale = Math.min(textWidth / width, (height * 0.96 - screenTop) / height);
    const panelWidth = Math.floor(width * scale);
    panels.push(
      { raw: sources[0], left: margin, top: screenshotTop, width: textWidth, crop },
      { raw: sources[0], left: Math.floor((width - panelWidth) / 2), top: screenTop, width: panelWidth },
    );
  } else if (layout === 'live-climb') {
    // These two separate detail cards come from the captured Android session UI:
    // its header/participants and its persistent current-climb bar. Keep their
    // native pixels together inside each card; never reconstruct app controls.
    panels.push(
      // The peer capture's session header and participant avatars.
      { raw: sources[1], left: margin, top: screenshotTop, width: textWidth, crop: { top: 0.065, height: 0.14 } },
      { raw: sources[0], left: width * 0.14, top: screenshotTop + height * 0.11, width: width * 0.72 },
      // The same peer capture's persistent current-climb bar above its bottom tabs.
      { raw: sources[1], left: margin, top: height * 0.89, width: textWidth, crop: { top: 0.793, height: 0.067 } },
    );
  } else if (
    (layout === 'board-family' || layout === 'more-boards' || layout === 'cross-board-logbook') &&
    sources.length === 3
  ) {
    // Keep both rear screens' upper content visible above the foreground phone.
    // This exposes board holds or profile/session totals for each composition.
    panels.push(
      { raw: sources[0], left: width * 0.015, top: screenshotTop, width: width * 0.48 },
      { raw: sources[2], left: width * 0.505, top: screenshotTop, width: width * 0.48 },
      { raw: sources[1], left: width * 0.23, top: screenshotTop + height * 0.215, width: width * 0.54 },
    );
  } else {
    // Two real screens, staggered enough to keep both climb titles visible.
    panels.push(
      { raw: sources[0], left: width * 0.025, top: screenshotTop, width: width * 0.56 },
      { raw: sources[1], left: width * 0.405, top: screenshotTop + height * 0.13, width: width * 0.565 },
    );
  }
  const layers: sharp.OverlayOptions[] = [
    { input: wordmark.data, left: margin, top },
    { input: headline.data, left: margin, top: headlineTop },
    { input: description.data, left: margin, top: descriptionTop },
  ];
  if (boardNames) {
    layers.push({ input: boardNames.data, left: margin, top: boardNamesTop });
  }
  return paintFrame({ width, height, colors, layers, panels, unit });
}

export const STORE_CREATIVE_PLACEMENTS = {
  header: { width: 3840, height: 1646 },
  'search-results': { width: 3840, height: 2560 },
} as const;
export type StoreCreativePlacement = keyof typeof STORE_CREATIVE_PLACEMENTS;

/** Header art carries native content only; Apple's overlay supplies the listing copy. */
/** One native phone in a Header: its source index, centre x, width, top y and black dim (0–1). */
export interface StoreHeaderSlot {
  source: number;
  centerX: number;
  width: number;
  top: number;
  dim?: number;
}

/** CPP trio: hero (source 1) in front at the centre, flanked by sources 0 and 2. */
export const TRIO_HEADER_SLOTS: readonly StoreHeaderSlot[] = [
  { source: 0, centerX: 1320, width: 560, top: 100 },
  { source: 2, centerX: 2520, width: 560, top: 100 },
  { source: 1, centerX: 1920, width: 640, top: 40 },
];

/**
 * Default page: a seven-board fan, so the Header doesn't repeat screenshot 1's trio.
 * Sources are ordered left to right; paint order runs outside-in so the hero (source 3) lands on top.
 * The iPhone crop (x 1097–2743) keeps the three middle boards.
 */
export const FAN_HEADER_SLOTS: readonly StoreHeaderSlot[] = [
  { source: 0, centerX: 290, width: 440, top: 220, dim: 0.3 },
  { source: 6, centerX: 3550, width: 440, top: 220, dim: 0.3 },
  { source: 1, centerX: 770, width: 500, top: 160, dim: 0.15 },
  { source: 5, centerX: 3070, width: 500, top: 160, dim: 0.15 },
  { source: 2, centerX: 1320, width: 560, top: 100 },
  { source: 4, centerX: 2520, width: 560, top: 100 },
  { source: 3, centerX: 1920, width: 640, top: 40 },
];

export async function frameStoreHeader(
  sources: readonly Buffer[],
  options: { sprayPhoto?: Buffer; slots?: readonly StoreHeaderSlot[] } = {},
): Promise<Buffer> {
  const slots = options.slots ?? TRIO_HEADER_SLOTS;
  const used = new Set(slots.map((slot) => slot.source));
  if (used.size !== slots.length || sources.length !== slots.length || slots.some((slot) => !sources[slot.source])) {
    throw new Error(`Header requires ${slots.length} native board captures, one per slot`);
  }
  const dimensions = sources.map(readPngDimensions);
  if (dimensions.some((size) => size.width !== dimensions[0].width || size.height !== dimensions[0].height)) {
    throw new Error('Header sources must come from the same capture device');
  }
  const { width, height } = STORE_CREATIVE_PLACEMENTS.header;
  const background = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs><radialGradient id="glow"><stop stop-color="#7C3AED" stop-opacity="0.23"/><stop offset="1" stop-color="#110A20" stop-opacity="0"/></radialGradient></defs>
    <rect width="100%" height="100%" fill="#110A20"/>
    <ellipse cx="50%" cy="45%" rx="45%" ry="65%" fill="url(#glow)"/>
  </svg>`);
  const layers: sharp.OverlayOptions[] = [];
  if (options.sprayPhoto) {
    // This photograph is scenery, never a substituted native app screen.
    const photo = await sharp(options.sprayPhoto).rotate().resize(1280, 1450, { fit: 'cover' }).png().toBuffer();
    const dimmed = await sharp(photo)
      .composite([
        {
          input: Buffer.from(
            '<svg width="1280" height="1450" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="black" fill-opacity="0.3"/></svg>',
          ),
        },
      ])
      .png()
      .toBuffer();
    layers.push({
      input: await renderNativePanel({ raw: dimmed, left: 0, top: 0, width: 1280 }, height),
      left: 1280,
      top: 80,
    });
  }
  for (const slot of slots) {
    let panel = await renderNativePanel({ raw: sources[slot.source], left: 0, top: 0, width: slot.width }, height);
    if (slot.dim) {
      const size = readPngDimensions(panel);
      // A shade over the outer phones keeps the eye on the hero; it never changes app pixels' content.
      panel = await sharp(panel)
        .composite([
          {
            input: Buffer.from(
              `<svg width="${size.width}" height="${size.height}" xmlns="http://www.w3.org/2000/svg"><rect width="100%" height="100%" fill="black" fill-opacity="${slot.dim}"/></svg>`,
            ),
            blend: 'atop',
          },
        ])
        .png()
        .toBuffer();
    }
    layers.push({ input: panel, left: slot.centerX - Math.round(slot.width / 2), top: slot.top });
  }
  return sharp(background).composite(layers).flatten({ background: '#110A20' }).removeAlpha().png().toBuffer();
}

/** Load pinned faces through Pango, including the italic face used inside a headline. */
export async function renderShowcaseText(
  text: string,
  size: number,
  width: number,
  color: string,
  options: {
    bold?: boolean;
    emphasis?: string;
    accent?: string;
  } = {},
) {
  const fonts = join(PRESENTATION_ROOT, 'fonts');
  if (options.emphasis) {
    if (!text.includes(options.emphasis)) {
      throw new Error('Showcase emphasis must appear in its headline');
    }
  }
  let markup = escapeMarkup(text);
  if (options.emphasis) {
    markup = markup.replace(
      escapeMarkup(options.emphasis),
      `<span font_family="Instrument Serif" style="italic" weight="normal" foreground="${options.accent ?? color}">${escapeMarkup(options.emphasis)}</span>`,
    );
  }
  return sharp({
    text: {
      text: `<span foreground="${color}">${markup}</span>`,
      font: `Inter Tight ${options.bold ? 'Bold ' : ''}${size}`,
      fontfile: join(fonts, `InterTight-${options.bold ? 'Bold' : 'Regular'}.ttf`),
      width,
      dpi: 72,
      rgba: true,
      wrap: 'word',
      spacing: 0,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
}

/** Still compositions use complete native PNGs, never the video's downsampled JPEG frames. */
export async function frameShowcaseComposition(
  sources: readonly Buffer[],
  caption: ScreenshotCaption,
  layout: ScreenshotLayout,
  options: {
    placement?: StoreCreativePlacement;
    boardLabels?: readonly string[];
    outputCanvas?: NativeCaptureSize;
  } = {},
): Promise<Buffer> {
  const boardLabels = validateScreenshotBoardLabels(options.boardLabels, layout, sources.length);
  const boards = layout === 'store-boards';
  const boardCount = 3;
  if (sources.length !== (boards ? boardCount : 1)) {
    throw new Error(`Invalid showcase source count for ${layout}`);
  }
  const sourceSizes = sources.map(readPngDimensions);
  const sourceSize = sourceSizes[0];
  if (sourceSizes.some((size) => size.width !== sourceSize.width || size.height !== sourceSize.height)) {
    throw new Error('Showcase sources must come from the same capture device');
  }
  if (options.outputCanvas && layout !== 'store-live-activity') {
    throw new Error('Separate output canvases are only supported for native Live Activity card fixtures');
  }
  if (layout === 'store-live-activity' && !options.outputCanvas) {
    throw new Error('Live Activity card framing requires the requested App Store output canvas');
  }
  if (
    options.outputCanvas &&
    (!Number.isSafeInteger(options.outputCanvas.width) ||
      !Number.isSafeInteger(options.outputCanvas.height) ||
      options.outputCanvas.width <= 0 ||
      options.outputCanvas.height <= 0)
  ) {
    throw new Error('Invalid Live Activity output canvas dimensions');
  }
  if (options.placement && !boards) {
    throw new Error('Creative placements require the three-board opening');
  }
  if (options.placement === 'header') {
    return frameStoreHeader(sources);
  }
  const { width, height } = options.placement
    ? STORE_CREATIVE_PLACEMENTS[options.placement]
    : (options.outputCanvas ?? sourceSize);
  const wide = width > height;
  const tablet = wide && !options.placement;
  const light = layout === 'store-wall' || layout === 'store-spray' || layout === 'wall-column';
  const base = light ? materialSurfaces.light : materialSurfaces.dark;
  // Same violet ground as the showcase stage; UI pixels retain their native appearance.
  const colors = {
    ...base,
    background: light ? '#F4F1FB' : '#110A20',
    secondaryBackground: light ? '#F4F1FB' : '#110A20',
  };
  const accent = light ? brandColors.primary : brandColorsDark.primary;
  const margin = Math.round(width * 0.06);
  const copyWidth = Math.round(wide ? width * 0.32 : width - margin * 2);
  const headlineSize = Math.round(wide ? width * 0.053 : width * 0.105);
  const wordmark = await renderShowcaseText(
    'boardsesh',
    Math.round(width * (wide ? 0.013 : 0.029)),
    copyWidth,
    accent,
    {
      bold: true,
    },
  );
  const headline = await renderShowcaseText(caption.headline, headlineSize, copyWidth, colors.label, {
    bold: true,
    emphasis: caption.emphasis,
    accent,
  });
  const description = await renderShowcaseText(
    caption.description,
    Math.round(width * (wide ? 0.018 : 0.037)),
    copyWidth,
    colors.secondaryLabel,
  );
  const gap = Math.round(height * 0.018);
  const copyHeight = wordmark.info.height + headline.info.height + description.info.height + gap * 2;
  if (copyHeight > height * (wide ? 0.82 : 0.33)) {
    throw new Error(`Showcase caption overflows: ${caption.headline}`);
  }
  const copyTop = Math.round(wide ? (height - copyHeight) / 2 : height * 0.047);
  const layers: sharp.OverlayOptions[] = [
    { input: wordmark.data, left: margin, top: copyTop },
    { input: headline.data, left: margin, top: copyTop + wordmark.info.height + gap },
    { input: description.data, left: margin, top: copyTop + wordmark.info.height + headline.info.height + gap * 2 },
  ];
  const region = wide
    ? { left: width * 0.42, top: height * 0.1, width: width * 0.52, height: height * 0.8 }
    : {
        left: margin,
        top: copyTop + copyHeight + height * 0.045,
        width: width - margin * 2,
        height: height * 0.94 - (copyTop + copyHeight + height * 0.045),
      };
  const panels: NativePanel[] = [];
  const aspect = sourceSize.height / sourceSize.width;
  const foreground: sharp.OverlayOptions[] = [];
  if (boards) {
    // Lower the portrait foreground phone to expose more lit holds on both sides.
    // Fit its complete native footer even when translated copy makes the stage shorter.
    const foregroundDrop = wide ? 0.17 : 0.29;
    const sideTop = region.top + height * 0.032;
    const panelBleed = Math.max(2, Math.round(Math.min(width, height) * 0.002)) * 2 + 8;
    const labelSize = Math.round(Math.min(width, height) * (wide ? 0.02 : 0.025));
    const labelCellWidth = Math.floor(region.width / 3);
    const labelPadding = Math.round(labelSize * 0.4);
    const renderedLabels = boardLabels
      ? await Promise.all(
          boardLabels.map((label) =>
            renderShowcaseText(label, labelSize, labelCellWidth - labelPadding * 2, colors.label, { bold: true }),
          ),
        )
      : [];
    const labelHeight = Math.max(0, ...renderedLabels.map((label) => label.info.height));
    if (labelHeight > labelSize * 2.8) {
      throw new Error('Board labels overflow the two-line trio footer');
    }
    const labelTop = Math.floor(height * 0.94 - labelHeight);
    const panelBottom = boardLabels ? labelTop - height * 0.015 : height * 0.96;
    const panelWidth = Math.min(
      region.width * 0.49,
      (panelBottom - sideTop - region.height * foregroundDrop - panelBleed) / aspect,
    );
    if (panelWidth <= 0) {
      throw new Error('Board labels leave no room for the complete native panels');
    }
    // Short Header canvases limit phone height; keep the group compact enough
    // that the center spray panel overlaps both sides instead of becoming a row.
    const boardGroupWidth = options.placement ? Math.min(region.width, panelWidth * 2.05) : region.width;
    const boardGroupLeft = region.left + (region.width - boardGroupWidth) / 2;
    const positions = [
      { left: boardGroupLeft, top: sideTop },
      { left: boardGroupLeft + (boardGroupWidth - panelWidth) / 2, top: sideTop + region.height * foregroundDrop },
      { left: boardGroupLeft + boardGroupWidth - panelWidth, top: sideTop },
    ];
    for (const index of [0, 2, 1]) {
      const position = positions[index];
      panels.push({ raw: sources[index], ...position, width: panelWidth });
    }
    for (const [index, label] of renderedLabels.entries()) {
      foreground.push({
        input: label.data,
        left: Math.round(region.left + (index + 0.5) * labelCellWidth - label.info.width / 2),
        top: labelTop,
      });
    }
  } else if (!wide && (layout === 'store-queue' || layout === 'store-wall')) {
    // These details are lifted from the same full native capture shown below.
    // Queue: first two rows and their contributor avatars. Wall: the current-climb
    // card in the expanded wall sheet (the presenting header is empty in this story).
    const crop = layout === 'store-queue' ? { top: 0.195, height: 0.34 } : { top: 0.26, height: 0.125 };
    const detailWidth = region.width;
    const detailHeight = detailWidth * aspect * crop.height;
    const screenTop = region.top + detailHeight + height * 0.025;
    const screenWidth = Math.min(region.width, (region.top + region.height - screenTop) / aspect);
    panels.push(
      { raw: sources[0], left: region.left, top: region.top, width: detailWidth, crop },
      { raw: sources[0], left: (width - screenWidth) / 2, top: screenTop, width: screenWidth },
    );
  } else if (tablet && layout === 'wall-column') {
    const panelWidth = Math.min(region.width * 0.82, region.height / aspect);
    const panelHeight = panelWidth * aspect;
    const detailHeight = Math.min(region.height, panelHeight * 1.18);
    const detailWidth = (detailHeight * IPAD_WALL_COLUMN_PIXELS) / (sourceSize.height * 0.62);
    panels.push(
      { raw: sources[0], left: region.left, top: (height - panelHeight) / 2, width: panelWidth },
      {
        raw: sources[0],
        left: width - margin - detailWidth,
        top: (height - detailHeight) / 2,
        width: detailWidth,
        crop: {
          top: 0,
          height: 0.62,
          left: 1 - IPAD_WALL_COLUMN_PIXELS / sourceSize.width,
          width: IPAD_WALL_COLUMN_PIXELS / sourceSize.width,
        },
      },
    );
  } else if (layout === 'store-live-activity') {
    if (aspect > 1) {
      // Preserve the entire native Lock Screen, including clock, wallpaper and
      // controls. The panel adds only an exterior border; no fake camera UI.
      const panelWidth = Math.min(region.width, region.height / aspect);
      const panelHeight = panelWidth * aspect;
      panels.push({
        raw: sources[0],
        left: region.left + (region.width - panelWidth) / 2,
        top: region.top + (region.height - panelHeight) / 2,
        width: panelWidth,
      });
    } else {
      // A reviewed native card, already cropped on the physical device. Its
      // dimensions identify the source card, not this App Store canvas or a phone.
      const cardWidth = Math.floor(Math.min(region.width, region.height / aspect));
      const card = await sharp(sources[0]).resize(cardWidth).png().toBuffer({ resolveWithObject: true });
      foreground.push({
        input: card.data,
        left: Math.round(region.left + (region.width - card.info.width) / 2),
        top: Math.round(
          wide
            ? region.top + (region.height - card.info.height) / 2
            : Math.min(copyTop + copyHeight + height * 0.1, height - margin - card.info.height),
        ),
      });
    }
  } else if (layout === 'store-island') {
    // Keep the actual native silhouette and contents; omit wallpaper and the
    // decorative screenshot border. Center the Island on the complete canvas.
    const island = await sharp(await extractScreenshotIsland(sources[0]))
      .resize(Math.round(region.width))
      .png()
      .toBuffer({ resolveWithObject: true });
    foreground.push({
      input: island.data,
      left: Math.round((width - island.info.width) / 2),
      top: Math.round(Math.max(copyTop + copyHeight + height * 0.085, (height - island.info.height) / 2)),
    });
  } else {
    const panelWidth = Math.min(region.width, region.height / aspect);
    const panelHeight = panelWidth * aspect;
    panels.push({
      raw: sources[0],
      left: region.left + (region.width - panelWidth) / 2,
      top: region.top + (region.height - panelHeight) / 2,
      width: panelWidth,
    });
  }
  return paintFrame({
    width,
    height,
    colors,
    layers,
    panels,
    unit: Math.min(width, height),
    showcase: true,
    foreground,
  });
}

/**
 * The landscape (iPad) arrangement: copy in a left column, capture(s) filling the
 * right. Portrait keeps its own geometry in `frameComposition` — the two must not
 * be merged, because every phone frame in the published baseline depends on the
 * portrait arithmetic staying exactly as it is.
 */
async function frameLandscape(
  sources: readonly Buffer[],
  caption: ScreenshotCaption,
  layout: ScreenshotLayout,
  width: number,
  height: number,
): Promise<Buffer> {
  const colors: MaterialSurface = COLORS;
  const tint = brandColorsDark.tint;
  const unit = Math.min(width, height * 0.8);
  const margin = Math.round(width * 0.045);
  const columnWidth = Math.round(width * 0.34);
  const textWidth = columnWidth - margin;
  const gutter = Math.round(width * 0.015);
  const captureLeft = columnWidth + gutter;
  const captureRight = width - margin;
  const regionWidth = captureRight - captureLeft;
  const regionTop = Math.round(height * 0.08);
  // `renderNativePanel` draws a border on every side and offsets a shadow 8px
  // down, so a panel occupies more than its capture. Fit to that, not to the raw
  // aspect, or the clip in `paintFrame` eats the shadow at the stage bottom.
  const panelBleed = Math.max(2, Math.round(unit * 0.002)) * 2 + 8;
  const regionHeight = height - regionTop * 2 - panelBleed;

  const wordmark = await renderText('Boardsesh', Math.round(unit * 0.022), textWidth, tint, true);
  const headline = await renderText(caption.headline, Math.round(unit * 0.058), textWidth, colors.label, true);
  const description = await renderText(caption.description, Math.round(unit * 0.028), textWidth, colors.secondaryLabel);
  // Brand product names stay untranslated. Only name hardware represented by a real source capture.
  const boardNames =
    layout === 'board-family'
      ? await renderText(
          sources.length === 3 ? 'Kilter · Tension · MoonBoard 2016' : 'Kilter · Tension',
          Math.round(unit * 0.024),
          textWidth,
          tint,
          true,
        )
      : undefined;

  const headlineGap = Math.round(height * 0.024);
  const descriptionGap = Math.round(height * 0.018);
  const boardNamesGap = Math.round(height * 0.024);
  const copyHeight =
    wordmark.info.height +
    headlineGap +
    headline.info.height +
    descriptionGap +
    description.info.height +
    (boardNames ? boardNamesGap + boardNames.info.height : 0);
  if (
    headline.info.width > textWidth ||
    description.info.width > textWidth ||
    (boardNames && boardNames.info.width > textWidth) ||
    copyHeight > height * 0.86
  ) {
    throw new Error(`Caption overflows the ${width}x${height} copy column: ${caption.headline}`);
  }
  // Centre the column against the capture beside it rather than hanging it off the top.
  const copyTop = Math.round((height - copyHeight) / 2);
  const headlineTop = copyTop + wordmark.info.height + headlineGap;
  const descriptionTop = headlineTop + headline.info.height + descriptionGap;
  const layers: sharp.OverlayOptions[] = [
    { input: wordmark.data, left: margin, top: copyTop },
    { input: headline.data, left: margin, top: headlineTop },
    { input: description.data, left: margin, top: descriptionTop },
  ];
  if (boardNames) {
    layers.push({
      input: boardNames.data,
      left: margin,
      top: descriptionTop + description.info.height + boardNamesGap,
    });
  }

  const panels: NativePanel[] = [];
  if (layout === 'wall-column') {
    // The trailing wall column, enlarged beside the very screen it came from —
    // the iPad-only surface that shows what is lit while you browse your next one.
    // Only its top runs: the "on the wall" header and the first climbs, which is
    // what the caption is about. Taking the full-height column instead would
    // tower over the screen rather than read as a detail of it.
    const columnFraction = IPAD_WALL_COLUMN_PIXELS / width;
    const columnCrop = 0.62;
    // The strip overhangs the screen's trailing edge, so the screen keeps most of
    // the region and the pair still reads as one object: the shell, with its wall
    // column lifted out of it. The overlap stops short of the column's leading
    // edge, so the column stays visible in context underneath.
    const screenWidth = Math.floor(Math.min(regionWidth * 0.8, (regionHeight * width) / height));
    const screenHeight = (screenWidth * height) / width;
    const stripHeight = Math.round(screenHeight * 1.18);
    const stripWidth = Math.round((stripHeight * IPAD_WALL_COLUMN_PIXELS) / (height * columnCrop));
    panels.push(
      { raw: sources[0], left: captureLeft, top: Math.round((height - screenHeight) / 2), width: screenWidth },
      {
        raw: sources[0],
        left: captureRight - stripWidth,
        top: Math.round((height - stripHeight) / 2),
        width: stripWidth,
        crop: { top: 0, height: columnCrop, left: 1 - columnFraction, width: columnFraction },
      },
    );
  } else if (layout === 'board-family') {
    // A cascade down and to the right: every screen keeps its top-left corner
    // visible, which on a board view is the climb name and grade.
    const panelWidth = Math.round(regionWidth * 0.72);
    const panelHeight = (panelWidth * height) / width;
    const steps = sources.length === 3 ? [0, 0.14, 0.28] : [0, 0.28];
    const drops = sources.length === 3 ? [0, 0.19, 0.38] : [0, 0.38];
    // Centre the whole cascade, not its first panel, or the deck hangs high and
    // leaves all the slack under the front screen.
    const cascadeHeight = regionHeight * drops[drops.length - 1] + panelHeight;
    const cascadeTop = Math.round((height - cascadeHeight) / 2);
    sources.forEach((raw, index) => {
      panels.push({
        raw,
        left: captureLeft + regionWidth * steps[index],
        top: cascadeTop + regionHeight * drops[index],
        width: panelWidth,
      });
    });
  } else if (layout === 'screen') {
    const panelWidth = Math.floor(Math.min(regionWidth, (regionHeight * width) / height));
    panels.push({
      raw: sources[0],
      left: captureLeft + (regionWidth - panelWidth) / 2,
      top: Math.round((height - (panelWidth * height) / width) / 2),
      width: panelWidth,
    });
  } else {
    throw new Error(`No landscape arrangement for ${layout}; it is a portrait-only composition.`);
  }
  return paintFrame({ width, height, colors, layers, panels, unit });
}

interface FramePaint {
  width: number;
  height: number;
  colors: MaterialSurface;
  /** Copy layers, already positioned. Panels are composited over them in order. */
  layers: sharp.OverlayOptions[];
  panels: readonly NativePanel[];
  unit: number;
  showcase?: boolean;
  foreground?: sharp.OverlayOptions[];
}

/** The gradient ground plus every native panel, clipped to the canvas. */
async function paintFrame({
  width,
  height,
  colors,
  layers,
  panels,
  unit,
  showcase,
  foreground,
}: FramePaint): Promise<Buffer> {
  const background = Buffer.from(`<svg width="${width}" height="${height}" xmlns="http://www.w3.org/2000/svg">
    <defs><linearGradient id="background" x2="0" y2="1"><stop stop-color="${colors.secondaryBackground}"/><stop offset="1" stop-color="${colors.background}"/></linearGradient>
    <radialGradient id="glow"><stop stop-color="${brandColorsDark.primaryFill}" stop-opacity="0.23"/><stop offset="1" stop-color="${colors.background}" stop-opacity="0"/></radialGradient></defs>
    <rect width="100%" height="100%" fill="url(#background)"/>
    ${showcase ? '<ellipse cx="60%" cy="65%" rx="65%" ry="60%" fill="url(#glow)"/>' : ''}
  </svg>`);
  for (const panel of panels) {
    const rendered = await renderNativePanel(panel, unit);
    const metadata = await sharp(rendered).metadata();
    const left = Math.round(panel.left);
    const panelTop = Math.round(panel.top);
    const cropLeft = Math.max(0, -left);
    const cropTop = Math.max(0, -panelTop);
    const cropWidth = Math.min(metadata.width! - cropLeft, width - Math.max(0, left));
    const cropHeight = Math.min(metadata.height! - cropTop, height - Math.max(0, panelTop));
    const clipped = await sharp(rendered)
      .extract({ left: cropLeft, top: cropTop, width: cropWidth, height: cropHeight })
      .png()
      .toBuffer();
    layers.push({ input: clipped, left: Math.max(0, left), top: Math.max(0, panelTop) });
  }
  return sharp(background)
    .composite([...layers, ...(foreground ?? [])])
    .flatten({ background: colors.background })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toBuffer();
}

export interface FrameDirectoryOptions {
  platform: 'ios' | 'android';
  device: string;
  locale: CaptionLocale;
  input: string;
  output: string;
  cpp?: CppTarget;
  /** Alternate reviewed fixture directory for local regeneration and tests. */
  liveActivityFixtureRoot?: string;
}

export async function frameDirectory(options: FrameDirectoryOptions): Promise<string[]> {
  const input = resolve(options.input);
  const output = resolve(options.output);
  if (input === output || output.startsWith(`${input}${sep}`) || input.startsWith(`${output}${sep}`)) {
    throw new Error('Raw and framed screenshot directories must be separate, non-nested directories.');
  }
  if (existsSync(join(input, PRESENTATION_MANIFEST))) {
    throw new Error(`Input is already framed: ${input}`);
  }
  const names = readdirSync(input)
    .filter((name) => name.toLowerCase().endsWith('.png'))
    .sort();
  if (options.cpp && options.platform !== 'ios') {
    throw new Error('CPP framing requires iOS');
  }
  const cppCapture = options.cpp
    ? (JSON.parse(readFileSync(join(input, 'cpp-capture.json'), 'utf8')) as {
        kind?: string;
        target?: string;
        fixtureSha256?: string;
        verified?: boolean;
      })
    : undefined;
  if (options.cpp && cppCapture?.target !== options.cpp) {
    throw new Error('CPP raw captures lack target and fixture provenance');
  }
  if (options.cpp && cppCapture?.kind === 'view-stories') {
    assertCppStoryCapture(
      cppCapture,
      { target: options.cpp, locale: options.locale, device: options.device, sourceSha256: cppStorySourceSha256() },
      input,
    );
  }
  const recipes = options.cpp
    ? resolveCppRecipes(readCppPage(options.cpp), options.device, names, cppCapture?.kind)
    : resolveScreenshotRecipes(options.platform, options.device, names, options.locale);
  const outputNames = recipes.map((recipe) => recipe.output);
  const captures = names.map((name) => ({ name, buffer: readFileSync(join(input, name)) }));
  const offenders =
    options.platform === 'ios' ? findOffenders(options.device, captures) : findGooglePlayImageOffenders(captures);
  for (const capture of captures) {
    if (capture.buffer.length < MIN_RAW_BYTES) {
      offenders.push({ file: capture.name, reason: `raw capture is under ${MIN_RAW_BYTES} bytes; likely blank` });
    }
  }
  if (offenders.length) {
    throw new Error(offenders.map(({ file, reason }) => `${file}: ${reason}`).join('\n'));
  }
  const catalog = readCaptionCatalog(options.locale);
  const capturesByName = new Map(captures.map((capture) => [capture.name, capture.buffer]));
  mkdirSync(dirname(output), { recursive: true });
  const staging = mkdtempSync(join(dirname(output), '.framing-'));
  const manifest: PresentationManifest = {
    version: PRESENTATION_VERSION,
    locale: options.locale,
    files: {},
    ...(options.cpp
      ? {
          cpp: {
            target: options.cpp,
            manifestSha256: sha256Screenshot(readFileSync(CPP_MANIFEST_PATH)),
            ...(cppCapture?.kind === 'view-stories'
              ? { storyCapture: cppCapture as CppStoryCapture }
              : { fixtureSha256: cppCapture?.fixtureSha256 }),
          },
        }
      : {}),
  };
  try {
    const thumbnails: Array<{ data: Buffer; info: sharp.OutputInfo }> = [];
    for (const recipe of recipes) {
      const name = recipe.output;
      const nativeFixture = recipe.liveActivity
        ? loadFullScreenLiveActivityFixture(
            recipe.liveActivity.boardFamily,
            options.locale,
            options.liveActivityFixtureRoot,
          )
        : undefined;
      const buffers = nativeFixture
        ? [nativeFixture.pixels]
        : recipe.sources.map((source) => capturesByName.get(source)!);
      const outputCanvas = nativeFixture ? readPngDimensions(captures[0].buffer) : undefined;
      const framed = await frameComposition(
        buffers,
        catalog[recipe.caption],
        recipe.layout,
        options.platform === 'ios',
        { boardLabels: recipe.boardLabels, outputCanvas },
      );
      writeFileSync(join(staging, name), framed);
      thumbnails.push(await sharp(framed).resize({ width: 270 }).toBuffer({ resolveWithObject: true }));
      const sourceMetadata = Object.fromEntries(
        recipe.sources.map((source, index) => [
          source,
          {
            rawBytes: buffers[index].length,
            rawSha256: sha256Screenshot(buffers[index]),
          },
        ]),
      );
      manifest.files[name] = {
        rawBytes: Math.min(...buffers.map((buffer) => buffer.length)),
        rawSha256: buffers.length === 1 ? sha256Screenshot(buffers[0]) : sha256ScreenshotSources(sourceMetadata),
        framedSha256: sha256Screenshot(framed),
        ...(buffers.length > 1 ? { sources: sourceMetadata } : {}),
        ...(recipe.boardLabels ? { boardLabels: recipe.boardLabels } : {}),
        ...(nativeFixture
          ? {
              liveActivity: {
                fixture: nativeFixture.provenance,
                manifestSha256: nativeFixture.manifestSha256,
                outputCanvas: outputCanvas!,
              },
            }
          : {}),
      };
    }
    if (options.platform === 'android') {
      const listingOffenders = findGooglePlayOffenders(
        options.device,
        outputNames.map((name) => ({ name, buffer: readFileSync(join(staging, name)) })),
      );
      if (listingOffenders.length) {
        throw new Error(listingOffenders.map(({ file, reason }) => `${file}: ${reason}`).join('\n'));
      }
    }
    writeFileSync(join(staging, PRESENTATION_MANIFEST), `${JSON.stringify(manifest, null, 2)}\n`);
    // Build a review artifact outside the PNG upload set.
    const columns = Math.min(4, thumbnails.length);
    const cellWidth = 290;
    const cellHeight = Math.max(...thumbnails.map((thumbnail) => thumbnail.info.height)) + 20;
    await sharp({
      create: {
        width: cellWidth * columns,
        height: cellHeight * Math.ceil(outputNames.length / columns),
        channels: 3,
        background: COLORS.background,
      },
    })
      .composite(
        thumbnails.map((thumbnail, index) => ({
          input: thumbnail.data,
          left: (index % columns) * cellWidth + 10,
          top: Math.floor(index / columns) * cellHeight + 10,
        })),
      )
      .jpeg({ quality: 90 })
      .toFile(join(staging, 'contact-sheet.jpg'));
    mkdirSync(output, { recursive: true });
    // Validate everything before replacing any previously generated store image.
    for (const name of readdirSync(output)) {
      if (name.toLowerCase().endsWith('.png') && !outputNames.includes(name)) {
        rmSync(join(output, name));
      }
    }
    for (const name of [...outputNames, PRESENTATION_MANIFEST, 'contact-sheet.jpg']) {
      renameSync(join(staging, name), join(output, name));
    }
    return outputNames.map((name) => join(output, name));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

export function parseFrameArguments(argv: readonly string[]): {
  platform: 'ios' | 'android';
  input: string;
  output: string;
  device?: string;
  locale?: CaptionLocale;
  cpp?: CppTarget;
} {
  const args = argv.filter((argument) => argument !== '--');
  const flags = new Map<string, string>();
  for (let index = 0; index < args.length; index += 2) {
    const flag = args[index];
    const argument = args[index + 1];
    if (
      !['--platform', '--input', '--output', '--device', '--locale', '--cpp'].includes(flag) ||
      !argument ||
      argument.startsWith('--') ||
      flags.has(flag)
    ) {
      throw new Error(`Invalid screenshot framing argument: ${flag}`);
    }
    flags.set(flag, argument);
  }
  const platform = flags.get('--platform');
  const input = flags.get('--input');
  const output = flags.get('--output');
  if ((platform !== 'ios' && platform !== 'android') || !input || !output) {
    throw new Error(
      'Usage: screenshot:frame --platform ios|android --input <raw tree> --output <store tree> [--device <slug> --locale en-US|es|fr|de|it|zh-CN]',
    );
  }
  const cpp = flags.get('--cpp');
  if (cpp && (!isCppTarget(cpp) || platform !== 'ios')) {
    throw new Error('--cpp requires an iOS target: kilter|tension|moonboard|spray');
  }
  const locale = flags.get('--locale');
  if (locale && !CAPTION_LOCALES.some((supportedLocale) => supportedLocale === locale)) {
    throw new Error(`Unsupported caption locale: ${locale}`);
  }
  if (flags.has('--device') && platform === 'ios' && !locale) {
    throw new Error('--locale is required for a single iOS device directory');
  }
  return {
    platform,
    input: resolve(input),
    output: resolve(output),
    device: flags.get('--device'),
    locale: locale as CaptionLocale | undefined,
    ...(cpp ? { cpp: cpp as CppTarget } : {}),
  };
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  try {
    const options = parseFrameArguments(argv);
    const groups: FrameDirectoryOptions[] = [];
    if (options.device) {
      groups.push({ ...options, device: options.device, locale: options.locale ?? 'en-US' });
    } else {
      const discover = (directory: string): void => {
        const entries = readdirSync(directory, { withFileTypes: true });
        if (entries.some((entry) => entry.isFile() && entry.name.endsWith('.png'))) {
          const parts = relative(options.input, directory).split(sep);
          const locale = options.platform === 'android' ? 'en-US' : STORE_CAPTION_LOCALES[parts[0]];
          if (!locale || parts.length !== (options.platform === 'ios' ? 2 : 1)) {
            throw new Error(`Unrecognized raw screenshot directory: ${directory}`);
          }
          groups.push({
            platform: options.platform,
            cpp: options.cpp,
            device: basename(directory),
            locale,
            input: directory,
            output: join(options.output, ...parts),
          });
        }
        for (const entry of entries) {
          if (entry.isDirectory()) {
            discover(join(directory, entry.name));
          }
        }
      };
      discover(options.input);
    }
    if (!groups.length) {
      throw new Error(`No screenshots in ${options.input}`);
    }
    for (const group of groups) {
      const saved = await frameDirectory(group);
      console.log(
        `${LOG} ${group.locale}/${group.device}: ${saved.length} framed screenshots; ${join(group.output, 'contact-sheet.jpg')}`,
      );
    }
    return 0;
  } catch (error) {
    console.error(`${LOG} ${error instanceof Error ? error.message : String(error)}`);
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void main().then((status) => {
    process.exitCode = status;
  });
}
