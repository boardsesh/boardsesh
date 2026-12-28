import { invert, multiply, squareToQuad, type Homography, type Quad } from '@boardsesh/spray-wall-geometry';
import type { BoardHoldTarget } from '../create-board-holds';

/**
 * Where a board is in the picture of a video: four spots on the board and where each of them is in the frame, in
 * TL/TR/BR/BL order. They are not the corners of the board, because a phone often cuts those off. The frame is 1
 * wide and `frameHeight` high, so a turn or a zoom is the same both ways. The board is in its own pixels.
 *
 * All of it also runs on the UI thread, where a finger moves the board. A worklet has to be below what it calls.
 */
export type LineUp = { board: Quad; frame: Quad };

/** Holds as x, y and radius after each other, which is cheap to go through on every frame of a drag. */
export type Spots = readonly number[];

/** Where a frame that is 1 wide goes on the screen. */
export type Placed = { left: number; top: number; scale: number };

/** The room a video gets on the screen, and where it is in there, before anybody zooms in. */
export type Fit = Placed & { width: number; height: number };

/** All of the video in the middle of its room. */
export function fitFrame(width: number, height: number, frameHeight: number): Fit {
  const scale = Math.min(width, height / frameHeight);
  return { width, height, scale, left: (width - scale) / 2, top: (height - scale * frameHeight) / 2 };
}

/** Where the video is once it is zoomed in, around the middle of its room. */
export function zoomedFit({ width, height, left, top, scale }: Fit, zoom: number, panX: number, panY: number): Placed {
  'worklet';
  return {
    left: width / 2 + panX + (left - width / 2) * zoom,
    top: height / 2 + panY + (top - height / 2) * zoom,
    scale: scale * zoom,
  };
}

/** Everything that stays the same while the board moves. */
export type LineUpRoom = { spots: Spots; boardWidth: number; boardHeight: number; frameHeight: number };

/** A quad that turns less than this somewhere is as good as a line. Of the width squared. */
const LEAST_TURN = 0.0004;
/** Handles stay this far inside the frame, so a finger can get at them. */
const INSET = 0.02;
/** The part of a wall that comes past the camera is not in the picture. It would be drawn huge, or upside down. */
const NEAREST = 0.05;
/** Further out than this nobody finds the board back. */
const FURTHEST = 4;
/** How much of the frame the board fills when nobody lined it up yet. */
const FILLS = 0.9;

export const spotsOf = (holds: readonly BoardHoldTarget[]): Spots => holds.flatMap(({ cx, cy, r }) => [cx, cy, r]);

/** The right way round, not crossed over, and not flat. */
function isSound(quad: Quad, width: number): boolean {
  'worklet';
  return quad.every(([x, y], corner) => {
    const [nextX, nextY] = quad[(corner + 1) % 4];
    const [afterX, afterY] = quad[(corner + 2) % 4];
    return (nextX - x) * (afterY - nextY) - (nextY - y) * (afterX - nextX) >= LEAST_TURN * width * width;
  });
}

/** From the board to the frame. Its last row says how far away a spot is: 1 for the first handle, 0 for the camera. */
function boardToFrame({ board, frame }: LineUp): Homography {
  'worklet';
  const map = multiply(squareToQuad(frame), invert(squareToQuad(board)));
  const depth = map[6] * board[0][0] + map[7] * board[0][1] + map[8];
  return map.map((entry) => entry / depth);
}

/** The holds in the frame, in the same order. A radius of 0 for one that can't be in it. */
export function spotsInFrame(lineUp: LineUp, spots: Spots): number[] {
  'worklet';
  const [a, b, c, d, e, f, g, h, i] = boardToFrame(lineUp);
  const spread = Math.abs(a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g));
  const placed: number[] = [];
  for (let at = 0; at + 2 < spots.length; at += 3) {
    const x = spots[at];
    const y = spots[at + 1];
    const depth = g * x + h * y + i;
    if (depth < NEAREST) {
      placed.push(0, 0, 0);
    } else {
      // The circle that covers as much as the ellipse it really is.
      const radius = spots[at + 2] * Math.sqrt(spread / (depth * depth * depth));
      placed.push((a * x + b * y + c) / depth, (d * x + e * y + f) / depth, radius);
    }
  }
  return placed;
}

/**
 * The same line-up with the handles back in view: on the outermost holds of the part of the board that is in the
 * frame. Nothing moves on the screen but the handles.
 */
export function reseat(lineUp: LineUp, { spots, boardWidth, frameHeight }: LineUpRoom): LineUp {
  'worklet';
  const placed = spotsInFrame(lineUp, spots);
  const outermost = [-1, -1, -1, -1];
  const reach = [-Infinity, -Infinity, -Infinity, -Infinity];
  for (let at = 0; at < placed.length; at += 3) {
    const x = placed[at];
    const y = placed[at + 1];
    const isInView = placed[at + 2] > 0 && x >= INSET && x <= 1 - INSET && y >= INSET && y <= frameHeight - INSET;
    if (!isInView) {
      continue;
    }
    const across = spots[at];
    const down = spots[at + 1];
    const towards = [-across - down, across - down, across + down, down - across];
    for (let corner = 0; corner < 4; corner++) {
      if (towards[corner] > reach[corner]) {
        reach[corner] = towards[corner];
        outermost[corner] = at;
      }
    }
  }
  if (outermost.includes(-1)) {
    return lineUp;
  }
  const board: Quad = outermost.map((at) => [spots[at], spots[at + 1]]);
  const frame: Quad = outermost.map((at) => [placed[at], placed[at + 1]]);
  // With one row of holds in view there is nothing to hang on to. The handles stay where they are then.
  return isSound(board, boardWidth) && isSound(frame, 1) ? { board, frame } : lineUp;
}

/** Straight on and in the middle, for a board that nobody lined up yet. */
export function startLineUp(room: LineUpRoom): LineUp {
  const { boardWidth, boardHeight, frameHeight } = room;
  const scale = FILLS * Math.min(1 / boardWidth, frameHeight / boardHeight);
  const left = (1 - boardWidth * scale) / 2;
  const top = (frameHeight - boardHeight * scale) / 2;
  const board: Quad = [
    [0, 0],
    [boardWidth, 0],
    [boardWidth, boardHeight],
    [0, boardHeight],
  ];
  return reseat({ board, frame: board.map(([x, y]) => [left + x * scale, top + y * scale]) }, room);
}

export type LineUpMove = {
  /** How far, in widths of the frame. */
  across: number;
  down: number;
  scale: number;
  /** In radians, clockwise. */
  turn: number;
  /** What it grows and turns around. */
  x: number;
  y: number;
};

/** Moves the whole board. What would lose it, or squash it flat, does nothing. */
export function moveLineUp(lineUp: LineUp, move: LineUpMove, frameHeight: number): LineUp {
  'worklet';
  const cos = Math.cos(move.turn) * move.scale;
  const sin = Math.sin(move.turn) * move.scale;
  const moved: Quad = lineUp.frame.map(([x, y]) => [
    move.x + move.across + (x - move.x) * cos - (y - move.y) * sin,
    move.y + move.down + (x - move.x) * sin + (y - move.y) * cos,
  ]);
  const middleX = moved.reduce((sum, [x]) => sum + x, 0) / 4;
  const middleY = moved.reduce((sum, [, y]) => sum + y, 0) / 4;
  const backX = Math.max(0, Math.min(1, middleX)) - middleX;
  const backY = Math.max(0, Math.min(frameHeight, middleY)) - middleY;
  const frame: Quad = moved.map(([x, y]) => [x + backX, y + backY]);
  const isTooFar = frame.some(([x, y]) => !(Math.abs(x) <= FURTHEST && Math.abs(y) <= FURTHEST));
  return isTooFar || !isSound(frame, 1) ? lineUp : { board: lineUp.board, frame };
}

/** Moves one handle. Where that would cross the board over, it stays at the last good place. */
export function moveHandle(lineUp: LineUp, handle: number, x: number, y: number): LineUp {
  'worklet';
  const frame: Quad = lineUp.frame.map((corner, index) => (index === handle ? [x, y] : corner));
  return isSound(frame, 1) ? { board: lineUp.board, frame } : lineUp;
}

const short = (points: number) => {
  'worklet';
  return Math.round(points * 10) / 10;
};

/** One SVG path with a ring around every hold that is on the screen, so a drag redraws one thing. */
export function ringsPath(
  lineUp: LineUp,
  spots: Spots,
  { left, top, scale }: Placed,
  { width, height }: Pick<Fit, 'width' | 'height'>,
): string {
  'worklet';
  const placed = spotsInFrame(lineUp, spots);
  let path = '';
  for (let at = 0; at < placed.length; at += 3) {
    const radius = placed[at + 2] * scale;
    const x = left + placed[at] * scale;
    const y = top + placed[at + 1] * scale;
    if (radius > 0 && x > -radius && x < width + radius && y > -radius && y < height + radius) {
      const round = short(radius);
      path += `M${short(x - radius)} ${short(y)}a${round} ${round} 0 1 0 ${2 * round} 0a${round} ${round} 0 1 0 ${-2 * round} 0z`;
    }
  }
  return path;
}

/** The hold at a spot in the frame: the closest one within reach. A small hold still takes a whole fingertip. */
export function holdAt(
  lineUp: LineUp,
  holds: readonly BoardHoldTarget[],
  spots: Spots,
  { x, y, reach }: { x: number; y: number; reach: number },
): number | null {
  const placed = spotsInFrame(lineUp, spots);
  let closest = Infinity;
  let found: number | null = null;
  holds.forEach(({ id }, index) => {
    const at = index * 3;
    const away = Math.hypot(placed[at] - x, placed[at + 1] - y);
    if (placed[at + 2] > 0 && away <= Math.max(reach, placed[at + 2]) && away < closest) {
      closest = away;
      found = id;
    }
  });
  return found;
}
