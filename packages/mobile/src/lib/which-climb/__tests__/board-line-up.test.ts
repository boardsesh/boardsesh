import { describe, expect, it } from 'vitest';
import type { BoardHoldTarget } from '../../create-board-holds';
import {
  fitFrame,
  holdAt,
  moveHandle,
  moveLineUp,
  reseat,
  ringsPath,
  spotsInFrame,
  spotsOf,
  startLineUp,
  zoomedFit,
  type LineUp,
  type LineUpRoom,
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
const room: LineUpRoom = { spots, boardWidth: 1000, boardHeight: 1000, frameHeight: 16 / 9 };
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
const still = { across: 0, down: 0, scale: 1, turn: 0, x: 0.5, y: 0.9 };

const at = (lineUp: LineUp, id: number) => spotsInFrame(lineUp, spots).slice(id * 3, id * 3 + 3);
const expectSame = (one: LineUp, other: LineUp) =>
  spotsInFrame(one, spots).forEach((entry, index) => expect(entry).toBeCloseTo(spotsInFrame(other, spots)[index], 6));

describe('a board in a video', () => {
  it('has every corner where its handle is, and the far side smaller', () => {
    [0, 10, 120, 110].forEach((id, corner) => {
      const [x, y] = at(steep, id);
      expect([x, y]).toEqual([expect.closeTo(steep.frame[corner][0], 9), expect.closeTo(steep.frame[corner][1], 9)]);
    });
    expect(at(steep, 5)[2]).toBeLessThan(at(steep, 115)[2]);
  });

  it('starts straight on in the middle, all of it in the frame', () => {
    const start = startLineUp(room);
    expect(at(start, 60)).toEqual([expect.closeTo(0.5), expect.closeTo(8 / 9), expect.closeTo(0.018)]);
    expect(start.frame).toEqual([
      [expect.closeTo(0.05), expect.closeTo(8 / 9 - 0.45)],
      [expect.closeTo(0.95), expect.closeTo(8 / 9 - 0.45)],
      [expect.closeTo(0.95), expect.closeTo(8 / 9 + 0.45)],
      [expect.closeTo(0.05), expect.closeTo(8 / 9 + 0.45)],
    ]);
  });

  it('gets its handles back in view when it is cut off, and stays where it is', () => {
    const seated = reseat(closeUp, room);
    seated.frame.forEach(([x, y]) => {
      expect(x).toBeGreaterThan(0);
      expect(x).toBeLessThan(1);
      expect(y).toBeGreaterThan(0);
      expect(y).toBeLessThan(room.frameHeight);
    });
    expect(seated.board).not.toEqual(closeUp.board);
    expectSame(seated, closeUp);
    expectSame(reseat(steep, room), steep);
  });

  it('keeps its handles when too little of it is in view to hang on to', () => {
    const oneRow = { ...room, spots: spots.slice(0, 33) };
    expect(reseat(steep, oneRow)).toBe(steep);
    expect(reseat(steep, { ...room, spots: [] })).toBe(steep);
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

describe('moving it', () => {
  it('goes along, grows and turns around the fingers', () => {
    const moved = moveLineUp(steep, { ...still, across: 0.1, down: -0.05 }, room.frameHeight);
    expect(at(moved, 0).slice(0, 2)).toEqual([expect.closeTo(0.4), expect.closeTo(0.35)]);
    const grown = moveLineUp(steep, { ...still, scale: 1.1, x: 0.3, y: 0.4 }, room.frameHeight);
    expect(at(grown, 0).slice(0, 2)).toEqual([expect.closeTo(0.3), expect.closeTo(0.4)]);
    expect(at(grown, 10)[0]).toBeCloseTo(0.3 + 0.44);
    const turned = moveLineUp(steep, { ...still, turn: Math.PI / 2, x: 0.5, y: 0.85 }, room.frameHeight);
    expect(at(turned, 10).slice(0, 2)).toEqual([expect.closeTo(0.85), expect.closeTo(1.05)]);
  });

  it('never leaves the frame altogether, grows out of reach or shrinks to nothing', () => {
    const gone = moveLineUp(steep, { ...still, across: 9, down: -9 }, room.frameHeight);
    const middle = gone.frame.reduce(([x, y], corner) => [x + corner[0] / 4, y + corner[1] / 4], [0, 0]);
    expect(middle).toEqual([expect.closeTo(1), expect.closeTo(0)]);
    expect(moveLineUp(steep, { ...still, scale: 100 }, room.frameHeight)).toBe(steep);
    expect(moveLineUp(steep, { ...still, scale: 0.001 }, room.frameHeight)).toBe(steep);
    expect(moveLineUp(steep, { ...still, across: Number.NaN }, room.frameHeight)).toBe(steep);
  });

  it('takes a handle along, but not across the others', () => {
    expect(at(moveHandle(steep, 1, 0.8, 0.45), 10).slice(0, 2)).toEqual([expect.closeTo(0.8), expect.closeTo(0.45)]);
    expect(moveHandle(steep, 1, 0.1, 1.5)).toBe(steep);
    expect(moveHandle(steep, 1, 0.3, 0.4)).toBe(steep);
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
