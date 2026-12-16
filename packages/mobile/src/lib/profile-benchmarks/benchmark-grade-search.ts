// What a tap on a benchmark grade row opens: the Climbs tab on the setup's
// board and angle, showing that grade's benchmarks the climber has not sent.
// Pure, so the board pick and the filters are tested apart from navigation.
import { normaliseSetIds } from '@boardsesh/board-config';
import { DEFAULT_CLIMB_FILTER_STATE } from '@boardsesh/climb-filters';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ClimbSearchIntent } from '../climb-search-intent';
import type { BenchmarkGradeItem, BenchmarkWall } from './benchmark-model';
import type { BenchmarkSetupRequest } from './use-profile-benchmarks';

function sameWall(board: UserBoard, wall: BenchmarkWall): boolean {
  return board.sizeId === wall.sizeId && normaliseSetIds(board.setIds) === normaliseSetIds(wall.setIds.join(','));
}

/**
 * The climber's board to search the setup's benchmarks on, set to the setup's angle, or null when
 * they have none. A board counts when its board type and layout match and it can stand at the
 * setup's angle (a fixed-angle wall only at its own). The active board wins, since the climber is
 * on it; then the wall the list was fitted to, then the first in the climber's list.
 */
export function boardForBenchmarkSetup(
  boards: readonly UserBoard[],
  activeBoard: UserBoard | null,
  setup: BenchmarkSetupRequest,
  wall: BenchmarkWall | null,
): UserBoard | null {
  const fits = (board: UserBoard) =>
    board.boardType === setup.boardType &&
    board.layoutId === setup.layoutId &&
    (board.isAngleAdjustable !== false || board.angle === setup.angle);
  const candidates = boards.filter(fits);
  const board =
    (activeBoard && fits(activeBoard) ? activeBoard : undefined) ??
    (wall ? candidates.find((candidate) => sameWall(candidate, wall)) : undefined) ??
    candidates[0];
  if (!board) {
    return null;
  }
  return board.angle === setup.angle ? board : { ...board, angle: setup.angle };
}

/**
 * The search for one grade row: benchmarks only, the row's grade range ("V0" is 4a to 4c), and the
 * climber's sends hidden. The rest of the search starts from the defaults, so a filter left over
 * from the last search cannot hide climbs the row counts.
 */
export function benchmarkGradeSearchIntent(
  setup: BenchmarkSetupRequest,
  row: Pick<BenchmarkGradeItem, 'difficulty' | 'maxDifficulty'>,
): ClimbSearchIntent {
  return {
    boardType: setup.boardType,
    layoutId: setup.layoutId,
    filters: {
      ...DEFAULT_CLIMB_FILTER_STATE,
      minGrade: row.difficulty,
      maxGrade: row.maxDifficulty,
      hideCompleted: true,
    },
    boardFilters: { onlyBenchmarks: true },
  };
}
