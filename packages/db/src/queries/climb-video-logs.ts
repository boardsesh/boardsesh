import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { hostedBetaVideos as videos } from '../schema/app/hosted-beta-videos';
import { boardseshTicks } from '../schema/app/ascents';
import { anonymousOnBoardCondition, contentVisibilityCondition } from './privacy';

type ViewerId = string | null | undefined;
/** `boardsesh_ticks`, or an alias of it. */
type LogColumns = { uuid: SQLWrapper; userId: SQLWrapper; boardType: SQLWrapper; climbUuid: SQLWrapper };

/**
 * This log is the one that the video is on. `tick_uuid` alone never says so: the phone
 * can name a log that it hasn't sent yet, and that uuid can turn out to be somebody else's.
 *
 * For a query on `hosted_beta_videos` with the logs in it. Like every condition in this
 * file it needs the names of the tables, and Drizzle leaves those off the columns that a
 * plain select returns. In a WHERE, or in a select with a join, they are there.
 */
export function climbVideoOnLogCondition(logs: LogColumns = boardseshTicks): SQL<boolean> {
  return sql<boolean>`(${logs.uuid} = ${videos.tickUuid} AND ${logs.userId} = ${videos.userId})`;
}

/**
 * The wall that a log on a Spraywall belongs to, as an id in `user_boards`. Null when the
 * climb or the wall is gone, which counts as somebody else's wall.
 */
const wallOfLog = (logs: LogColumns) => sql`(SELECT log_wall_board.id FROM board_climbs log_climb
    JOIN spray_walls log_wall ON log_wall.layout_id = log_climb.layout_id
    JOIN user_boards log_wall_board ON log_wall_board.uuid = log_wall.board_uuid
  WHERE log_climb.board_type = 'spray' AND log_climb.uuid = ${logs.climbUuid} LIMIT 1)`;

/** A video names its author. It must never identify a climber whose log is anonymous on this wall. */
export function videoLogAttributionCondition(viewerId: ViewerId, logs: LogColumns): SQL<boolean> {
  return sql<boolean>`(${logs.boardType} <> 'spray'
    OR NOT ${anonymousOnBoardCondition(logs.userId, wallOfLog(logs), viewerId)})`;
}

/**
 * This viewer sees the video and this log as one: it is on the log, and the log says who
 * climbed it. A climber who stays anonymous on walls of others has a made-up name on
 * their logs there (`climbLogs`), and joining the two would tell who it is. For the
 * climber themselves it is always true.
 *
 * It says nothing about whether the viewer may read the log or watch the video. For the
 * same queries as `climbVideoOnLogCondition`.
 */
export function climbVideoLogCondition(viewerId: ViewerId, logs: LogColumns = boardseshTicks): SQL<boolean> {
  return sql<boolean>`(${climbVideoOnLogCondition(logs)} AND ${videoLogAttributionCondition(viewerId, logs)})`;
}

/**
 * During rollout and rollback only, the audience of the video lets this viewer in. Use
 * `climbVideoWatchableCondition` for who may watch.
 *
 * | The video | Its audience |
 * |---|---|
 * | on a log | that of the log, also when the climber goes unnamed on it |
 * | names a log that isn't there | its climber alone, until the log comes or the sweep lets go of it |
 * | on no log | its own (`beta` in `content_privacy`, by the id of the video), else the climber's default |
 *
 * So there is one setting for the two, and nothing to keep the same. For a query on
 * `hosted_beta_videos`. The climber passes by `climbVideoWatchableCondition` itself.
 */
export function climbVideoAudienceCondition(viewerId: ViewerId): SQL<boolean> {
  const entityType = sql`(CASE WHEN ${videos.tickUuid} IS NULL THEN 'beta' ELSE 'tick' END)`;
  const entityId = sql`COALESCE(${videos.tickUuid}, ${videos.id}::text)`;
  const log = {
    uuid: sql`video_log.uuid`,
    userId: sql`video_log.user_id`,
    boardType: sql`video_log.board_type`,
    climbUuid: sql`video_log.climb_uuid`,
  };
  return sql<boolean>`((${videos.tickUuid} IS NULL
      OR EXISTS (SELECT 1 FROM boardsesh_ticks video_log WHERE ${climbVideoOnLogCondition(log)}))
    AND ${contentVisibilityCondition(entityType, entityId, videos.userId, viewerId)})`;
}
