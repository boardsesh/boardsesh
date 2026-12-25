import { sql } from 'drizzle-orm';
import type { ActiveBoardFields, PlaylistViewSource } from '../playlists/helpers/playlist-view';
import { smartRowsViewSource } from '../playlists/helpers/smart-list-view';
import { climbLaterListSql, climbLaterOrder } from './saved-climbs';

/**
 * The CLIMB_LATER smart list, and LIKED_CLIMBS, its name in apps from before it
 * was renamed: a climber's favourites, newest first, each keeping the angle it was
 * saved at. `userId` is the climber and the viewer both: callers answer anybody
 * else with an empty list before this.
 */
export function climbLaterViewSource(
  userId: string,
  input: ActiveBoardFields & { boardName?: string },
): PlaylistViewSource {
  const rows = sql`
    SELECT entries.climb_uuid, entries.board_type, entries.angle,
      ROW_NUMBER() OVER (ORDER BY ${climbLaterOrder('entries')}) AS natural_rank
    FROM (${climbLaterListSql(userId, input.boardName)}) entries`;
  return smartRowsViewSource(rows, input, userId, { keepsAngle: true });
}
