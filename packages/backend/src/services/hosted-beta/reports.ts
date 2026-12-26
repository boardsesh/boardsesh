import { and, eq, isNull } from 'drizzle-orm';
import { climbVideoReports as reports, hostedBetaVideos as videos, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ClimbVideoReportOutcome } from '@boardsesh/shared-schema/generated';
import { transactionWithAfterCommit, type DbTransaction } from '../../db/after-commit';
import { lockAccounts } from '../lock-accounts';
import { deleteVideoSocialRows } from './likes';
import { forgetOwnAudience } from './logs';
import { sendVideoNotices } from './notices';

/**
 * The video, locked until the transaction ends. Every report, appeal and decision
 * starts here, so they happen one after the other and each sees the one before.
 *
 * First the accounts that this writes about, see `lockAccounts`: the climber, whoever
 * reported the video and `actorId`.
 */
export async function lockVideo(tx: DbTransaction, id: string, actorId?: string): Promise<HostedBetaRow | undefined> {
  const [video] = await tx.select({ userId: videos.userId }).from(videos).where(eq(videos.id, id));
  const reporters = await tx.select({ userId: reports.reporterId }).from(reports).where(eq(reports.videoId, id));
  await lockAccounts(tx, [actorId, video?.userId, ...reporters.map(({ userId }) => userId)]);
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
 * The files of a video without an owner are deleted, so its row goes, with its reports, likes and comments.
 * Whoever still waits for an answer to a report hears that the video is gone.
 */
export function forgetVideo(id: string) {
  return transactionWithAfterCommit(async (tx) => {
    const video = await lockVideo(tx, id);
    if (video && !video.userId) {
      const waiting = await tx.select({ reporterId: reports.reporterId }).from(reports).where(waitingReports(id));
      await tellReporters(tx, video, waiting, 'GONE');
      await deleteVideoSocialRows(tx, id);
      await forgetOwnAudience(tx, id);
      await tx.delete(videos).where(eq(videos.id, id));
    }
  });
}
