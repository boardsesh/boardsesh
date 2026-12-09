/**
 * New benchmarks on a climber's boards, as pure functions shared by the backend
 * resolver (`newBenchmarksForMe`) and the mobile Home shelf. Which climbs count
 * as new is the ledger's rule (docs/data/new-benchmarks.md); this package only
 * groups boards, orders the climbs for one climber and decides whether the
 * shelf was already seen.
 */

/** A range of difficulty ids, inclusive at both ends. */
export type DifficultyBand = {
  minDifficultyId: number;
  maxDifficultyId: number;
};

/** One new benchmark mark that fits a board, before ranking. */
export type NewBenchmarkCandidate = {
  climbUuid: string;
  angle: number;
  /** When the climb became a benchmark at this angle (ISO 8601). */
  markedAt: string;
  /** The climb's rounded grade at this angle as a difficulty id, or null with no grade. */
  difficultyId: number | null;
  /** Climbers who logged it at this angle. */
  ascents: number;
};

export type RankNewBenchmarksOptions = {
  /**
   * The climber's "At your level" band (top V −3 to +1, as difficulty ids), or
   * null with no graded sends. It orders the climbs, it never filters them.
   */
  gradeBand: DifficultyBand | null;
  /**
   * Top V −1 to +1 as difficulty ids: the part of the band that ranks first,
   * because climbers use benchmarks to test themselves. Null with no graded sends.
   */
  maxGradeBand: DifficultyBand | null;
  /** The angle the board is set to. */
  boardAngle: number;
  /** False for a fixed-angle board, which only ever gets climbs at its own angle. */
  isAngleAdjustable: boolean;
};

export type RankedNewBenchmark<Candidate extends NewBenchmarkCandidate> = Candidate & {
  /** Inside the climber's grade band. False for everyone with no band. */
  inGradeRange: boolean;
};

const inBand = (difficultyId: number | null, band: DifficultyBand | null): boolean =>
  difficultyId !== null &&
  band !== null &&
  difficultyId >= band.minDifficultyId &&
  difficultyId <= band.maxDifficultyId;

/** How many difficulty ids a grade sits outside the band; 0 inside it, Infinity with no grade. */
function distanceFromBand(difficultyId: number | null, band: DifficultyBand): number {
  if (difficultyId === null) {
    return Number.POSITIVE_INFINITY;
  }
  if (difficultyId < band.minDifficultyId) {
    return band.minDifficultyId - difficultyId;
  }
  if (difficultyId > band.maxDifficultyId) {
    return difficultyId - band.maxDifficultyId;
  }
  return 0;
}

/**
 * Order one board's new benchmarks for one climber.
 *
 * With a grade band: climbs between top V −1 and +1 first, then the rest of
 * the band, then the climbs outside it, nearest first. Inside each of those,
 * the board's own angle first (adjustable boards only), then newest first,
 * then most ascents. Without a band: the board's own angle first, then newest
 * first, then most ascents.
 *
 * A fixed-angle board keeps only the climbs at its own angle. Nothing else is
 * dropped: the grade only ever changes the order.
 */
export function rankNewBenchmarks<Candidate extends NewBenchmarkCandidate>(
  candidates: readonly Candidate[],
  options: RankNewBenchmarksOptions,
): Array<RankedNewBenchmark<Candidate>> {
  const { gradeBand, maxGradeBand, boardAngle, isAngleAdjustable } = options;
  const fitting = isAngleAdjustable ? candidates : candidates.filter((candidate) => candidate.angle === boardAngle);

  const ranked = fitting.map((candidate) => {
    const inGradeRange = inBand(candidate.difficultyId, gradeBand);
    const resolveGradeTier = () => {
      if (gradeBand === null) {
        return 0 as const;
      }
      if (inBand(candidate.difficultyId, maxGradeBand)) {
        return 0 as const;
      }
      if (inGradeRange) {
        return 1 as const;
      }
      return 2 as const;
    };
    const gradeTier = resolveGradeTier();
    const distance = gradeBand === null || gradeTier < 2 ? 0 : distanceFromBand(candidate.difficultyId, gradeBand);
    return {
      candidate,
      inGradeRange,
      gradeTier,
      distance,
      offAngle: candidate.angle === boardAngle ? 0 : 1,
      markedAtMs: Date.parse(candidate.markedAt),
    };
  });

  ranked.sort(
    (left, right) =>
      left.gradeTier - right.gradeTier ||
      compareDistance(left.distance, right.distance) ||
      left.offAngle - right.offAngle ||
      right.markedAtMs - left.markedAtMs ||
      right.candidate.ascents - left.candidate.ascents ||
      left.candidate.climbUuid.localeCompare(right.candidate.climbUuid) ||
      left.candidate.angle - right.candidate.angle,
  );

  return ranked.map(({ candidate, inGradeRange }) => ({ ...candidate, inGradeRange }));
}

// Infinity - Infinity is NaN, which a comparator must never return.
function compareDistance(left: number, right: number): number {
  if (left === right) {
    return 0;
  }
  return left < right ? -1 : 1;
}

/** The parts of a board that decide which benchmarks fit it. */
export type BenchmarkFitBoard = {
  boardType: string;
  layoutId: number;
  sizeId: number;
  setIds: readonly number[];
  angle: number;
  isAngleAdjustable: boolean;
};

/**
 * Boards that get the same new benchmarks share a key, so a climber's two
 * Kilter Originals at 12x12 with the same sets show one shelf: same type,
 * layout, size and hold sets (in any order), and the same angle mode. Every
 * adjustable board shares one mode; a fixed board's mode is its angle, since
 * it only gets climbs at that angle.
 */
export function fitKey(board: BenchmarkFitBoard): string {
  const sets = [...new Set(board.setIds)].sort((left, right) => left - right).join(',');
  const angleMode = board.isAngleAdjustable ? 'adjustable' : `fixed${board.angle}`;
  return [board.boardType, board.layoutId, board.sizeId, sets === '' ? 'all' : sets, angleMode].join(':');
}

/**
 * Whether a shelf has something the climber has not seen. `seenAt` is when
 * they last opened its full list; the shelf stays hidden until a mark newer
 * than that lands. A shelf with no marks is never unseen.
 */
export function isUnseen(newestMarkedAt: string | null, seenAt: string | null): boolean {
  if (newestMarkedAt === null) {
    return false;
  }
  const newestMs = Date.parse(newestMarkedAt);
  if (Number.isNaN(newestMs)) {
    return false;
  }
  if (seenAt === null) {
    return true;
  }
  const seenMs = Date.parse(seenAt);
  return Number.isNaN(seenMs) || newestMs > seenMs;
}

/** The phone's storage key for when a climber last opened a shelf's full list. */
export function newBenchmarksSeenKey(viewerId: string, shelfFitKey: string): string {
  return `newBenchmarksSeen:${viewerId}:${shelfFitKey}`;
}
