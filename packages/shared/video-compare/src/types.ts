/** `a` is the climber's own video, `b` the one it is compared with. */
export type Side = 'a' | 'b';

export const SIDES: readonly Side[] = ['a', 'b'];

/** Seconds into each video. */
export type SideTimes = Record<Side, number>;

/** Where video `a` sits over `b`: offsets as a share of the stage, `turn` in degrees. */
export type GhostPlacement = { x: number; y: number; scale: number; turn: number };

export const GHOST_AT_REST: GhostPlacement = { x: 0, y: 0, scale: 1, turn: 0 };

/** The same move in both videos. */
export type LinedUpMove = { id: string; at: SideTimes; ghost: GhostPlacement };

/** `moves` is sorted, and every move is later than the one before it in both videos. */
export type LinedUpPair = { seconds: SideTimes; moves: readonly LinedUpMove[] };
