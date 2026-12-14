import {
  getProductSize,
  getImageFilename,
  getHolePlacements,
  hasProductSizeEdges,
} from '@boardsesh/board-constants/product-sizes';
import {
  BOARD_IMAGE_DIMENSIONS,
  MOONBOARD_SIZE,
  WOODS_LAYOUTS,
  getMoonBoardDetails,
  getMoonBoardGeometryByLayoutId,
  getWoodsBoardDetails,
} from '@boardsesh/board-config';
import type { BoardName } from '@boardsesh/shared-schema';
import { isReleasedQuantumConfig } from '@boardsesh/board-constants/quantum';
import { getQuantumBackgroundImageKey } from './quantum-background-key';
import type { HoldPlacement } from '../components/board-renderer/types';
import { activeSprayArt, getSprayWall } from './spray/spray-wall-registry';
import { sprayBackgroundKey } from './spray/spray-photo-keys';
import { getQuantumGeometryBoardDetails } from './quantum-geometry-store';
import { getBoardGeometryVersion } from './board-geometry-adapters';
import { parseSetIds } from './board-presence/parse-set-ids';

export type BoardRenderData = {
  boardWidth: number;
  boardHeight: number;
  // Board playing-surface edges in placement-grid coordinates (the `edge_*`
  // columns / BoardDetails). The zone search filter maps its grid-space box to
  // SVG pixels through these.
  edgeLeft: number;
  edgeRight: number;
  edgeBottom: number;
  edgeTop: number;
  backgroundImageKeys: string[];
  holdsData: HoldPlacement[];
};

export type BoardRenderConfig = {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: number[];
};

export type BoardRenderInput = Omit<BoardRenderConfig, 'setIds'> & { setIds: string | readonly number[] };

// `getBoardRenderData` is pure but does O(n) work over ~1400 hold tuples (a
// filter plus per-hold coordinate math) on the PlayDrawer-open critical path and
// on every carousel swap. Memoize by board config and accepted geometry version. A session only ever touches a handful of distinct boards;
// the FIFO eviction cap just bounds memory if a picker churns through many.
const RENDER_DATA_CACHE_LIMIT = 16;
const renderDataCache = new Map<string, BoardRenderData | null>();

/**
 * Computes board rendering data (dimensions, bundled background manifest
 * keys, hold positions) from board config parameters. Mirrors the web's
 * `getBoardDetails()` geometry without handing mobile renderers network URLs.
 * Cached by board config and the geometry adapter’s accepted content version.
 */
export function getBoardRenderData(params: {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: number[];
}): BoardRenderData | null {
  const { boardName, layoutId, sizeId, setIds } = params;

  const geometryVersion = getBoardGeometryVersion(params);
  const cacheKey = `${boardName}-${layoutId}-${sizeId}-${setIds.join(',')}-${geometryVersion}`;
  const cached = renderDataCache.get(cacheKey);
  if (cached !== undefined) {
    return cached;
  }

  const result = computeBoardRenderData(params);
  if (renderDataCache.size >= RENDER_DATA_CACHE_LIMIT) {
    const oldestKey = renderDataCache.keys().next().value;
    if (oldestKey !== undefined) {
      renderDataCache.delete(oldestKey);
    }
  }
  renderDataCache.set(cacheKey, result);
  return result;
}

/**
 * Clears the render-data memo. Production never needs this (the placement data
 * behind a board key is static), but tests mock different board data under the
 * same config key and must reset between cases.
 */
export function clearBoardRenderDataCache(): void {
  renderDataCache.clear();
}

function computeBoardRenderData(params: {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: number[];
}): BoardRenderData | null {
  const { boardName, layoutId, sizeId, setIds } = params;

  if (boardName === 'moonboard') {
    return getMoonBoardRenderData({ layoutId, sizeId, setIds });
  }

  if (boardName === 'woods') {
    return getWoodsRenderData({ layoutId, sizeId });
  }

  if (boardName === 'spray') {
    return getSprayRenderData({ layoutId, sizeId });
  }

  if (boardName === 'quantum') {
    return getQuantumRenderData({ layoutId, sizeId, setIds });
  }

  const sizeData = getProductSize(boardName, sizeId);
  if (!sizeData || !hasProductSizeEdges(sizeData)) {
    return null;
  }

  const { edgeLeft, edgeRight, edgeBottom, edgeTop } = sizeData;

  const imageFilenames: string[] = [];
  const allHoldTuples: Array<[number, number | null, number, number]> = [];

  for (const setId of setIds) {
    const imageFilename = getImageFilename(boardName, layoutId, sizeId, setId);
    if (!imageFilename) {
      continue;
    }

    imageFilenames.push(imageFilename);
    const holdTuples = getHolePlacements(boardName, layoutId, setId);
    allHoldTuples.push(...holdTuples);
  }

  if (imageFilenames.length === 0) {
    return null;
  }

  const firstImageFilename = imageFilenames[0];
  const dimensions = BOARD_IMAGE_DIMENSIONS[boardName]?.[firstImageFilename];
  const boardWidth = dimensions?.width ?? 1080;
  const boardHeight = dimensions?.height ?? 1920;

  const xSpacing = boardWidth / (edgeRight - edgeLeft);
  const ySpacing = boardHeight / (edgeTop - edgeBottom);

  const holdsData: HoldPlacement[] = allHoldTuples
    .filter(([, , x, y]) => x > edgeLeft && x < edgeRight && y > edgeBottom && y < edgeTop)
    .map(([holdId, mirroredHoldId, x, y]) => ({
      id: holdId,
      mirroredHoldId,
      cx: (x - edgeLeft) * xSpacing,
      cy: boardHeight - (y - edgeBottom) * ySpacing,
      r: xSpacing * 4,
    }));

  const backgroundImageKeys = imageFilenames.map((filename) => `${boardName}/${filename}`.replace(/\.png$/, '.webp'));

  return { boardWidth, boardHeight, edgeLeft, edgeRight, edgeBottom, edgeTop, backgroundImageKeys, holdsData };
}

/**
 * Bundled manifest key of a MoonBoard layout's A-K / 1-18 label art
 * (`moonboard/moonboard-bg.webp`, or the Mini's `minimoonboard-bg.webp`).
 *
 * The art holds the labels and nothing else, so it is drawn ABOVE the holds
 * overlay by `MoonBoardGridLabels` rather than in the background stack: in dark
 * mode the overlay's veil washes everything under it, and the labels fell to
 * 2.25:1 on the boards with the strong veil (issue #6234).
 */
export function moonBoardGridLabelsImageKey(layoutId: number): string {
  const { backgroundImage } = getMoonBoardGeometryByLayoutId(layoutId);
  return `moonboard/${backgroundImage}`.replace(/\.png$/, '.webp');
}

function getQuantumRenderData(params: { layoutId: number; sizeId: number; setIds: number[] }): BoardRenderData | null {
  const { layoutId, sizeId, setIds } = params;
  // Quantum has one exact synthetic set. A stale or crafted route must not
  // borrow geometry from another configuration.
  if (setIds.length !== 1 || setIds[0] !== 1 || !isReleasedQuantumConfig(layoutId, sizeId)) {
    return null;
  }
  const details = getQuantumGeometryBoardDetails(layoutId, sizeId);
  if (!details) {
    return null;
  }
  const backgroundImageKey = getQuantumBackgroundImageKey(details.neutralGrid.model);
  if (!backgroundImageKey) {
    return null;
  }
  return {
    boardWidth: details.boardWidth,
    boardHeight: details.boardHeight,
    edgeLeft: details.edge_left,
    edgeRight: details.edge_right,
    edgeBottom: details.edge_bottom,
    edgeTop: details.edge_top,
    backgroundImageKeys: [backgroundImageKey],
    holdsData: details.holdsData.map((hold) => ({ ...hold })),
  };
}

function getMoonBoardRenderData(params: {
  layoutId: number;
  sizeId: number;
  setIds: number[];
}): BoardRenderData | null {
  const { layoutId, sizeId, setIds } = params;
  if (sizeId !== MOONBOARD_SIZE.id) {
    return null;
  }

  try {
    const details = getMoonBoardDetails({ layout_id: layoutId, set_ids: setIds });
    // The label art leaves the stack: surfaces that want the labels draw them
    // above the overlay (see `moonBoardGridLabelsImageKey`); small ones go without.
    const gridLabelsImageKey = moonBoardGridLabelsImageKey(layoutId);
    const backgroundImageKeys = Object.keys(details.images_to_holds)
      .map((filename) => `moonboard/${filename}`.replace(/\.png$/, '.webp'))
      .filter((backgroundImageKey) => backgroundImageKey !== gridLabelsImageKey);
    const holdsData: HoldPlacement[] = details.holdsData.map((hold) => ({
      id: hold.id,
      mirroredHoldId: hold.mirroredHoldId,
      cx: hold.cx,
      cy: hold.cy,
      r: hold.r,
    }));

    return {
      boardWidth: details.boardWidth,
      boardHeight: details.boardHeight,
      edgeLeft: details.edge_left,
      edgeRight: details.edge_right,
      edgeBottom: details.edge_bottom,
      edgeTop: details.edge_top,
      backgroundImageKeys,
      holdsData,
    };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(
      '[board-details] MoonBoard render data unavailable:',
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/**
 * Woods render data. Woods is code-driven like MoonBoard — no placement rows and
 * no `board_images` — so the geometry comes from `getWoodsBoardDetails`, which
 * carries a hold centre per detected hold (in board-art pixels) for the size.
 * There is one layout and one synthetic hold set, so the size id is the only
 * input that selects anything: the 8x10 and 12x12 boards have different art AND
 * different hold numbering, so drawing one on the other's art would light the
 * wrong holds.
 *
 * A layout id other than the single Woods layout is rejected up front, the way
 * the MoonBoard branch rejects a size that isn't MoonBoard's: it means the caller
 * resolved the board config against some other board, and silently rendering the
 * only Woods layout would hide that mismatch behind a plausible-looking wall.
 */
function getWoodsRenderData(params: { layoutId: number; sizeId: number }): BoardRenderData | null {
  const { layoutId, sizeId } = params;

  if (layoutId !== WOODS_LAYOUTS.woods.id) {
    // eslint-disable-next-line no-console
    console.warn('[board-details] Woods render data unavailable:', `unknown layout id ${layoutId}`);
    return null;
  }

  try {
    const details = getWoodsBoardDetails({ size_id: sizeId });
    const backgroundImageKeys = Object.keys(details.images_to_holds).map((filename) =>
      `woods/${filename}`.replace(/\.png$/, '.webp'),
    );
    const holdsData: HoldPlacement[] = details.holdsData.map((hold) => ({
      id: hold.id,
      mirroredHoldId: hold.mirroredHoldId,
      cx: hold.cx,
      cy: hold.cy,
      r: hold.r,
    }));

    return {
      boardWidth: details.boardWidth,
      boardHeight: details.boardHeight,
      edgeLeft: details.edge_left,
      edgeRight: details.edge_right,
      edgeBottom: details.edge_bottom,
      edgeTop: details.edge_top,
      backgroundImageKeys,
      holdsData,
    };
  } catch (error) {
    // eslint-disable-next-line no-console
    console.warn(
      '[board-details] Woods render data unavailable:',
      error instanceof Error ? error.message : String(error),
    );
    return null;
  }
}

/**
 * Spray wall render data, straight off the runtime registry.
 *
 * The frame is the photograph: `boardWidth` / `boardHeight` are the photo's own
 * pixels and the edges are the whole of it, because a wall has no playing-surface
 * inset to trim (the owner decision of 2026-09-14 is that there are no wall
 * dimensions at all — we just render the photo). Holds are already in photo
 * pixels by the time they reach the registry; `useSprayWall` pushes them through
 * the version's inverse homography.
 *
 * `null` — the same answer an unknown Aurora config gives — for a wall that has
 * not been registered yet, for a size id that is not the layout id (a wall's size
 * IS its layout, so a mismatch means the caller resolved this config against some
 * other board), and for a photo with no usable pixel dimensions. Every one of
 * those draws a placeholder rather than a plausible-looking wrong wall.
 *
 * Holds are alive-only by construction: `sprayWallRenderData` returns the
 * generation alive AT the requested version, so there is no equivalent of the
 * Woods occupied-slot filter to apply here.
 */
function getSprayRenderData(params: { layoutId: number; sizeId: number }): BoardRenderData | null {
  const { layoutId, sizeId } = params;
  if (sizeId !== layoutId) {
    return null;
  }

  const wall = getSprayWall(layoutId);
  if (!wall) {
    return null;
  }

  // A generated look (`activeSprayArt`) is drawn in the canonical frame, so its
  // size and its holds come as one: the art's pixels and holds scaled into
  // them. Without one, the photo and the holds mapped into it. Never a mix.
  const art = activeSprayArt(wall);
  const boardWidth = art ? art.width : wall.photoWidth;
  const boardHeight = art ? art.height : wall.photoHeight;
  if (!(boardWidth > 0) || !(boardHeight > 0)) {
    return null;
  }
  const holds = art ? art.holds : wall.holds;

  const holdsData: HoldPlacement[] = holds.map((hold) => ({
    id: hold.id,
    // A wall is one photograph of one physical wall: there is no mirror geometry
    // to reflect a hold onto, so every placement is unmirrored.
    mirroredHoldId: null,
    cx: hold.cx,
    cy: hold.cy,
    r: hold.r,
  }));

  return {
    boardWidth,
    boardHeight,
    edgeLeft: 0,
    edgeRight: boardWidth,
    edgeBottom: 0,
    edgeTop: boardHeight,
    backgroundImageKeys: [
      // The art's own version id: a local mirror of the same published version
      // has a `local-…` id, and its art is still the server version's file.
      art ? sprayBackgroundKey(layoutId, art.versionId, art.variant) : sprayBackgroundKey(layoutId, wall.versionId),
    ],
    holdsData,
  };
}

/** Known canvas dimensions can be available before the hold map has loaded. */
export function getBoardRenderDimensions(params: BoardRenderInput): { boardWidth: number; boardHeight: number } | null {
  const setIds = typeof params.setIds === 'string' ? parseSetIds(params.setIds) : [...params.setIds];
  const renderData = getBoardRenderData({ ...params, setIds });
  if (renderData) {
    return { boardWidth: renderData.boardWidth, boardHeight: renderData.boardHeight };
  }
  if (params.boardName === 'quantum') {
    const dimensions = getQuantumGeometryBoardDetails(params.layoutId, params.sizeId);
    return dimensions ? { boardWidth: dimensions.boardWidth, boardHeight: dimensions.boardHeight } : null;
  }
  return null;
}

export function getBoardAspectRatio(params: {
  boardName: BoardName;
  layoutId: number;
  sizeId: number;
  setIds: number[];
}): number {
  const { boardName, layoutId, sizeId, setIds } = params;

  // Code-driven boards have no `board_images` row to read dimensions from, so
  // their aspect ratio comes off the render data (which is memoized anyway).
  if (boardName === 'quantum') {
    const details = getQuantumGeometryBoardDetails(layoutId, sizeId);
    return details ? details.boardWidth / details.boardHeight : 1080 / 1920;
  }

  if (boardName === 'moonboard' || boardName === 'woods' || boardName === 'spray') {
    const renderData = getBoardRenderData(params);
    return renderData ? renderData.boardWidth / renderData.boardHeight : 1080 / 1920;
  }

  for (const setId of setIds) {
    const imageFilename = getImageFilename(boardName, layoutId, sizeId, setId);
    if (!imageFilename) {
      continue;
    }

    const dimensions = BOARD_IMAGE_DIMENSIONS[boardName]?.[imageFilename];
    if (dimensions) {
      return dimensions.width / dimensions.height;
    }
  }

  return 1080 / 1920;
}
