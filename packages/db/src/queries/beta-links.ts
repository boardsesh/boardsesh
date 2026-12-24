import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { boardBetaLinks } from '../schema/index';

/**
 * The climb has at least one beta link that somebody could watch: listed, or
 * without a word about that. For the "With beta videos" filter.
 */
export function hasBetaVideoCondition(boardName: string, climbUuid: SQLWrapper): SQL {
  return sql`EXISTS (
      SELECT 1
      FROM ${boardBetaLinks} bl
      WHERE bl.board_type = ${boardName}
        AND bl.climb_uuid = ${climbUuid}
        AND bl.is_listed IS NOT FALSE
    )`;
}
