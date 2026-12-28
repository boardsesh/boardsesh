import { and, asc, count, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import { z } from 'zod';
import {
  CLIMB_VIDEO_REPORT_REASONS,
  climbVideoPostingStops as stops,
  climbVideoReports as reports,
  hostedBetaVideos as videos,
  userProfiles,
  users,
  type HostedBetaRow,
} from '@boardsesh/db/schema';
import type { ConnectionContext } from '@boardsesh/shared-schema';
import type {
  ClimbVideoPostingStop,
  ClimbVideoReport,
  ClimbVideoReviewItem,
  ClimbVideoReviewPage,
} from '@boardsesh/shared-schema/generated';
import { db } from '../../../db/client';
import { afterCommit, transactionWithAfterCommit } from '../../../db/after-commit';
import { captureBackendEvent } from '../../../services/analytics/posthog';
import { onVideo } from '../../../services/hosted-beta/log-thread';
import { sendVideoNotices } from '../../../services/hosted-beta/notices';
import { canSignPlayback, signPlayback } from '../../../services/hosted-beta/playback-links';
import { lockVideo, tellReporters } from '../../../services/hosted-beta/reports';
import { endReportedWait } from '../../../services/hosted-beta/waiting-videos';
import { bringBack, describeRemoval, hide, tellWorkerNow } from '../../../services/hosted-beta/take-down';
import { totalsForAdmins } from '../../../services/hosted-beta/thread-totals';
import { logger } from '../../../utils/logger';
import { applyRateLimit, validateInput } from '../shared/helpers';
import { placeKey } from '../shared/social-places';
import { requireAdmin } from '../social/roles';
import { refusal } from './access';
import { ClimbVideoIdSchema, ReportReasonSchema } from './input';
import { boardsOnVideos } from './boards';
import { accountFields, describeClimber, describeVideo, othersOnVideos, selectVideos } from './list';

const PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 50;
const MAX_REPORTS_SHOWN = 50;

const CursorSchema = z.tuple([z.iso.datetime(), z.uuid()]);
const writeCursor = ({ reviewSince, id }: HostedBetaRow) =>
  Buffer.from([reviewSince!.toISOString(), id].join(' ')).toString('base64url');
const readCursor = (cursor: string) =>
  validateInput(CursorSchema, Buffer.from(cursor, 'base64url').toString().split(' '), 'cursor');

/** The reports of these videos: the ones that wait first, then the newest, so many of each. */
async function readReports(videoIds: string[]) {
  const ranked = db
    .select({
      id: reports.id,
      place: sql<number>`row_number() OVER (PARTITION BY ${reports.videoId}
        ORDER BY ${reports.resolvedAt} IS NULL DESC, ${reports.createdAt} DESC, ${reports.id} DESC)`.as('place'),
      waiting: sql<number>`(count(*) FILTER (WHERE ${reports.resolvedAt} IS NULL)
        OVER (PARTITION BY ${reports.videoId}))::int`.as('waiting'),
    })
    .from(reports)
    .where(inArray(reports.videoId, videoIds))
    .as('ranked');
  return db
    .select({ report: reports, waiting: ranked.waiting, reporter: accountFields })
    .from(ranked)
    .innerJoin(reports, eq(reports.id, ranked.id))
    .leftJoin(users, eq(users.id, reports.reporterId))
    .leftJoin(userProfiles, eq(userProfiles.userId, users.id))
    .where(sql`${ranked.place} <= ${MAX_REPORTS_SHOWN}`)
    .orderBy(asc(ranked.place));
}

type ReportRow = Awaited<ReturnType<typeof readReports>>[number];

const describeReport = ({ report, reporter }: ReportRow): ClimbVideoReport => ({
  id: String(report.id),
  reason: report.reason,
  note: report.note,
  reporter: reporter?.id ? describeClimber({ ...reporter, id: reporter.id }) : null,
  hidVideo: report.hidVideo,
  createdAt: report.createdAt.toISOString(),
  outcome: report.outcome,
  resolvedAt: report.resolvedAt?.toISOString() ?? null,
});

export const climbVideoReviewQueries = {
  // The only way for anybody but its climber to a video that is hidden. No rule about
  // who may watch or who blocked whom applies here, and no switch does.
  climbVideoReports: async (
    _: unknown,
    { limit, cursor }: { limit?: number | null; cursor?: string | null },
    ctx: ConnectionContext,
  ): Promise<ClimbVideoReviewPage> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'climb-video-reports');
    const size = Math.min(Math.max(limit ?? PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const [since, lastId] = cursor ? readCursor(cursor) : [];
    const isWaiting = and(isNotNull(videos.reviewSince), isNotNull(videos.userId));
    const canSign = canSignPlayback();
    const hasFiles = sql<boolean>`(${canSign} AND ${videos.generation} IS NOT NULL AND ${videos.width} IS NOT NULL
      AND ${videos.height} IS NOT NULL)`;
    const rows = await selectVideos(hasFiles, ctx.userId ?? null)
      .where(
        and(
          isWaiting,
          since ? sql`(${videos.reviewSince}, ${videos.id}) > (${since}::timestamptz, ${lastId}::uuid)` : undefined,
        ),
      )
      .orderBy(asc(videos.reviewSince), asc(videos.id))
      .limit(size + 1);
    const [{ total }] = await db.select({ total: count() }).from(videos).where(isWaiting);
    const page = rows.slice(0, size);
    const videoIds = page.map(({ video }) => video.id);
    const climberIds = page.map(({ climber }) => climber.id);
    const reportRows = await readReports(videoIds);
    const stopped = await db.select({ userId: stops.userId }).from(stops).where(inArray(stops.userId, climberIds));

    const [boards, others, totals] = await Promise.all([
      boardsOnVideos(page, ctx.userId ?? null),
      othersOnVideos(page, 'admin'),
      totalsForAdmins(videoIds, ctx.userId ?? null),
    ]);
    const items = page.map((row): ClimbVideoReviewItem => {
      const { video, isWatchable, climber } = row;
      const own = reportRows.filter(({ report }) => report.videoId === video.id);
      const described = describeVideo(
        // An admin has to know that it is hidden, also while it waits for a friend's yes.
        { ...row, video: { ...video, awaitingSince: null } },
        ctx.userId ?? null,
        boards.get(video.id),
        totals.get(placeKey(onVideo(video.id))),
      );
      let playback: ClimbVideoReviewItem['playback'] = null;
      if (isWatchable) {
        const { hlsUrl, mp4Url, posterUrl, expiresAt } = signPlayback(video);
        playback = { hlsUrl, mp4Url, posterUrl, expiresAt };
      }
      return {
        video: { ...described, ...others.get(video.id) },
        playback,
        revision: video.reviewRevision,
        waitingSince: video.reviewSince!.toISOString(),
        reports: own.map(describeReport),
        waitingReports: own[0]?.waiting ?? 0,
        appealNote: described.appeal === 'WAITING' ? video.appealNote : null,
        postingStopped: stopped.some(({ userId }) => userId === climber.id),
      };
    });
    const last = page.at(-1);
    return { items, nextCursor: rows.length > size && last ? writeCursor(last.video) : null, totalCount: total };
  },

  climbVideoPostingStops: async (
    _: unknown,
    { limit, offset }: { limit?: number | null; offset?: number | null },
    ctx: ConnectionContext,
  ): Promise<ClimbVideoPostingStop[]> => {
    await requireAdmin(ctx);
    const rows = await db
      .select({ climber: accountFields, stoppedAt: stops.stoppedAt })
      .from(stops)
      .innerJoin(users, eq(users.id, stops.userId))
      .leftJoin(userProfiles, eq(userProfiles.userId, stops.userId))
      .orderBy(desc(stops.stoppedAt), asc(stops.userId))
      .limit(Math.min(Math.max(limit ?? 50, 1), 100))
      .offset(Math.max(offset ?? 0, 0));
    return rows.map(({ climber, stoppedAt }) => ({
      climber: describeClimber(climber),
      stoppedAt: stoppedAt.toISOString(),
    }));
  },
};

const DecisionSchema = z.object({
  id: ClimbVideoIdSchema,
  decision: z.enum(['TAKE_DOWN', 'LEAVE_UP']),
  revision: z.number().int().nonnegative(),
  reason: ReportReasonSchema.nullish(),
});

export const climbVideoReviewMutations = {
  resolveClimbVideoReports: async (_: unknown, args: unknown, ctx: ConnectionContext): Promise<boolean> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'climb-video-decision');
    const { id, decision, revision, reason } = validateInput(DecisionSchema, args);
    await transactionWithAfterCommit(async (tx) => {
      const video = await lockVideo(tx, id, ctx.userId!);
      if (!video?.userId) {
        throw refusal('CLIMB_VIDEO_UNAVAILABLE');
      }
      if (!video.reviewSince || video.reviewRevision !== revision) {
        throw refusal('CLIMB_VIDEO_REVIEW_CHANGED');
      }
      const now = new Date();
      const isLeftUp = decision === 'LEAVE_UP';
      const isAppeal = describeRemoval(video).appeal === 'WAITING';
      const isOffWall = video.hiddenReason === 'WALL_OWNER';
      // Leaving a video up after an appeal also takes back the answer that the
      // reporters got before.
      const waiting = isNull(reports.outcome);
      const closed = await tx
        .update(reports)
        .set({ outcome: decision, resolvedAt: now, resolvedBy: ctx.userId })
        .where(and(eq(reports.videoId, id), isLeftUp ? or(waiting, eq(reports.outcome, 'TAKE_DOWN')) : waiting))
        .returning({ reporterId: reports.reporterId, reason: reports.reason });

      const review = { reviewSince: null, reviewRevision: video.reviewRevision + 1 };
      const { userId: recipientId } = video;
      if (video.awaitingSince) {
        // The friend it waited for reported it, so there is no yes to come, whatever we think of it.
        await endReportedWait(tx, { ...video, ...review });
      } else if (isOffWall) {
        // Only the reports were still open. The wall is its owner's.
        await tx.update(videos).set(review).where(eq(videos.id, id));
      } else if (isLeftUp) {
        await tx
          .update(videos)
          .set({ ...review, ...bringBack(video) })
          .where(eq(videos.id, id));
        // Somebody whose video never went away hears nothing about the report.
        await sendVideoNotices(tx, video, video.hiddenAt ? [{ recipientId, type: 'climb_video_restored' }] : []);
      } else {
        const gravest = CLIMB_VIDEO_REPORT_REASONS.find((known) => closed.some((report) => report.reason === known));
        const removedReason = reason ?? gravest ?? video.hiddenReason ?? 'OTHER';
        await tx
          .update(videos)
          .set({
            ...review,
            ...hide(video, now),
            takenDownAt: video.takenDownAt ?? now,
            hiddenReason: removedReason,
            appealClosedAt: isAppeal ? now : video.appealClosedAt,
          })
          .where(eq(videos.id, id));
        const type = isAppeal ? 'climb_video_stays_down' : 'climb_video_taken_down';
        await sendVideoNotices(tx, video, [{ recipientId, type, removedReason }]);
        if (!video.takenDownAt) {
          afterCommit(tx, () =>
            captureBackendEvent('Climb Video Taken Down', { properties: { reason: removedReason } }),
          );
        }
      }
      const goneOrUp = isOffWall || video.awaitingSince ? 'GONE' : 'LEFT_UP';
      await tellReporters(tx, video, closed, isLeftUp ? goneOrUp : 'TAKEN_DOWN');
      logger.info('[HostedBeta] Video reports answered', { videoId: id, decision, isAppeal, adminId: ctx.userId });
    });
    await tellWorkerNow(id);
    return true;
  },

  setClimbVideoPosting: async (
    _: unknown,
    { userId, allowed }: { userId: string; allowed: boolean },
    ctx: ConnectionContext,
  ): Promise<boolean> => {
    await requireAdmin(ctx);
    await applyRateLimit(ctx, 60, 'climb-video-posting');
    if (allowed) {
      await db.delete(stops).where(eq(stops.userId, userId));
    } else {
      const [climber] = await db.select({ id: users.id }).from(users).where(eq(users.id, userId));
      if (!climber) {
        throw new GraphQLError('Climber not found', { extensions: { code: 'NOT_FOUND' } });
      }
      await db.insert(stops).values({ userId, stoppedBy: ctx.userId }).onConflictDoNothing();
    }
    logger.info('[HostedBeta] Video posting switched', { userId, allowed, adminId: ctx.userId });
    return true;
  },
};
