import type { YearRecapBoardShare, YearRecapTopBoard } from './year-top-board';

// The year's boards as a ring: each board's share of the year's sends, the top board first from
// 12 o'clock, clockwise. Pure geometry, so the view only draws: which boards get a segment, the
// whole percents (they add up to 100), and where each arc starts and how far it runs. The list the
// ring returns is also the legend, one row per segment, so the two can never disagree.

/**
 * How many boards after the top one get a segment of their own by default. Two, so the ring holds
 * at most four segments: the accent, then three neutral tones that stay apart on the story's dark
 * ground (a fourth neutral step would sit too close to its neighbour to tell apart).
 */
export const YEAR_BOARD_RING_RUNNERS_UP = 2;
/** A board under this share of the year's sends folds into "Other" unless it would be alone there. */
export const YEAR_BOARD_RING_MIN_SHARE = 0.03;
/** The gap after each segment, as a fraction of the turn: about 4°, so neighbours never touch. */
export const YEAR_BOARD_RING_GAP = 0.012;
/** The shortest arc a segment is drawn with, as a fraction of the turn, so one send stays visible. */
export const YEAR_BOARD_RING_MIN_SWEEP = 0.02;

/** A segment and its legend row: one board, or the boards folded into "Other". */
export type YearBoardRingSegment = {
  /** Stable across a re-fold: `board:<type>:<layout>` or `other`. */
  key: string;
  kind: 'board' | 'other';
  /** 0 for the top board, then 1, 2, ... for the next ones; "Other" comes after them all. */
  rank: number;
  /** The board's type and layout; null for "Other". */
  boardType: string | null;
  layoutId: number | null;
  sends: number;
  /** How many boards the segment holds: 1 for a board, 2 or more for "Other". */
  boards: number;
  /** A whole percent of the year's sends; the segments add up to 100, and none with a send reads 0. */
  percent: number;
  /** Where the arc starts, as a fraction of the turn clockwise from 12 o'clock. */
  start: number;
  /** How far the arc runs, as a fraction of the turn. The gaps are left out of it. */
  sweep: number;
};

export type YearBoardRingOptions = {
  /** Boards after the top one with a segment of their own; fewer leave more for "Other". */
  runnersUp?: number;
};

type Part = Omit<YearBoardRingSegment, 'percent' | 'start' | 'sweep'>;

const boardKey = ({ boardType, layoutId }: YearRecapBoardShare) => `board:${boardType}:${layoutId ?? ''}`;

/** The boards that get a segment, then "Other" for the rest when it holds two or more. */
function partsOf(top: YearRecapTopBoard, total: number, runnersUp: number): Part[] {
  const named = top.others.filter(
    (board, index) => index < runnersUp && board.sends >= total * YEAR_BOARD_RING_MIN_SHARE,
  );
  const rest = top.others.slice(named.length);
  // "Other" holding one board says less than the board's own name, at no extra room.
  const shown = rest.length === 1 ? [...named, ...rest] : named;
  const parts: Part[] = [top, ...shown].map((board, rank) => ({
    key: boardKey(board),
    kind: 'board',
    rank,
    boardType: board.boardType,
    layoutId: board.layoutId,
    sends: board.sends,
    boards: 1,
  }));
  if (rest.length > 1) {
    const sends = rest.reduce((sum, board) => sum + board.sends, 0);
    parts.push({
      key: 'other',
      kind: 'other',
      rank: parts.length,
      boardType: null,
      layoutId: null,
      sends,
      boards: rest.length,
    });
  }
  return parts;
}

/**
 * Whole percents that add up to 100 (largest remainder), then any part with a send that rounded to
 * 0 reads 1, taken from the largest: "0%" beside a board that was climbed would be wrong.
 */
export function wholePercents(counts: readonly number[]): number[] {
  const total = counts.reduce((sum, count) => sum + count, 0);
  if (total <= 0) {
    return counts.map(() => 0);
  }
  const exact = counts.map((count) => (count * 100) / total);
  const percents = exact.map(Math.floor);
  let left = 100 - percents.reduce((sum, percent) => sum + percent, 0);
  const byRemainder = exact
    .map((value, index) => ({ index, remainder: value - Math.floor(value) }))
    .sort((left, right) => right.remainder - left.remainder || left.index - right.index);
  for (const { index } of byRemainder) {
    if (left <= 0) {
      break;
    }
    percents[index] += 1;
    left -= 1;
  }
  counts.forEach((count, index) => {
    if (count > 0 && percents[index] === 0) {
      const largest = percents.indexOf(Math.max(...percents));
      percents[largest] -= 1;
      percents[index] = 1;
    }
  });
  return percents;
}

/** Each part's arc: its share of what the gaps leave, never under the shortest arc. */
function sweepsOf(parts: readonly Part[], total: number): number[] {
  if (parts.length === 1) {
    return [1];
  }
  const room = 1 - parts.length * YEAR_BOARD_RING_GAP;
  const raw = parts.map((part) => (room * part.sends) / total);
  const short = raw.map((sweep) => sweep < YEAR_BOARD_RING_MIN_SWEEP);
  const longRoom = room - short.filter(Boolean).length * YEAR_BOARD_RING_MIN_SWEEP;
  const longSum = raw.reduce((sum, sweep, index) => (short[index] ? sum : sum + sweep), 0);
  return raw.map((sweep, index) => (short[index] ? YEAR_BOARD_RING_MIN_SWEEP : (sweep * longRoom) / longSum));
}

/**
 * The ring for a year's top board and the rest: the top board, then up to `runnersUp` boards by
 * name (each at least YEAR_BOARD_RING_MIN_SHARE of the year), then "Other". Shares are of the
 * boards' sends together, which are the year's sends. A year on one board is one full segment at
 * 100%.
 */
export function buildYearBoardRing(
  top: YearRecapTopBoard,
  { runnersUp = YEAR_BOARD_RING_RUNNERS_UP }: YearBoardRingOptions = {},
): YearBoardRingSegment[] {
  const total = top.sends + top.others.reduce((sum, board) => sum + board.sends, 0);
  const parts = partsOf(top, total, Math.max(0, runnersUp));
  const percents = wholePercents(parts.map((part) => part.sends));
  const sweeps = sweepsOf(parts, total);
  let start = parts.length === 1 ? 0 : YEAR_BOARD_RING_GAP / 2;
  return parts.map((part, index) => {
    const segment = { ...part, percent: percents[index], start, sweep: sweeps[index] };
    start += sweeps[index] + YEAR_BOARD_RING_GAP;
    return segment;
  });
}

/**
 * The next smaller `runnersUp` that leaves the ring at least one segment shorter, for a page out of
 * room; null when it is as short as it gets. One fewer by name does not always fold anything: a
 * board left alone outside the named ones keeps its name instead of becoming "Other".
 */
export function fewerYearBoardRingRunnersUp(top: YearRecapTopBoard, runnersUp: number): number | null {
  const segments = buildYearBoardRing(top, { runnersUp }).length;
  for (let next = Math.min(runnersUp, top.others.length) - 1; next >= 0; next -= 1) {
    if (buildYearBoardRing(top, { runnersUp: next }).length < segments) {
      return next;
    }
  }
  return null;
}
