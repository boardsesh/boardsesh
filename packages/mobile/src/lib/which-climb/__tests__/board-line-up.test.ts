import { describe, expect, it } from 'vitest';
import type { BoardHoldTarget } from '../../create-board-holds';
import {
  fitFrame,
  holdAt,
  isLinedUp,
  isSound,
  isSoundLineUp,
  moveHandle,
  NOT_LINED_UP,
  ringsPath,
  spotsInFrame,
  spotsOf,
  zoomedFit,
  type LineUp,
} from '../board-line-up';

/** A wall of 11 by 11 holds, 1000 by 1000. */
const holds: BoardHoldTarget[] = Array.from({ length: 121 }, (_none, id) => ({
  id,
  cx: (id % 11) * 100,
  cy: Math.floor(id / 11) * 100,
  r: 20,
}));
const spots = spotsOf(holds);
/** An upright video. */
const frameHeight = 16 / 9;
const wholeBoard: LineUp['board'] = [
  [0, 0],
  [1000, 0],
  [1000, 1000],
  [0, 1000],
];
/** From below and from the left. */
const steep: LineUp = {
  board: wholeBoard,
  frame: [
    [0.3, 0.4],
    [0.7, 0.5],
    [0.9, 1.3],
    [0.1, 1.2],
  ],
};
/** Filmed from so close that both sides are cut off. */
const closeUp: LineUp = {
  board: wholeBoard,
  frame: [
    [-0.4, 0.2],
    [1.4, 0.2],
    [1.5, 1.9],
    [-0.5, 1.9],
  ],
};
const at = (lineUp: LineUp, id: number) => spotsInFrame(lineUp, spots).slice(id * 3, id * 3 + 3);

describe('a board in a video', () => {
  it('has every corner where its handle is, and the far side smaller', () => {
    [0, 10, 120, 110].forEach((id, corner) => {
      const [x, y] = at(steep, id);
      expect([x, y]).toEqual([expect.closeTo(steep.frame[corner][0], 9), expect.closeTo(steep.frame[corner][1], 9)]);
    });
    expect(at(steep, 5)[2]).toBeLessThan(at(steep, 115)[2]);
  });

  it('is nowhere until all four corners are there', () => {
    const three: LineUp = { board: steep.board.slice(0, 3), frame: steep.frame.slice(0, 3) };
    [NOT_LINED_UP, three].forEach((some) => {
      expect(isLinedUp(some)).toBe(false);
      expect(spotsInFrame(some, spots)).toEqual([]);
      expect(ringsPath(some, spots, { left: 0, top: 0, scale: 300 }, { width: 300, height: 533 })).toBe('');
      expect(holdAt(some, holds, spots, { x: 0.3, y: 0.4, reach: 1 })).toBeNull();
    });
    expect(isLinedUp(steep)).toBe(true);
  });
});

describe('the corners they tap', () => {
  const [topLeft, topRight, bottomRight, bottomLeft] = steep.frame;

  it('are fine one by one, as long as they go around', () => {
    [1, 2, 3, 4].forEach((count) => expect(isSound(steep.frame.slice(0, count), 1)).toBe(true));
  });

  it('can’t be the same spot twice, the wrong way round, crossed over or on one line', () => {
    expect(isSound([topLeft, [topLeft[0] + 0.01, topLeft[1]]], 1)).toBe(false);
    expect(isSound([topRight, topLeft], 1)).toBe(false);
    expect(isSound([topLeft, topRight, [0.5, 0.1]], 1)).toBe(false);
    expect(isSound([topLeft, topRight, bottomLeft, bottomRight], 1)).toBe(false);
    expect(isSound([topLeft, topRight, bottomRight, [0.31, 0.41]], 1)).toBe(false);
    expect(isSound([[0, 0], [0.5, 0], [1, 0], bottomLeft], 1)).toBe(false);
    expect(isSound([topLeft, topRight, [Number.NaN, 1]], 1)).toBe(false);
  });
});

describe('the room for the video', () => {
  it('has all of it in the middle, and zooms around there', () => {
    const fit = fitFrame(400, 400, 2);
    expect(fit).toEqual({ width: 400, height: 400, scale: 200, left: 100, top: 0 });
    expect(zoomedFit(fit, 1, 0, 0)).toEqual({ left: 100, top: 0, scale: 200 });
    expect(zoomedFit(fit, 2, 30, -10)).toEqual({ left: 30, top: -210, scale: 400 });
    expect(fitFrame(400, 400, 0.5)).toMatchObject({ scale: 400, left: 0, top: 100 });
  });
});

describe('moving a corner', () => {
  it('rejects a collapsed side even when all four turns still go the right way', () => {
    const frame: LineUp['frame'] = [
      [0.14, 0.3],
      [0.99, 0.5],
      [0.75, 1.3],
      [0.11, 0.335],
    ];
    expect(isSound(frame, 1)).toBe(true);
    expect(isSoundLineUp({ board: wholeBoard, frame })).toBe(false);
    const original: LineUp = { board: wholeBoard, frame: [...frame.slice(0, 3), [0.08, 1.35]] };
    expect(moveHandle(original, 3, 0.11, 0.335, frameHeight)).toBe(original);
  });

  it('allows a shorter projected edge when the chosen reference holds are closer together', () => {
    const frame: LineUp['frame'] = [
      [0.2, 0.2],
      [0.8, 0.2],
      [0.8, 1.2],
      [0.2, 0.35],
    ];
    expect(isSoundLineUp({ board: wholeBoard, frame })).toBe(false);
    expect(isSoundLineUp({ board: [...wholeBoard.slice(0, 3), [0, 450]], frame })).toBe(true);
  });

  it('stays in the frame, and two of them can move before the others are there', () => {
    expect(moveHandle(steep, 2, 1.4, 9, frameHeight).frame[2]).toEqual([1, frameHeight]);
    const two: LineUp = { board: steep.board.slice(0, 2), frame: steep.frame.slice(0, 2) };
    expect(moveHandle(two, 0, 0.2, 0.3, frameHeight).frame).toEqual([[0.2, 0.3], steep.frame[1]]);
  });

  it('takes the board along, but not across the others', () => {
    expect(at(moveHandle(steep, 1, 0.8, 0.45, frameHeight), 10).slice(0, 2)).toEqual([
      expect.closeTo(0.8),
      expect.closeTo(0.45),
    ]);
    expect(moveHandle(steep, 1, 0.1, 1.5, frameHeight)).toBe(steep);
    expect(moveHandle(steep, 1, 0.3, 0.4, frameHeight)).toBe(steep);
  });
});

describe('the holds on it', () => {
  it('are the ones under the finger', () => {
    [0, 24, 60, 110].forEach((id) => {
      const [x, y] = at(steep, id);
      expect(holdAt(steep, holds, spots, { x: x + 0.005, y, reach: 0.03 })).toBe(id);
    });
    expect(holdAt(steep, holds, spots, { x: 0.02, y: 0.02, reach: 0.03 })).toBeNull();
  });

  it('get a ring each, except out of view', () => {
    const rings = (path: string) => path.split('M').length - 1;
    const placed = { left: 0, top: 0, scale: 300 };
    expect(rings(ringsPath(steep, spots, placed, { width: 300, height: 533 }))).toBe(121);
    const some = rings(ringsPath(closeUp, spots, placed, { width: 300, height: 533 }));
    expect(some).toBeGreaterThan(20);
    expect(some).toBeLessThan(121);
    expect(ringsPath(steep, [0, 0, 20], placed, { width: 300, height: 533 })).toMatch(/^M\d+(\.\d)? 120a/);
  });

  it('are not there when they are past the camera', () => {
    // The top is twice as far away as the bottom, so one more length down is where the camera is.
    const overhead: LineUp = {
      board: wholeBoard,
      frame: [
        [0.25, 0.5],
        [0.75, 0.5],
        [1, 1],
        [0, 1],
      ],
    };
    const [, , inView, , , atCamera, , , beyond] = spotsInFrame(
      overhead,
      [500, 1200, 20, 500, 1990, 20, 500, 2500, 20],
    );
    expect(inView).toBeGreaterThan(0);
    expect([atCamera, beyond]).toEqual([0, 0]);
  });
});
