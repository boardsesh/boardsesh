import { sql, type SQL } from 'drizzle-orm';
import { climbVideoReports } from '../schema/app/climb-video-reports';
import { hostedBetaVideos as videos } from '../schema/app/hosted-beta-videos';
import { sprayClimbVisibilityCondition } from './climbs/spray-visibility';
import { unavailableCatalogClimbCondition } from './climbs/withdrawn-catalog-climbs';
import { contentVisibilityCondition, ownedOrPublicClimbCondition } from './privacy';

type ViewerId = string | null | undefined;

const isOwn = (viewerId: ViewerId) => sql`COALESCE(${videos.userId} = ${viewerId ?? null}, false)`;

// For good, whatever an admin decided. They were told that they won't see it again.
const reportedBy = (viewerId: ViewerId) => sql`EXISTS (SELECT 1 FROM ${climbVideoReports} own_report
  WHERE own_report.video_id = ${videos.id} AND own_report.reporter_id = ${viewerId ?? null})`;

/**
 * This viewer may watch this video. The one rule behind every list and every
 * playback link of climb videos.
 *
 * | The video | Who may watch |
 * |---|---|
 * | on a climb that is published, listed and not hidden | whoever may see the climber's activity |
 * | on a private spray wall | also has to be able to see the wall, its own climber too |
 * | hidden or taken down, or on a climb that is a draft, unlisted, hidden or withdrawn | its climber |
 * | reported by this viewer | not this viewer |
 * | a clip from the pilot (no `posted_at`), or its account is gone | nobody |
 *
 * The shared privacy rules let everybody see what has no owner, so this one asks
 * for an owner itself. `beta` in `content_privacy` is keyed by the video's id here.
 * No client can write such a row yet (docs/operations/hosted-beta.md).
 *
 * For a query on `hosted_beta_videos`. Use it in a WHERE, or in a select that
 * joins: Drizzle leaves the table name off the columns of a plain select.
 */
export function climbVideoWatchableCondition(viewerId: ViewerId): SQL<boolean> {
  const climb = {
    boardType: sql`video_climb.board_type`,
    layoutId: sql`video_climb.layout_id`,
    isDraft: sql`video_climb.is_draft`,
    isListed: sql`video_climb.is_listed`,
    userId: sql`video_climb.user_id`,
  };
  // A failed video can still have files for a while, and without its size nobody
  // knows which files there are.
  const hasFiles = sql`(${videos.status} = 'READY' AND ${videos.failureReason} IS NULL
    AND ${videos.generation} IS NOT NULL AND ${videos.width} IS NOT NULL AND ${videos.height} IS NOT NULL)`;
  // No viewer for the climb: whoever set an unlisted climb gets no exception.
  const isOpenToOthers = sql`(${videos.hiddenAt} IS NULL AND NOT ${reportedBy(viewerId)}
    AND ${contentVisibilityCondition('beta', sql`${videos.id}::text`, videos.userId, viewerId)}
    AND ${ownedOrPublicClimbCondition(climb, null)} AND video_climb.is_hidden IS NOT TRUE
    AND NOT ${unavailableCatalogClimbCondition(sql`video_climb.`)})`;
  return sql<boolean>`(${videos.userId} IS NOT NULL AND ${videos.postedAt} IS NOT NULL AND ${hasFiles}
    AND EXISTS (SELECT 1 FROM board_climbs video_climb
      WHERE video_climb.uuid = ${videos.climbUuid} AND video_climb.board_type = ${videos.boardName}
        AND ${sprayClimbVisibilityCondition(climb, viewerId)}
        AND (${isOwn(viewerId)} OR ${isOpenToOthers})))`;
}

/**
 * What a list shows this viewer: what they may watch, and everything they posted
 * themselves. That is also how they find a video that failed, was taken down or is
 * on a wall they no longer see, to delete it.
 */
export function climbVideoListedCondition(viewerId: ViewerId): SQL<boolean> {
  return sql<boolean>`((${isOwn(viewerId)} AND ${videos.postedAt} IS NOT NULL) OR ${climbVideoWatchableCondition(viewerId)})`;
}
