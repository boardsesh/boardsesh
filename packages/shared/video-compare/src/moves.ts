import { GHOST_AT_REST, SIDES, type GhostPlacement, type LinedUpMove, type LinedUpPair } from './types';
import { INSTANT } from './timeline';

/** Two moves closer than this in either video can't be told apart on the scrubber. */
export const CLOSEST_MOVES = 0.2;

export type PlacedMove =
  | { ok: true; moves: LinedUpMove[] }
  /** `clash` is lined up too `close` to this one, or in the other `order` in one of the videos. */
  | { ok: false; clash: LinedUpMove; reason: 'close' | 'order' };

/**
 * Adds a move, or changes the one with the same id. Climbers don't go
 * backwards, so a move that is later in one video and earlier in the other is
 * refused, with the move it disagrees with.
 */
export function placeMove(moves: readonly LinedUpMove[], placed: LinedUpMove): PlacedMove {
  const others = moves.filter((move) => move.id !== placed.id);
  for (const clash of others) {
    const gaps = { a: placed.at.a - clash.at.a, b: placed.at.b - clash.at.b };
    if (SIDES.some((side) => Math.abs(gaps[side]) < CLOSEST_MOVES)) {
      return { ok: false, clash, reason: 'close' };
    }
    if (Math.sign(gaps.a) !== Math.sign(gaps.b)) {
      return { ok: false, clash, reason: 'order' };
    }
  }
  return { ok: true, moves: [...others, placed].sort((left, right) => left.at.a - right.at.a) };
}

/**
 * Moves that still make sense for these videos. A saved comparison can outlive
 * the exact file it was made with.
 */
export function usableMoves({ seconds, moves }: LinedUpPair): LinedUpMove[] {
  return moves.reduce<LinedUpMove[]>((kept, move) => {
    const inside = SIDES.every((side) => move.at[side] >= 0 && move.at[side] <= seconds[side] + INSTANT);
    const placed = inside ? placeMove(kept, move) : null;
    return placed?.ok ? placed.moves : kept;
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
