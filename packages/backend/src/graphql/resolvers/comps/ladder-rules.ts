import { and, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { parseSetIds } from '@boardsesh/board-config';
import * as dbSchema from '@boardsesh/db/schema';
import { playlistBoardScopeConditions } from '@boardsesh/db/queries';
import { isBoardAngleSupported } from '../../../validation/schemas';
import { playlistClimbVisibilityConditions } from '../playlists/helpers/playlist-climb-visibility';
import { compBadInput, type CompExecutor } from './access';
import type { CompBoard } from './view-common';

/**
 * The board rules a ladder follows: which angles a category may use, which
 * climbs may go on a rung, and the grade label a rung starts with.
 */

/** A category's angle must be one the comp's board can be set to. */
export function assertAngleFitsBoard(board: CompBoard, angle: number): void {
  if (!isBoardAngleSupported(board.boardType, angle)) {
    throw compBadInput("This board doesn't go to that angle.");
  }
  if (!board.isAngleAdjustable && angle !== board.angle) {
    throw compBadInput(`This board is fixed at ${board.angle}°.`);
  }
}

/**
 * Conditions on `board_climbs` for a climb that may go on this comp's ladder:
 * the board's type, layout, size and hold sets (the rule playlists use for
 * "fits the active board"), and one the caller may read (no one else's draft,
 * no private spray wall's climb, nothing withdrawn).
 */
export function climbFitsCompBoardConditions(board: CompBoard, viewerId: string): SQL[] {
  return [
    eq(dbSchema.boardClimbs.boardType, board.boardType),
    ...playlistBoardScopeConditions({
      boardName: board.boardType,
      layoutId: board.layoutId,
      sizeId: board.sizeId,
      setIds: parseSetIds(board.setIds),
    }),
    ...playlistClimbVisibilityConditions(viewerId),
  ];
}

/**
 * The grade each climb has at this angle on this board type: the consensus
 * difficulty from `board_climb_stats`, rounded, named by
 * `board_difficulty_grades` (the same reading as the board feed's grade). A
 * climb with no stats at the angle is missing from the map; the host can type
 * its label.
 */
export async function loadGradeLabels(
  executor: CompExecutor,
  boardType: string,
  climbUuids: string[],
  angle: number,
): Promise<Map<string, string>> {
  if (climbUuids.length === 0) {
    return new Map();
  }
  const rows = await executor
    .select({
      climbUuid: dbSchema.boardClimbStats.climbUuid,
      gradeLabel: dbSchema.boardDifficultyGrades.boulderName,
    })
    .from(dbSchema.boardClimbStats)
    .innerJoin(
      dbSchema.boardDifficultyGrades,
      and(
        eq(dbSchema.boardDifficultyGrades.boardType, dbSchema.boardClimbStats.boardType),
        eq(dbSchema.boardDifficultyGrades.difficulty, sql`ROUND(${dbSchema.boardClimbStats.displayDifficulty})`),
      ),
    )
    .where(
      and(
        eq(dbSchema.boardClimbStats.boardType, boardType),
        eq(dbSchema.boardClimbStats.angle, angle),
        inArray(dbSchema.boardClimbStats.climbUuid, climbUuids),
      ),
    );
  const labels = new Map<string, string>();
  for (const row of rows) {
    if (row.gradeLabel) {
      labels.set(row.climbUuid, row.gradeLabel);
    }
  }
  return labels;
}
