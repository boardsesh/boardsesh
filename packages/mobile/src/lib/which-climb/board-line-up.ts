import { invert, multiply, squareToQuad, type Homography, type Quad } from '@boardsesh/spray-wall-geometry';
import type { BoardHoldTarget } from '../create-board-holds';

export type Point = Quad[number];

/**
 * Where a board is in the picture of a video: four spots on the board and where each of them is in the frame, in
 * TL/TR/BR/BL order. While somebody still taps them there are fewer, and the board is nowhere yet. They are not always
 * the corners of the board, because a phone often cuts those off. The frame is 1 wide and `frameHeight` high, so a
 * distance is the same both ways. The board is in its own pixels.
 *
 * All of it also runs on the UI thread, where a finger moves a handle. A worklet has to be below what it calls.
 */
export type LineUp = { board: Quad; frame: Quad };

export const NOT_LINED_UP: LineUp = { board: [], frame: [] };

export function isLinedUp({ frame }: LineUp): boolean {
  'worklet';
  return frame.length === 4;
}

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

/** A quad that turns less than this somewhere is as good as a line. Of the width squared. */
const LEAST_TURN = 0.0004;
/** The top right is at least this far to the right of the top left. Otherwise it is the same spot, or the wrong side. */
const LEAST_APART = 0.04;
/** The part of a wall that comes past the camera is not in the picture. It would be drawn huge, or upside down. */
const NEAREST = 0.05;
export const spotsOf = (holds: readonly BoardHoldTarget[]): Spots => holds.flatMap(({ cx, cy, r }) => [cx, cy, r]);

/** Whether these can be the first corners of a board: the right way round, not crossed over, and not flat. */
export function isSound(corners: Quad, width: number): boolean {
  'worklet';
  if (corners.length === 2) {
    return corners[1][0] - corners[0][0] >= LEAST_APART * width;
  }
  const turns = corners.length === 4 ? 4 : corners.length - 2;
  for (let corner = 0; corner < turns; corner++) {
    const [x, y] = corners[corner];
    const [nextX, nextY] = corners[(corner + 1) % 4];
    const [afterX, afterY] = corners[(corner + 2) % 4];
    // Written so that a spot that is no number at all isn't sound either.
    if (!((nextX - x) * (afterY - nextY) - (nextY - y) * (afterX - nextX) >= LEAST_TURN * width * width)) {
      return false;
    }
  }
  return true;
}

// Two handles can nearly coincide and still form a convex quad. At that point the rings
// collapse into a fan. Allow steep perspectives, measuring each edge against the actual
// distance between its reference holds so an alternate corner can be further in.
const MAX_OPPOSITE_SCALE_RATIO = 6;

function span(points: Quad, from: number, to: number) {
  'worklet';
  return Math.hypot(points[from][0] - points[to][0], points[from][1] - points[to][1]);
}

export function isSoundLineUp({ frame, board }: LineUp): boolean {
  'worklet';
  if (!isSound(frame, 1)) {
    return false;
  }
  const scales: number[] = [];
  const edges = frame.length === 4 ? 4 : frame.length - 1;
  for (let from = 0; from < edges; from++) {
    const to = (from + 1) % 4;
    const length = span(frame, from, to);
    if (length < LEAST_APART) {
      return false;
    }
    const scale = length / span(board, from, to);
    if (from >= 2) {
      const opposite = scales[from - 2];
      if (Math.max(scale, opposite) > MAX_OPPOSITE_SCALE_RATIO * Math.min(scale, opposite)) {
        return false;
      }
    }
    scales.push(scale);
  }
  return true;
}

/** From the board to the frame. Its last row says how far away a spot is: 1 for the first handle, 0 for the camera. */
function boardToFrame({ board, frame }: LineUp): Homography {
  'worklet';
  const map = multiply(squareToQuad(frame), invert(squareToQuad(board)));
  const depth = map[6] * board[0][0] + map[7] * board[0][1] + map[8];
  return map.map((entry) => entry / depth);
}

/** The holds in the frame, in the same order. A radius of 0 for one that can't be in it. None until it is lined up. */
export function spotsInFrame(lineUp: LineUp, spots: Spots): number[] {
  'worklet';
  if (!isLinedUp(lineUp)) {
    return [];
  }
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

/** A drag that crosses or collapses the board leaves its starting corners intact. */
export function moveHandle(lineUp: LineUp, handle: number, x: number, y: number, frameHeight: number): LineUp {
  'worklet';
  const within: Point = [Math.max(0, Math.min(1, x)), Math.max(0, Math.min(frameHeight, y))];
  const frame = lineUp.frame.map((corner, index) => (index === handle ? within : corner));
  const moved = { board: lineUp.board, frame };
  return isSoundLineUp(moved) ? moved : lineUp;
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
