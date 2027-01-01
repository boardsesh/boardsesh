import { sql, type SQL } from 'drizzle-orm';
import { climbVideoReports } from '../schema/app/climb-video-reports';
import { hostedBetaVideos as videos } from '../schema/app/hosted-beta-videos';
import { climbVideoAudienceCondition } from './climb-video-logs';
import { sprayClimbVisibilityCondition } from './climbs/spray-visibility';
import { unavailableCatalogClimbCondition } from './climbs/withdrawn-catalog-climbs';
import { notBlockedCondition, ownedOrPublicClimbCondition } from './privacy';

type ViewerId = string | null | undefined;

// Only an unset switch permits older clients to post without confirmation. A typo
// keeps the earlier read rules and requires the notice, even for a blank value.
let reportedInvalidMode = false;
function publicBetaMode() {
  const mode = process.env.BOARDSESH_PUBLIC_BETA;
  if (mode === undefined || mode === 'notice' || mode === 'public') {
    return mode;
  }
  if (!reportedInvalidMode) {
    console.error('Invalid BOARDSESH_PUBLIC_BETA. Using notice mode.');
    reportedInvalidMode = true;
  }
  return 'notice';
}

export const publicBetaEnabled = () => publicBetaMode() === 'public';
export const publicBetaNotice = () => publicBetaMode() !== undefined;

const isOwn = (viewerId: ViewerId) => sql`COALESCE(${videos.userId} = ${viewerId ?? null}, false)`;

// For good, whatever an admin decided. They were told that they won't see it again.
const reportedBy = (viewerId: ViewerId) => sql`EXISTS (SELECT 1 FROM ${climbVideoReports} own_report
  WHERE own_report.video_id = ${videos.id} AND own_report.reporter_id = ${viewerId ?? null})`;

const climb = {
  boardType: sql`video_climb.board_type`,
  layoutId: sql`video_climb.layout_id`,
  isDraft: sql`video_climb.is_draft`,
  isListed: sql`video_climb.is_listed`,
  userId: sql`video_climb.user_id`,
};

// A failed video can still have files for a while, and without its size nobody
// knows which files there are.
const isPostedWithFiles = sql`(${videos.userId} IS NOT NULL AND ${videos.postedAt} IS NOT NULL
  AND ${videos.status} = 'READY' AND ${videos.failureReason} IS NULL
  AND ${videos.generation} IS NOT NULL AND ${videos.width} IS NOT NULL AND ${videos.height} IS NOT NULL)`;

// No viewer for the climb: whoever set an unlisted climb gets no exception.
const isOnOpenClimb = () => sql`(${ownedOrPublicClimbCondition(climb, null)} AND video_climb.is_hidden IS NOT TRUE
  AND NOT ${unavailableCatalogClimbCondition(sql`video_climb.`)})`;

/** The climb of the video is there, this viewer may see the wall it is on, and `also` holds. */
const onClimbSeenBy = (viewerId: ViewerId, also: SQL) => sql`EXISTS (SELECT 1 FROM board_climbs video_climb
  WHERE video_climb.uuid = ${videos.climbUuid} AND video_climb.board_type = ${videos.boardName}
    AND ${sprayClimbVisibilityCondition(climb, viewerId)} AND ${also})`;

/**
 * This viewer may watch this video. The one rule behind every list and every
 * playback link of climb videos.
 *
 * | The video | Who may watch |
 * |---|---|
 * | on a climb that is published, listed and not hidden | everyone after the public posting rollout, subject to blocks and moderation |
 * | on a private spray wall | also has to be able to see the wall, its own climber too |
 * | hidden or taken down, or on a climb that is a draft, unlisted, hidden or withdrawn | its climber |
 * | reported by this viewer | not this viewer |
 * | filmed of a friend who didn't say yes yet | whoever filmed it, and the friend by `climbVideoOfferedCondition` |
 * | a clip from the pilot (no `posted_at`), or its account is gone | nobody |
 *
 * The shared privacy rules let everybody see what has no owner, so this one asks
 * for an owner itself.
 *
 * For a query on `hosted_beta_videos`. Use it in a WHERE, or in a select that
 * joins: Drizzle leaves the table name off the columns of a plain select.
 */
export function climbVideoWatchableCondition(viewerId: ViewerId): SQL<boolean> {
  const audience = publicBetaEnabled()
    ? notBlockedCondition(videos.userId, viewerId)
    : climbVideoAudienceCondition(viewerId);
  const isOpenToOthers = sql`(${videos.awaitingSince} IS NULL AND ${videos.hiddenAt} IS NULL
    AND NOT ${reportedBy(viewerId)} AND ${audience} AND ${isOnOpenClimb()})`;
  return sql<boolean>`(${isPostedWithFiles}
    AND ${onClimbSeenBy(viewerId, sql`(${isOwn(viewerId)} OR ${isOpenToOthers})`)})`;
}

/**
 * Somebody filmed this viewer, and the video waits for their yes. They may watch it to
 * decide, and nothing else: it is on no list, and has no likes or comments yet. So use this
 * only where somebody asks for one video by its id, or for what waits for them. Never put
 * it in `climbVideoWatchableCondition`.
 *
 * They don't have to follow each other any more, but a block ends it. For the same
 * queries as `climbVideoWatchableCondition`.
 */
export function climbVideoOfferedCondition(viewerId: ViewerId): SQL<boolean> {
  if (!viewerId) {
    return sql<boolean>`false`;
  }
  return sql<boolean>`(${isPostedWithFiles} AND ${videos.awaitingSince} IS NOT NULL
    AND COALESCE(${videos.forUserId} = ${viewerId}, false) AND ${videos.hiddenAt} IS NULL
    AND NOT ${reportedBy(viewerId)} AND ${notBlockedCondition(videos.userId, viewerId)}
    AND ${onClimbSeenBy(viewerId, isOnOpenClimb())})`;
}

/**
 * What a list shows this viewer: what they may watch, and everything they posted
 * themselves. That is also how they find a video that failed, was taken down or is
 * on a wall they no longer see, to delete it.
 */
export function climbVideoListedCondition(viewerId: ViewerId): SQL<boolean> {
  return sql<boolean>`((${isOwn(viewerId)} AND ${videos.postedAt} IS NOT NULL) OR ${climbVideoWatchableCondition(viewerId)})`;
}
