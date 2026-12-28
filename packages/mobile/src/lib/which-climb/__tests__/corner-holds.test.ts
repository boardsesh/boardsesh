import { describe, expect, it } from 'vitest';
import { getBoardSelectorOptions } from '@boardsesh/board-constants/product-sizes';
import type { BoardName } from '@boardsesh/shared-schema';
import { getCreateBoardHolds, type CreateBoardHolds } from '../../create-board-holds';
import { isSound, NOT_LINED_UP, type LineUp, type Point } from '../board-line-up';
import { cornerHolds, cornerToTap, type CornerHolds } from '../corner-holds';

const kilter = (sizeId: number) => getCreateBoardHolds({ boardName: 'kilter', layoutId: 1, sizeId, setIds: [1, 20] })!;
const FRAME: Point[] = [
  [0.1, 0.1],
  [0.9, 0.1],
  [0.9, 1.5],
  [0.1, 1.5],
];
/** Taps every corner, with so many they can't see at each. */
function tapAll(corners: CornerHolds, passes: readonly number[]) {
  return passes.reduce<LineUp>((lineUp, passed, corner) => {
    const target = cornerToTap(corners, lineUp, passed)!;
    expect(target.corner).toBe(corner);
    return { board: [...lineUp.board, target.hold], frame: FRAME.slice(0, corner + 1) };
  }, NOT_LINED_UP);
}
const everyWay = Array.from({ length: 4 ** 4 }, (_none, way) =>
  [0, 1, 2, 3].map((corner) => (way >> (2 * corner)) & 3),
);

/** Every board in the catalogue with all of its holds, and one that isn't in there. */
const moonBoard = { boardName: 'moonboard' as BoardName, layoutId: 2, sizeId: 1, setIds: [2, 3, 4] };
const { layouts, sizes, sets } = getBoardSelectorOptions();
const catalogue = Object.entries(layouts).flatMap(([boardName, own]) =>
  own.flatMap(({ id: layoutId }) =>
    (sizes[`${boardName}-${layoutId}`] ?? []).map(({ id: sizeId }) => ({
      boardName: boardName as BoardName,
      layoutId,
      sizeId,
      setIds: (sets[`${boardName}-${layoutId}-${sizeId}`] ?? []).map(({ id }) => id),
    })),
  ),
);

describe('the holds to line a board up by', () => {
  it('go around the wall from the top left', () => {
    const { choices, hasKickboard } = cornerHolds(kilter(27), 'kilter', 1);
    const [topLeft, topRight, bottomRight, bottomLeft] = choices.map(([outermost]) => outermost);
    expect(topLeft[0]).toBe(bottomLeft[0]);
    expect(topRight[0]).toBe(bottomRight[0]);
    expect(topLeft[1]).toBe(topRight[1]);
    expect(bottomLeft[1]).toBe(bottomRight[1]);
    expect(topRight[0] - topLeft[0]).toBeGreaterThan(900);
    expect(bottomLeft[1] - topLeft[1]).toBeGreaterThan(900);
    expect(hasKickboard).toBe(false);
  });

  it('are not on the kickboard, which hangs at another angle', () => {
    const board = kilter(10);
    const { choices, hasKickboard } = cornerHolds(board, 'kilter', 1);
    const [, , [bottomRight], [bottomLeft]] = choices;
    const below = board.holdTargets.filter(({ cy }) => cy > bottomRight[1] + 1);
    expect(hasKickboard).toBe(true);
    expect(bottomLeft[1]).toBe(bottomRight[1]);
    expect(new Set(below.map(({ cy }) => Math.round(cy))).size).toBe(2);
  });

  it.each([...catalogue, moonBoard])(
    'make a proper shape on $boardName $layoutId $sizeId, whatever they can’t see',
    (config) => {
      const board = getCreateBoardHolds(config)!;
      const corners = cornerHolds(board, config.boardName, config.layoutId);
      expect(corners.choices.every((own) => own.length > 1)).toBe(true);
      everyWay.forEach((passes) => {
        const lineUp = tapAll(corners, passes);
        expect(isSound(lineUp.board, board.boardWidth)).toBe(true);
        expect(cornerToTap(corners, lineUp, 0)).toBeNull();
      });
    },
  );

  it('come round again after the last one', () => {
    const corners = cornerHolds(kilter(10), 'kilter', 1);
    const offered = Array.from({ length: 5 }, (_none, passed) => cornerToTap(corners, NOT_LINED_UP, passed)!);
    expect(offered.map(({ isOutermost }) => isOutermost)).toEqual([true, false, false, false, true]);
    expect(new Set(offered.map(({ hold }) => hold.join())).size).toBe(4);
    expect(offered[0].hasOthers).toBe(true);
  });

  it('are the corners of the picture on a Spraywall with next to nothing on it', () => {
    const bare: CreateBoardHolds = { ...kilter(10), boardWidth: 800, boardHeight: 600, holdTargets: [] };
    const line = [100, 200, 300].map((cx, id) => ({ id, cx, cy: 300, r: 10 }));
    [bare, { ...bare, holdTargets: line }].forEach((board) => {
      const corners = cornerHolds(board, 'spray', 7);
      expect(tapAll(corners, [0, 0, 0, 0]).board).toEqual([
        [0, 0],
        [800, 0],
        [800, 600],
        [0, 600],
      ]);
      expect(cornerToTap(corners, NOT_LINED_UP, 0)?.hasOthers).toBe(false);
    });
  });
});
