import { and, eq, inArray, isNull } from 'drizzle-orm';
import {
  climbVideoReports as reports,
  hostedBetaVideos as videos,
  users,
  type HostedBetaRow,
} from '@boardsesh/db/schema';
import type { ClimbVideoReportOutcome } from '@boardsesh/shared-schema/generated';
import { transactionWithAfterCommit, type DbTransaction } from '../../db/after-commit';
import { sendVideoNotices } from './notices';

/**
 * The video, locked until the transaction ends. Every report, appeal and decision
 * starts here, so they happen one after the other and each sees the one before.
 *
 * First the accounts that this writes about, in one order: the climber, whoever
 * reported the video and `actorId`. Deleting an account locks it before its videos
 * and its reports, and the other way around the two would wait for each other.
 */
export async function lockVideo(tx: DbTransaction, id: string, actorId?: string): Promise<HostedBetaRow | undefined> {
  const [video] = await tx.select({ userId: videos.userId }).from(videos).where(eq(videos.id, id));
  const reporters = await tx.select({ userId: reports.reporterId }).from(reports).where(eq(reports.videoId, id));
  const people = [actorId, video?.userId, ...reporters.map(({ userId }) => userId)].filter((userId) => userId != null);
  await tx.select({ id: users.id }).from(users).where(inArray(users.id, people)).orderBy(users.id).for('key share');
  const [locked] = await tx.select().from(videos).where(eq(videos.id, id)).for('update');
  return locked;
}

/** One notice to everyone among these reporters who still has an account. */
export function tellReporters(
  tx: DbTransaction,
  video: HostedBetaRow,
  closed: { reporterId: string | null }[],
  reportOutcome: ClimbVideoReportOutcome,
) {
  const type = 'climb_video_report_resolved';
  return sendVideoNotices(
    tx,
    video,
    closed.flatMap(({ reporterId }) => (reporterId ? [{ recipientId: reporterId, type, reportOutcome }] : [])),
  );
}

export const waitingReports = (videoId: string) => and(eq(reports.videoId, videoId), isNull(reports.resolvedAt));

/**
 * The files of a video without an owner are deleted, so its row and its reports go.
 * Whoever still waits for an answer to a report hears that the video is gone.
 */
export function forgetVideo(id: string) {
  return transactionWithAfterCommit(async (tx) => {
    const video = await lockVideo(tx, id);
    if (video && !video.userId) {
      const waiting = await tx.select({ reporterId: reports.reporterId }).from(reports).where(waitingReports(id));
      await tellReporters(tx, video, waiting, 'GONE');
      await tx.delete(videos).where(eq(videos.id, id));
    }
  });
}
