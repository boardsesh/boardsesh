import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { OG_FAMILY_GROUND, OG_FAMILY_MUTED, OG_FAMILY_WHITE } from '@boardsesh/board-render/og-family';
import { escapePangoMarkup } from '@boardsesh/board-render/validation';
import type { OgFamilyPhotoArt } from '../board-render';
import {
  RECAP_VIOLET_FILL,
  recapCalendarCells,
  recapHardestGrade,
  type ProfileRecapCardData,
  type RecapCalendarCell,
} from './profile-recap-model';

// The recap card's art slot: the month as a calendar of climbing days, then
// three numbers of equal weight. It goes through the family's photo path
// (`renderOgFamilyPhotoLayers`), which rounds and borders it like a board, so
// it sits where every other card's art sits.
//
// A calendar rather than weekly bars: the card is one month, and a week that
// crosses the month's edge would mix in another month's ticks. Seven columns of
// 50 px discs fit the slot with room to spare. A climbed day is a filled disc
// and any other day an empty ring, so the shape says it, not only the colour.

export const RECAP_PANEL_WIDTH = 528;
export const RECAP_PANEL_HEIGHT = 584;

export const RECAP_PANEL_PADDING_X = 32;
const PADDING_X = RECAP_PANEL_PADDING_X;
const WEEKDAY_BASELINE = 50;
const GRID_TOP = 70;
const GRID_BOTTOM = 418;
const DISC_SIZE = 50;
const DAY_PX = 19;
/** The hairline over the three numbers: a panel's picture ends above it. */
export const RECAP_PANEL_DIVIDER_Y = 440;
const DIVIDER_Y = RECAP_PANEL_DIVIDER_Y;
const VALUE_BASELINE = 512;
const VALUE_MAX_PX = 44;
const VALUE_MIN_PX = 20;
const LABEL_BASELINE = 546;
const LABEL_PX = 14;
const LABEL_SPACING_PX = 1.8;
const ACCENT_DOT_SIZE = 10;
const ACCENT_GAP = 8;
/** The value's own margin inside its third of the row. */
const VALUE_INSET = 12;

const WEEKDAYS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const;
const PANEL_FILL_OPACITY = 0.55;
const PANEL_SHEEN_OPACITY = 0.035;
const REST_RING_OPACITY = 0.16;
const DIVIDER_OPACITY = 0.1;
const AHEAD_OPACITY = 0.4;

export type RecapPanelTile = { value: string; label: string; accent: string | null };
type Tile = RecapPanelTile;

/** The three numbers, equal weight. The grade is white like the others; its colour is a dot, never the number. */
export function recapPanelTiles(data: Pick<ProfileRecapCardData, 'sessions' | 'flashes' | 'hardest'>): Tile[] {
  const grade = recapHardestGrade(data.hardest);
  return [
    { value: data.sessions.toLocaleString('en-US'), label: data.sessions === 1 ? 'SESSION' : 'SESSIONS', accent: null },
    { value: data.flashes.toLocaleString('en-US'), label: data.flashes === 1 ? 'FLASH' : 'FLASHES', accent: null },
    { value: grade?.label ?? '–', label: 'HARDEST', accent: grade?.color ?? null },
  ];
}

/** Ink width through the same Pango that draws the SVG, so a fit decision matches what lands on the panel. */
async function measureWidth(text: string, px: number, weight: number, fontFamily: string): Promise<number> {
  const { info } = await sharp({
    text: {
      text: `<span weight="${weight}" size="${px}pt">${escapePangoMarkup(text)}</span>`,
      font: fontFamily,
      dpi: 72,
      rgba: true,
    },
  })
    .png()
    .toBuffer({ resolveWithObject: true });
  return info.width;
}

/** The largest size up to `VALUE_MAX_PX` that fits. Shrinks, never cuts: a V-grade keeps its number. */
export async function fitRecapValuePx(value: string, maxWidth: number, fontFamily: string): Promise<number> {
  const width = await measureWidth(value, VALUE_MAX_PX, 800, fontFamily);
  if (width <= maxWidth) {
    return VALUE_MAX_PX;
  }
  return Math.max(VALUE_MIN_PX, Math.floor((VALUE_MAX_PX * maxWidth) / width));
}

/** One centred SVG text run. */
export function recapSvgText(
  content: string,
  attributes: { x: number; y: number; px: number; weight: number; color: string; opacity?: number },
) {
  const { x, y, px, weight, color, opacity } = attributes;
  const opacityAttribute = opacity === undefined ? '' : ` fill-opacity="${opacity}"`;
  return `<text x="${x}" y="${y}" font-size="${px}" font-weight="${weight}" fill="${color}"${opacityAttribute} text-anchor="middle">${escapePangoMarkup(content)}</text>`;
}

function cellCentre(cell: Pick<RecapCalendarCell, 'column' | 'row'>, rows: number): { x: number; y: number } {
  const columnPitch = (RECAP_PANEL_WIDTH - PADDING_X * 2) / 7;
  const rowPitch = (GRID_BOTTOM - GRID_TOP) / rows;
  return {
    x: Math.round(PADDING_X + columnPitch * (cell.column + 0.5)),
    y: Math.round(GRID_TOP + rowPitch * (cell.row + 0.5)),
  };
}

function dayMarkup(cell: RecapCalendarCell, rows: number): string {
  const { x, y } = cellCentre(cell, rows);
  const radius = DISC_SIZE / 2;
  const baseline = y + Math.round(DAY_PX * 0.36);
  const label = String(cell.day);
  if (cell.state === 'climbed') {
    return (
      `<circle cx="${x}" cy="${y}" r="${radius}" fill="${RECAP_VIOLET_FILL}"/>` +
      recapSvgText(label, { x, y: baseline, px: DAY_PX, weight: 700, color: OG_FAMILY_WHITE })
    );
  }
  if (cell.state === 'ahead') {
    return recapSvgText(label, {
      x,
      y: baseline,
      px: DAY_PX,
      weight: 500,
      color: OG_FAMILY_MUTED,
      opacity: AHEAD_OPACITY,
    });
  }
  return (
    `<circle cx="${x}" cy="${y}" r="${radius - 1}" fill="none" stroke="${OG_FAMILY_WHITE}" stroke-opacity="${REST_RING_OPACITY}" stroke-width="2"/>` +
    recapSvgText(label, { x, y: baseline, px: DAY_PX, weight: 500, color: OG_FAMILY_MUTED })
  );
}

/** The three numbers under the divider, each in its third. */
export async function recapTilesMarkup(tiles: readonly Tile[], fontFamily: string): Promise<string> {
  const tileWidth = (RECAP_PANEL_WIDTH - PADDING_X * 2) / tiles.length;
  const parts = await Promise.all(
    tiles.map(async (tile, index) => {
      const centre = Math.round(PADDING_X + tileWidth * (index + 0.5));
      const valuePx = await fitRecapValuePx(tile.value, tileWidth - VALUE_INSET * 2, fontFamily);
      const value = recapSvgText(tile.value, {
        x: centre,
        y: VALUE_BASELINE,
        px: valuePx,
        weight: 800,
        color: OG_FAMILY_WHITE,
      });
      const labelAttributes = `font-size="${LABEL_PX}" font-weight="700" fill="${OG_FAMILY_MUTED}" letter-spacing="${LABEL_SPACING_PX}"`;
      if (!tile.accent) {
        return `${value}<text x="${centre}" y="${LABEL_BASELINE}" ${labelAttributes} text-anchor="middle">${tile.label}</text>`;
      }
      // The dot and the label are centred together under the value.
      const labelWidth =
        (await measureWidth(tile.label, LABEL_PX, 700, fontFamily)) + LABEL_SPACING_PX * (tile.label.length - 1);
      const groupLeft = Math.round(centre - (ACCENT_DOT_SIZE + ACCENT_GAP + labelWidth) / 2);
      const dotCentreY = LABEL_BASELINE - Math.round(LABEL_PX * 0.36);
      return (
        value +
        `<circle cx="${groupLeft + ACCENT_DOT_SIZE / 2}" cy="${dotCentreY}" r="${ACCENT_DOT_SIZE / 2}" fill="${tile.accent}"/>` +
        `<text x="${groupLeft + ACCENT_DOT_SIZE + ACCENT_GAP}" y="${LABEL_BASELINE}" ${labelAttributes}>${tile.label}</text>`
      );
    }),
  );
  return parts.join('');
}

/**
 * A recap panel's SVG: the ground, the picture above the divider (`artMarkup`,
 * drawn in the panel's font) and the three numbers under it.
 */
export async function recapPanelSvg(artMarkup: string, tiles: readonly Tile[], fontFamily: string): Promise<string> {
  const tileMarkup = await recapTilesMarkup(tiles, fontFamily);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${RECAP_PANEL_WIDTH}" height="${RECAP_PANEL_HEIGHT}">` +
    `<rect width="${RECAP_PANEL_WIDTH}" height="${RECAP_PANEL_HEIGHT}" fill="${OG_FAMILY_GROUND}" fill-opacity="${PANEL_FILL_OPACITY}"/>` +
    `<rect width="${RECAP_PANEL_WIDTH}" height="${RECAP_PANEL_HEIGHT}" fill="${OG_FAMILY_WHITE}" fill-opacity="${PANEL_SHEEN_OPACITY}"/>` +
    `<g font-family="${escapePangoMarkup(fontFamily)}">${artMarkup}` +
    `<rect x="${PADDING_X}" y="${DIVIDER_Y}" width="${RECAP_PANEL_WIDTH - PADDING_X * 2}" height="1" fill="${OG_FAMILY_WHITE}" fill-opacity="${DIVIDER_OPACITY}"/>` +
    `${tileMarkup}</g></svg>`
  );
}

/** A recap panel's SVG as the family's photo art: a PNG of exactly the panel size, its hash, a glow per point. */
export async function recapPanelArt(
  svg: string,
  points: OgFamilyPhotoArt['bokeh']['points'],
): Promise<OgFamilyPhotoArt> {
  const image = await sharp(Buffer.from(svg)).png().toBuffer();
  return {
    image,
    width: RECAP_PANEL_WIDTH,
    height: RECAP_PANEL_HEIGHT,
    digest: createHash('sha256').update(image).digest('base64url').slice(0, 32),
    bokeh: { points, source: { w: RECAP_PANEL_WIDTH, h: RECAP_PANEL_HEIGHT } },
  };
}

/** The panel as SVG markup. Exported for the structure tests; the card draws `renderProfileRecapPanel`. */
export async function profileRecapPanelSvg(data: ProfileRecapCardData, fontFamily: string): Promise<string> {
  const { cells, rows } = recapCalendarCells(data);
  const weekdays = WEEKDAYS.map((letter, column) => {
    const { x } = cellCentre({ column, row: 0 }, rows);
    return recapSvgText(letter, { x, y: WEEKDAY_BASELINE, px: 15, weight: 700, color: OG_FAMILY_MUTED });
  }).join('');
  const days = cells.map((cell) => dayMarkup(cell, rows)).join('');
  return recapPanelSvg(`${weekdays}${days}`, recapPanelTiles(data), fontFamily);
}

/** The month panel as the family's photo art, with a violet glow behind each climbed day. */
export async function renderProfileRecapPanel(
  data: ProfileRecapCardData,
  fontFamily: string,
): Promise<OgFamilyPhotoArt> {
  const { cells, rows } = recapCalendarCells(data);
  const points = cells
    .filter((cell) => cell.state === 'climbed')
    .map((cell) => ({ ...cellCentre(cell, rows), color: RECAP_VIOLET_FILL }));
  return recapPanelArt(await profileRecapPanelSvg(data, fontFamily), points);
}
