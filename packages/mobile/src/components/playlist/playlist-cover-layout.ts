/**
 * Where a playlist cover's climb renders sit. Pure, so the box maths unit-tests
 * without the renderer.
 *
 * A cover draws one climb on a plate (`playlist-grade-cover-layout.ts` places
 * the plate); the render inside keeps its board's shape.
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
  const contained = computeContainedBoardSize(areaWidth, areaHeight, coverBoardAspect(board));
  if (!contained) {
    return null;
  }
  return { width: Math.floor(contained.width), height: Math.floor(contained.height) };
}

/** The board's width over its height: the cover's plate takes this shape. */
export function coverBoardAspect(board: CoverRenderBoard): number {
  return getBoardAspectRatio({
    boardName: board.boardName,
    layoutId: board.layoutId,
    sizeId: board.sizeId,
    setIds: parseSetIds(board.setIds),
  });
}
