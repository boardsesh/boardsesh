/**
 * Where a playlist cover's climb renders sit. Pure, so the box maths unit-tests
 * without the renderer.
 *
 * Spec: direction B in the Discover round-3 cover-art report. A cover is a
 * tamed colour spine beside one climb render; the hero is three renders side by
 * side on the mix colour.
 */
import type { BoardName } from '@boardsesh/shared-schema';
import { getBoardAspectRatio } from '../../lib/board-details';
import { parseSetIds } from '../../lib/board-presence/parse-set-ids';
import { computeContainedBoardSize, type BoardBox } from '../play-drawer/play-drawer-layout';

/** The board a render is drawn on, as far as its shape goes. */
export type CoverRenderBoard = { boardName: BoardName; layoutId: number; sizeId: number; setIds: string };

/**
 * The render's own box: the whole board inside `areaWidth` × `areaHeight`, at
 * the board's aspect, in whole points. A 7x10 Homewall (0.70) fills a 117×160
 * area as 112×160; a square 10x10 sits in it as 117×117, with ground above and
 * below. The render never stretches and never crops a board.
 */
export function coverRenderBox(board: CoverRenderBoard, areaWidth: number, areaHeight: number): BoardBox | null {
  const aspectRatio = getBoardAspectRatio({
    boardName: board.boardName,
    layoutId: board.layoutId,
    sizeId: board.sizeId,
    setIds: parseSetIds(board.setIds),
  });
  const contained = computeContainedBoardSize(areaWidth, areaHeight, aspectRatio);
  if (!contained) {
    return null;
  }
  return { width: Math.floor(contained.width), height: Math.floor(contained.height) };
}

/** The hero's three renders: the tallest a render gets, as on a 160 card. */
export const HERO_RENDER_HEIGHT = 160;
/** Between two of the hero's renders. */
export const HERO_RENDER_GAP = 8;
/** The least colour left either side of the hero's three renders. */
export const HERO_SIDE_ROOM = 16;
/** No hero render is wider than a 160 card's. */
export const HERO_RENDER_MAX_WIDTH = 117;

/**
 * How wide each of the hero's three slots is in a hero `heroWidth` wide: the
 * 117pt of a 160 card's render, or less, so the three keep 8pt between them and
 * at least 16pt of colour either side. 370pt (a 402pt phone) gives 107.
 */
export function heroRenderSlotWidth(heroWidth: number): number {
  const room = heroWidth - HERO_SIDE_ROOM * 2 - HERO_RENDER_GAP * 2;
  return Math.max(0, Math.min(HERO_RENDER_MAX_WIDTH, Math.floor(room / 3)));
}
