import { sql } from 'drizzle-orm';
import type { ActiveBoardFields, PlaylistViewSource } from '../playlists/helpers/playlist-view';
import { smartRowsViewSource, type ClimbLaterPlaylistType } from '../playlists/helpers/smart-list-view';
import { climbLaterListSql, climbLaterOrder, likedClimbsListSql } from './saved-climbs';

/**
 * The CLIMB_LATER smart list, and LIKED_CLIMBS, its name in apps from before it
 * was renamed: a climber's favourites, newest first, each keeping the angle it was
 * saved at. They differ only in the uuid of a climb saved through a duplicate
 * (`likedClimbsListSql`). `userId` is the climber and the viewer both: callers answer anybody
 * else with an empty list before this.
 */
export function climbLaterViewSource(
  type: ClimbLaterPlaylistType,
  userId: string,
  input: ActiveBoardFields & { boardName?: string },
): PlaylistViewSource {
  const listSql = type === 'LIKED_CLIMBS' ? likedClimbsListSql : climbLaterListSql;
  const rows = sql`
    SELECT entries.climb_uuid, entries.board_type, entries.angle,
      ROW_NUMBER() OVER (ORDER BY ${climbLaterOrder('entries')}) AS natural_rank
    FROM (${listSql(userId, input.boardName)}) entries`;
  return smartRowsViewSource(rows, input, userId, { keepsAngle: true });
}
