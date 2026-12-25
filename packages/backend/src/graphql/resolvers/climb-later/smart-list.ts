import { sql } from 'drizzle-orm';
import type { ActiveBoardFields, PlaylistViewSource } from '../playlists/helpers/playlist-view';
import { smartRowsViewSource } from '../playlists/helpers/smart-list-view';
import { climbLaterOrder, openClimbLaterSql } from './open-list';

/**
 * The CLIMB_LATER smart list: a climber's open Climb later rows, newest save
 * first, each keeping the angle it was saved at. `userId` is the climber and the
 * viewer both: callers answer anybody else with an empty list before this.
 */
export function climbLaterViewSource(
  userId: string,
  input: ActiveBoardFields & { boardName?: string },
): PlaylistViewSource {
  const rows = sql`
    SELECT entries.climb_uuid, entries.board_type, entries.angle,
      ROW_NUMBER() OVER (ORDER BY ${climbLaterOrder('entries')}) AS natural_rank
    FROM (${openClimbLaterSql(userId, input.boardName)}) entries`;
  return smartRowsViewSource(rows, input, userId, { keepsAngle: true });
}
