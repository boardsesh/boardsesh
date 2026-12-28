import { and, count, eq, exists, gt, isNotNull, isNull, ne, or, sql } from 'drizzle-orm';
import { climbVideoOfferedCondition, climbVideoWatchableCondition } from '@boardsesh/db/queries';
import {
  boardClimbs,
  climbVideoReports as reports,
  hostedBetaVideos as videos,
  sprayWalls,
  userBoards,
  type ClimbVideoReportReasonValue,
} from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { afterCommit, transactionWithAfterCommit, type DbTransaction } from '../../../db/after-commit';
import { captureBackendEvent } from '../../../services/analytics/posthog';
import { ONE_DAY } from '../../../services/hosted-beta/lifecycle';
import { sendVideoNotices } from '../../../services/hosted-beta/notices';
import { lockVideo, waitingReports } from '../../../services/hosted-beta/reports';
import { describeRemoval, hide, tellWorkerNow } from '../../../services/hosted-beta/take-down';
import { logger } from '../../../utils/logger';
import { applyRateLimit, requireAuthenticated, validateInput } from '../shared/helpers';
import { refusal } from './access';
import { AppealClimbVideoSchema, ClimbVideoIdSchema, ReportClimbVideoSchema } from './input';

const REPORTS_A_MINUTE = 5;
const REPORTS_A_DAY = 30;
const REPORTER_LOCK = 0x5245504f;

/** A wrong hide costs a day. Showing one of these to more people can't be undone. */
const HIDES_AT_ONCE: ClimbVideoReportReasonValue[] = ['DID_NOT_AGREE', 'ABUSE', 'CHILD_OR_PRIVATE'];
/** How many videos one climber can hide from everyone before an admin agrees with one of them. */
const MAX_UNCONFIRMED_HIDES = 5;
const REMEMBER_WRONG_HIDES_MS = 30 * ONE_DAY;

/**
 * Whether this report hides the video from everyone. It still goes to the admins
 * when it does not.
 */
async function hidesAtOnce(
  tx: DbTransaction,
  videoId: string,
  reporterId: string,
  reason: ClimbVideoReportReasonValue,
): Promise<boolean> {
  if (!HIDES_AT_ONCE.includes(reason)) {
    return false;
  }
  // An admin has looked at the video for this reason, and left it up.
  const [leftUp] = await tx
    .select({ id: reports.id })
    .from(reports)
    .where(and(eq(reports.videoId, videoId), eq(reports.reason, reason), eq(reports.outcome, 'LEAVE_UP')))
    .limit(1);
  if (leftUp) {
    return false;
  }
  const lately = gt(reports.resolvedAt, new Date(Date.now() - REMEMBER_WRONG_HIDES_MS));
  const [unconfirmed] = await tx
    .select({ reports: count() })
    .from(reports)
    .innerJoin(videos, eq(videos.id, reports.videoId))
    .where(
      and(
        eq(reports.reporterId, reporterId),
        eq(reports.hidVideo, true),
        // The owner of the wall wanted it gone too, whatever an admin answered.
        or(isNull(videos.hiddenReason), ne(videos.hiddenReason, 'WALL_OWNER')),
        or(isNull(reports.outcome), and(eq(reports.outcome, 'LEAVE_UP'), lately)),
      ),
    );
  return unconfirmed.reports < MAX_UNCONFIRMED_HIDES;
}

/** Whether this climber owns the spray wall that the video's climb is on. */
async function ownsWall(tx: DbTransaction, climbUuid: string, userId: string): Promise<boolean> {
  const [wall] = await tx
    .select({ id: sprayWalls.id })
    .from(boardClimbs)
    .innerJoin(sprayWalls, eq(sprayWalls.layoutId, boardClimbs.layoutId))
    .innerJoin(userBoards, eq(userBoards.uuid, sprayWalls.boardUuid))
    .where(
      and(
        eq(boardClimbs.uuid, climbUuid),
        eq(boardClimbs.boardType, 'spray'),
        eq(userBoards.ownerId, userId),
        isNull(userBoards.deletedAt),
        isNull(sprayWalls.deletedAt),
      ),
    )
    .limit(1);
  return wall !== undefined;
}

// None of these asks for the switches. A report, an appeal and the say over one's
// own wall have to work also when posting and watching are off.
export const climbVideoReportMutations = {
  reportClimbVideo: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, REPORTS_A_MINUTE, 'climb-video-report');
    await applyRateLimit(ctx, REPORTS_A_DAY, 'climb-video-report', { windowMs: ONE_DAY });
    const { id, reason, note } = validateInput(ReportClimbVideoSchema, args);
    const reporterId = ctx.userId!;
    const isHidden = await transactionWithAfterCommit(async (tx) => {
      // One at a time per climber, or two at once would both count the same room.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(${REPORTER_LOCK}, hashtext(${reporterId}))`);
      const video = await lockVideo(tx, id, reporterId);
      // Before anything else: by now the video is out of their sight, and a repeat
      // must not say what became of it.
      const [earlier] = await tx
        .select({ id: reports.id })
        .from(reports)
        .where(and(eq(reports.videoId, id), eq(reports.reporterId, reporterId)));
      if (earlier) {
        return false;
      }
      if (video?.userId === reporterId) {
        throw refusal('CLIMB_VIDEO_OWN');
      }
      const [watchable] = await tx
        .select({ id: videos.id })
        .from(videos)
        // Also one that waits for their yes. It is on nobody's screen, but an admin has to know.
        .where(
          and(eq(videos.id, id), or(climbVideoWatchableCondition(reporterId), climbVideoOfferedCondition(reporterId))),
        );
      // One answer for a video that is private, hidden, gone or never was.
      if (!video?.userId || !watchable) {
        throw refusal('CLIMB_VIDEO_UNAVAILABLE');
      }
      const now = new Date();
      const hidVideo = await hidesAtOnce(tx, id, reporterId, reason);
      await tx.insert(reports).values({ videoId: id, reporterId, reason, note, hidVideo, createdAt: now });
      await tx
        .update(videos)
        .set({
          reviewSince: video.reviewSince ?? now,
          reviewRevision: video.reviewRevision + 1,
          ...(hidVideo && { ...hide(video, now), hiddenReason: reason }),
        })
        .where(eq(videos.id, id));
      // Not about one that waits for this friend's yes: it would say who reported it.
      if (hidVideo && !video.awaitingSince) {
        await sendVideoNotices(tx, video, [
          { recipientId: video.userId, type: 'climb_video_hidden', removedReason: 'CHECKING' },
        ]);
      }
      // Without the reporter. The climber is in it because the reports go with the video.
      logger.info('[HostedBeta] Video reported', { videoId: id, climberId: video.userId, reason, hidVideo });
      afterCommit(tx, () => captureBackendEvent('Climb Video Reported', { properties: { reason, hidVideo } }));
      return hidVideo;
    });
    if (isHidden) {
      await tellWorkerNow(id);
    }
    return true;
  },

  appealClimbVideo: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 10, 'climb-video-appeal');
    const { id, note } = validateInput(AppealClimbVideoSchema, args);
    return db.transaction(async (tx) => {
      const [video] = await tx
        .select()
        .from(videos)
        .where(and(eq(videos.id, id), eq(videos.userId, ctx.userId!), isNotNull(videos.postedAt)))
        .for('update');
      if (!video) {
        throw refusal('CLIMB_VIDEO_UNAVAILABLE');
      }
      const { appeal } = describeRemoval(video);
      if (appeal === 'WAITING') {
        return true;
      }
      if (appeal !== 'AVAILABLE') {
        throw refusal('CLIMB_VIDEO_APPEAL_CLOSED');
      }
      const now = new Date();
      await tx
        .update(videos)
        .set({
          appealedAt: now,
          appealNote: note,
          reviewSince: video.reviewSince ?? now,
          reviewRevision: video.reviewRevision + 1,
        })
        .where(eq(videos.id, id));
      return true;
    });
  },

  removeClimbVideoFromWall: async (_: unknown, args: { id: string }, ctx: ConnectionContext): Promise<boolean> => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'climb-video-off-wall');
    const id = validateInput(ClimbVideoIdSchema, args.id);
    await transactionWithAfterCommit(async (tx) => {
      const video = await lockVideo(tx, id, ctx.userId!);
      // The same answer whether the video is up, hidden or taken down. Which of these
      // it is stays with its climber, and off the wall is what was asked for.
      const isOnTheirWall =
        video?.boardName === 'spray' && video.postedAt && (await ownsWall(tx, video.climbUuid, ctx.userId!));
      // One that waits for a friend's yes isn't on the wall yet, and nobody there knows of it.
      if (!video?.userId || video.awaitingSince || !isOnTheirWall) {
        throw refusal('CLIMB_VIDEO_UNAVAILABLE');
      }
      if (video.userId === ctx.userId) {
        throw refusal('CLIMB_VIDEO_OWN');
      }
      if (video.hiddenReason === 'WALL_OWNER') {
        return;
      }
      const now = new Date();
      const isStillReported = exists(
        tx
          .select({ one: sql`1` })
          .from(reports)
          .where(waitingReports(id)),
      );
      await tx
        .update(videos)
        .set({
          ...hide(video, now),
          // Not the day we took it down. That can be long ago while an appeal waited,
          // and then the files would go before its climber hears of this.
          takenDownAt: now,
          hiddenReason: 'WALL_OWNER',
          // No answer to an appeal can put it back on their wall. Admins still see
          // what was reported, because it can say something about the climber.
          appealedAt: null,
          appealNote: null,
          appealClosedAt: null,
          reviewSince: sql`CASE WHEN ${isStillReported} THEN ${videos.reviewSince} END`,
          reviewRevision: video.reviewRevision + 1,
        })
        .where(eq(videos.id, id));
      await sendVideoNotices(tx, video, [
        { recipientId: video.userId, type: 'climb_video_taken_down', removedReason: 'WALL_OWNER' },
      ]);
      if (!video.takenDownAt) {
        afterCommit(tx, () => captureBackendEvent('Climb Video Taken Down', { properties: { reason: 'WALL_OWNER' } }));
      }
    });
    await tellWorkerNow(id);
    return true;
  },
};
