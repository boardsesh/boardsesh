import { GHOST_AT_REST, SIDES, type GhostPlacement, type LinedUpMove, type LinedUpPair, type SideTimes } from './types';
import { INSTANT } from './timeline';

/** With one video this much further on, or back, and the other along with it, they are on another move. */
const NEXT_MOVE = 0.5;

/** Two moves closer than this in either video can't be told apart on the scrubber. */
export const CLOSEST_MOVES = 0.2;

/** A move and what it pushed out. */
export type SettledMove = { moves: LinedUpMove[]; replaced: LinedUpMove[] };

/**
 * The moves that can't be next to this one: right beside it in either video, or
 * later in one and earlier in the other. Climbers don't go backwards, so one of
 * the two has to be wrong.
 */
export function clashesWith(moves: readonly LinedUpMove[], placed: LinedUpMove): LinedUpMove[] {
  return moves.filter(({ id, at }) => {
    const gaps = { a: placed.at.a - at.a, b: placed.at.b - at.b };
    const isBeside = SIDES.some((side) => Math.abs(gaps[side]) < CLOSEST_MOVES);
    return id !== placed.id && (isBeside || Math.sign(gaps.a) !== Math.sign(gaps.b));
  });
}

/** The lined-up move that is on this very spot in both videos. */
export function moveOn(moves: readonly LinedUpMove[], at: SideTimes): LinedUpMove | undefined {
  return moves.find((move) => SIDES.every((side) => Math.abs(move.at[side] - at[side]) < CLOSEST_MOVES));
}

/** Whether both videos have left a move in the same direction, for the next one or the one before. */
export function hasLeft(from: SideTimes, to: SideTimes): boolean {
  const steps = SIDES.map((side) => to[side] - from[side]);
  // The slower of the two only has to be far enough for both moves to stand next to each other.
  const far = (way: number) =>
    steps.some((step) => step * way >= NEXT_MOVE) && steps.every((step) => step * way >= CLOSEST_MOVES);
  return far(1) || far(-1);
}

/** Adds a move, or changes the one with the same id. It takes the place of every move it clashes with. */
export function settleMove(moves: readonly LinedUpMove[], placed: LinedUpMove): SettledMove {
  const replaced = clashesWith(moves, placed);
  const others = moves.filter((move) => move.id !== placed.id && !replaced.includes(move));
  return { moves: [...others, placed].sort((left, right) => left.at.a - right.at.a), replaced };
}

/**
 * Moves that still make sense for these videos. A saved comparison can outlive
 * the exact file it was made with.
 */
export function usableMoves({ seconds, moves }: LinedUpPair): LinedUpMove[] {
  return moves.reduce<LinedUpMove[]>((kept, move) => {
    const inside = SIDES.every((side) => move.at[side] >= 0 && move.at[side] <= seconds[side] + INSTANT);
    return inside && clashesWith(kept, move).length === 0 ? settleMove(kept, move).moves : kept;
  }, []);
}

/**
 * Placements for when video `b` is flipped. Flipping `b` is flipping the whole
 * picture and then flipping `a` back, and flipping `a` moves nothing, so
 * flipping both ends up as an exact mirror image.
 */
export function mirrorGhosts(moves: readonly LinedUpMove[]): LinedUpMove[] {
  // `0 -` and not a minus sign, which would turn a zero into -0.
  return moves.map((move) => ({ ...move, ghost: { ...move.ghost, x: 0 - move.ghost.x, turn: 0 - move.ghost.turn } }));
}

/** The ghost glides from one move's placement to the next. */
export function ghostBetween(from: GhostPlacement, to: GhostPlacement, share: number): GhostPlacement {
  const mix = (start: number, end: number) => start + (end - start) * share;
  return {
    x: mix(from.x, to.x),
    y: mix(from.y, to.y),
    scale: mix(from.scale, to.scale),
    turn: mix(from.turn, to.turn),
  };
}

/** Where the ghost belongs at a moment. `dots` come from the timeline of these moves. */
export function ghostAt(moves: readonly LinedUpMove[], dots: readonly number[], playhead: number): GhostPlacement {
  const next = dots.findIndex((dot) => dot > playhead);
  if (next === 0) {
    return moves[0].ghost;
  }
  if (next === -1) {
    return moves.at(-1)?.ghost ?? GHOST_AT_REST;
  }
  const share = (playhead - dots[next - 1]) / (dots[next] - dots[next - 1]);
  return ghostBetween(moves[next - 1].ghost, moves[next].ghost, share);
}

/** The ghost placed less than this apart for two moves is one spot, placed by hand twice. */
const SAME_SPOT = { share: 0.08, degrees: 3 };

/** True when the ghost had to be placed somewhere else for another move, so a camera moved. */
export function cameraMoved(moves: readonly LinedUpMove[]): boolean {
  return moves.some((move, index) => {
    const before = moves[index - 1]?.ghost;
    return (
      before !== undefined &&
      (Math.hypot(move.ghost.x - before.x, move.ghost.y - before.y) > SAME_SPOT.share ||
        Math.abs(move.ghost.scale - before.scale) > SAME_SPOT.share ||
        Math.abs(move.ghost.turn - before.turn) > SAME_SPOT.degrees)
    );
  });
}
