import sharp from 'sharp';
import { OG_FAMILY_ICON_PATH } from '@boardsesh/board-render/og-family';
import {
  ensureBoardRendererAvailable,
  noteOgIconState,
  renderSessionCardArt,
  runOnRenderSemaphore,
  type SessionCardArtTile,
} from '../board-render';
import { loadCardAvatar, type CardAvatar } from '../og-family/load-avatar';
import { runPhotoRead } from '../og-family/card-read-limit';
import type { ArtworkInput } from './input';
import type { ArtworkModel } from './model';
import { chartMarkup } from './render-chart';
import { artworkCopy } from './render-copy';
import {
  headingLayers,
  lettering,
  metricLayers,
  outlinedSticker,
  portraitBackground,
  svg,
  type Layer,
} from './render-frame';

type Style = ArtworkInput['style'];
type Avatar = CardAvatar | null;

const BOARD_BOXES = {
  card: { width: 924, height: 758 },
  visual: { width: 614, height: 512 },
  beta: { width: 752, height: 736 },
};

async function readAvatars(model: ArtworkModel, style: Style): Promise<Avatar[]> {
  let urls: readonly (string | null)[] = [];
  if (model.kind === 'session' && model.crew) {
    urls = model.crew.avatarUrls.slice(0, 6);
  }
  if (model.kind === 'profile' && style === 'card') {
    urls = [model.avatarUrl];
  }
  return Promise.all(
    urls.map((url) => (url ? runPhotoRead(() => loadCardAvatar(url)).catch(() => null) : Promise.resolve(null))),
  );
}

async function avatarDisc(avatar: Avatar, size: number): Promise<Buffer> {
  const ring = svg(
    size,
    size,
    '<svg width="100%" height="100%" viewBox="0 0 100 100"><circle cx="50" cy="50" r="48" fill="none" stroke="#E4DEFF" stroke-width="4"/></svg>',
  );
  let circle: sharp.Sharp;
  if (avatar) {
    const mask = svg(size, size, '<circle cx="50%" cy="50%" r="50%" fill="white"/>');
    const photo = await sharp(avatar.png)
      .resize(size, size)
      .ensureAlpha()
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();
    circle = sharp(photo);
  } else {
    // Never derive a monogram or colour from a hidden participant.
    circle = sharp(
      svg(
        size,
        size,
        `
      <svg width="100%" height="100%" viewBox="0 0 100 100">
        <circle cx="50" cy="50" r="50" fill="#494359"/>
        <g fill="#D1CADD"><circle cx="50" cy="36" r="16"/><path d="M 21 77 A 29 22 0 0 1 79 77 Z"/></g>
      </svg>`,
      ),
    );
  }
  return circle
    .composite([{ input: ring }])
    .png()
    .toBuffer();
}

async function avatarLayers(avatars: Avatar[], x: number, y: number, size: number): Promise<Layer[]> {
  return Promise.all(
    avatars.map(async (avatar, index) => ({
      input: await avatarDisc(avatar, size),
      left: Math.round(x - size / 2 + (index - (avatars.length - 1) / 2) * size * 0.82),
      top: y - size / 2,
    })),
  );
}

async function readBoard(model: ArtworkModel, style: Exclude<Style, 'text'>): Promise<SessionCardArtTile | null> {
  if (style === 'minimal' || (model.kind !== 'climb' && model.kind !== 'playlist') || !model.art) {
    return null;
  }
  if (!(await ensureBoardRendererAvailable())) {
    throw new Error('Board renderer unavailable');
  }
  return renderSessionCardArt(
    { ...model.art, mirrored: model.art.mirrored === true },
    BOARD_BOXES[style],
    style === 'card' ? 32 : 22,
  );
}

function boardLayer(board: SessionCardArtTile, x: number, y: number): Layer {
  return { input: board.png, left: Math.round(x - board.width / 2), top: Math.round(y - board.height / 2) };
}

async function brandIcon(): Promise<Buffer | null> {
  const mask = svg(42, 42, '<rect width="42" height="42" rx="9" fill="white"/>');
  try {
    const icon = await sharp(OG_FAMILY_ICON_PATH)
      .resize(42, 42)
      .ensureAlpha()
      .composite([{ input: mask, blend: 'dest-in' }])
      .png()
      .toBuffer();
    noteOgIconState(null, 'instagram');
    return icon;
  } catch (error) {
    noteOgIconState(error instanceof Error ? error.message : String(error), 'instagram');
    return null;
  }
}

async function brandLayers(x: number, y: number): Promise<Layer[]> {
  // Keep the wordmark centred even if the packaged app icon cannot be read.
  const icon = await brandIcon();
  const name = await lettering({ text: 'Boardsesh', size: 42, x: icon ? x + 28 : x, y, width: 442 });
  return icon ? [name, { input: icon, left: name.left - 56, top: y - 21 }] : [name];
}

async function textSticker(model: Extract<ArtworkModel, { kind: 'climb' }>, branded: boolean): Promise<Buffer> {
  const { headline } = artworkCopy(model, false);
  const details = [model.grade, `${model.angle}°`].filter(Boolean).join(' * ');
  const rows = [
    { text: headline, size: 88, weight: 900 },
    { text: details, size: 68, weight: 800 },
    ...(branded ? [{ text: 'Boardsesh', size: 44, weight: 700 }] : []),
  ];
  // Keep each row on one line and fit the PNG to the ink, even for short names.
  const width = 900;
  const padding = 24;
  const lines = await Promise.all(
    rows.map((row) => lettering({ ...row, width: width - padding * 2, x: width / 2, y: 0 })),
  );
  const inset = Math.min(...lines.map((line) => line.left)) - padding;
  let top = padding;
  const layers = lines.map((line) => {
    const layer = { input: line.input, left: line.left - inset, top };
    top += line.height + padding;
    return layer;
  });
  return outlinedSticker(layers, width - inset * 2, top);
}

/** The full board takes most of the sticker, leaving more of the clip visible
 * when the climber scales it down. Skip the board model and the metric labels. */
async function betaSticker(
  model: Extract<ArtworkModel, { kind: 'climb' }>,
  board: SessionCardArtTile,
  branded: boolean,
): Promise<Buffer> {
  const width = Math.max(580, board.width + 64);
  const center = Math.floor(width / 2);
  const { headline } = artworkCopy(model, false);
  const title = await lettering({
    text: headline,
    size: 68,
    weight: 900,
    width: width - 56,
    height: 96,
    x: center,
    y: 0,
  });
  const boardTop = 48 + title.height;
  const boardBottom = boardTop + board.height;
  const details = [model.grade, `${model.angle}°`].filter(Boolean).join(' · ');
  const layers: Layer[] = [
    { ...title, top: 22 },
    boardLayer(board, center, boardTop + board.height / 2),
    await lettering({ text: details, size: 56, width: width - 56, x: center, y: boardBottom + 49 }),
  ];
  if (branded) {
    layers.push(...(await brandLayers(center, boardBottom + 117)));
  }
  const height = boardBottom + (branded ? 161 : 93);
  return outlinedSticker(layers, width, height);
}

async function portrait(
  model: ArtworkModel,
  board: SessionCardArtTile | null,
  avatars: Avatar[],
  branded: boolean,
): Promise<Buffer> {
  const copy = artworkCopy(model, true);
  const chart = chartMarkup(model, false);
  const layers = await headingLayers(copy, true, 241);
  if (board) {
    layers.push(boardLayer(board, 540, 907));
  } else if (chart) {
    layers.push({
      input: svg(
        924,
        792,
        `
        <rect x="1" y="1" width="922" height="790" rx="46" fill="#100D22" fill-opacity=".5"
          stroke="#E4DEFF" stroke-width="2" stroke-opacity=".18"/>
        <g transform="translate(462 ${avatars.length ? 487 : 396})">${chart}</g>`,
      ),
      left: 78,
      top: 510,
    });
    layers.push(...(await avatarLayers(avatars, 540, 600, model.kind === 'profile' ? 124 : 96)));
  }
  layers.push(...(await metricLayers(copy, true, 1444)));
  if (branded) {
    layers.push(...(await brandLayers(540, 1646)));
  }
  return sharp(portraitBackground()).composite(layers).png().toBuffer();
}

async function sticker(
  model: ArtworkModel,
  style: 'minimal' | 'visual',
  board: SessionCardArtTile | null,
  avatars: Avatar[],
  branded: boolean,
): Promise<Buffer> {
  const copy = artworkCopy(model, false);
  const layers = await headingLayers(copy, false, 46);
  let top = 266;
  if (avatars.length) {
    layers.push(...(await avatarLayers(avatars, 450, top + 42, 84)));
    top += 126;
  }
  if (board) {
    layers.push(boardLayer(board, 450, top + board.height / 2));
    top += board.height + 44;
  } else if (style === 'visual') {
    const chart = chartMarkup(model, true);
    if (chart) {
      layers.push({ input: svg(800, 400, `<g transform="translate(400 200)">${chart}</g>`), top, left: 50 });
      top += 436;
    }
  }
  layers.push(...(await metricLayers(copy, false, top + 44)));
  if (branded) {
    layers.push(...(await brandLayers(450, top + 210)));
  }
  const height = top + (branded ? 272 : 168);
  return outlinedSticker(layers, 900, height);
}

/** A private PNG. No final bytes, roster or session-specific art enter the shared preview cache. */
export async function renderInstagramArtwork(model: ArtworkModel, style: Style, branded: boolean): Promise<Buffer> {
  if (style === 'text') {
    if (model.kind !== 'climb') {
      throw new Error('Text stickers require a climb');
    }
    return runOnRenderSemaphore(() => textSticker(model, branded));
  }
  // The board takes its own render slot. Finish that work and the CDN reads
  // before taking the slot for composition, including on a one-slot worker.
  if (style === 'beta') {
    if (model.kind !== 'climb') {
      throw new Error('Beta stickers require a climb');
    }
    const board = await readBoard(model, style);
    if (!board) {
      throw new Error('Beta stickers require a board');
    }
    return runOnRenderSemaphore(() => betaSticker(model, board, branded));
  }
  const [board, avatars] = await Promise.all([readBoard(model, style), readAvatars(model, style)]);
  return runOnRenderSemaphore(() =>
    style === 'card' ? portrait(model, board, avatars, branded) : sticker(model, style, board, avatars, branded),
  );
}
