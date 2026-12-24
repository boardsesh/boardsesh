import { and, desc, eq, sql, type SQL } from 'drizzle-orm';
import { climbVideoListedCondition, climbVideoWatchableCondition, getGradeLabel } from '@boardsesh/db/queries';
import { boardClimbs, boardClimbStats, hostedBetaVideos as videos, userProfiles, users } from '@boardsesh/db/schema';
import type { ClimbVideo } from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { openableClimbCondition } from '../../../services/hosted-beta/admission';
import { signPlayback } from '../../../services/hosted-beta/playback-links';
import { consensusDifficultyExpr } from '../shared/sql-expressions';

type Page = { limit: number; offset?: number };

function readRows(viewerId: string | null, scope: SQL | undefined, { limit, offset = 0 }: Page) {
  return (
    db
      .select({
        video: videos,
        isWatchable: climbVideoWatchableCondition(viewerId),
        climbName: boardClimbs.name,
        difficulty: consensusDifficultyExpr,
        climber: {
          id: users.id,
          name: users.name,
          image: users.image,
          displayName: userProfiles.displayName,
          avatarUrl: userProfiles.avatarUrl,
        },
      })
      .from(videos)
      .innerJoin(users, eq(users.id, videos.userId))
      .leftJoin(userProfiles, eq(userProfiles.userId, videos.userId))
      // Only somebody's own video can be on a climb they may not open. Then the
      // name and the grade stay out.
      .leftJoin(
        boardClimbs,
        and(
          eq(boardClimbs.uuid, videos.climbUuid),
          eq(boardClimbs.boardType, videos.boardName),
          openableClimbCondition(viewerId),
        ),
      )
      .leftJoin(
        boardClimbStats,
        and(
          eq(boardClimbStats.climbUuid, boardClimbs.uuid),
          eq(boardClimbStats.boardType, boardClimbs.boardType),
          eq(boardClimbStats.angle, videos.angle),
        ),
      )
      .where(and(scope, climbVideoListedCondition(viewerId)))
      // Whatever is not ready is the viewer's own. The id makes the order total, so
      // pages neither repeat nor skip two videos posted in the same moment.
      .orderBy(sql`${videos.status} = 'READY'`, desc(videos.postedAt), desc(videos.id))
      .limit(limit)
      .offset(offset)
  );
}

/** The videos in `scope` that this viewer may know about, in one query and without the Worker. */
export async function listVideos(viewerId: string | null, scope: SQL | undefined, page: Page): Promise<ClimbVideo[]> {
  const rows = await readRows(viewerId, scope, page);
  return rows.map(({ video, isWatchable, climbName, difficulty, climber }) => ({
    id: video.id,
    boardName: video.boardName,
    climbUuid: video.climbUuid,
    climbName,
    difficulty: getGradeLabel(difficulty, video.boardName) || null,
    angle: video.angle,
    isMirror: video.isMirror,
    state: video.status,
    failure: video.status === 'FAILED' ? video.failureReason : null,
    isMine: climber.id === viewerId,
    climber: {
      id: climber.id,
      displayName: climber.displayName || climber.name || null,
      avatarUrl: climber.avatarUrl || climber.image || null,
    },
    postedAt: (video.postedAt ?? video.createdAt).toISOString(),
    durationMs: video.durationMs,
    width: video.width,
    height: video.height,
    hasAudio: video.hasAudio,
    posterUrl: isWatchable ? signPlayback(video).smallPosterUrl : null,
  }));
}
