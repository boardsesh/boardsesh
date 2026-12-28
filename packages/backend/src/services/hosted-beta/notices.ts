import { randomUUID } from 'node:crypto';
import { and, eq, inArray } from 'drizzle-orm';
import { boardClimbs, climbVideoNotices as contexts, notifications, type HostedBetaRow } from '@boardsesh/db/schema';
import type { ClimbVideoNotice } from '@boardsesh/shared-schema';
import { db } from '../../db/client';
import type { DbTransaction } from '../../db/after-commit';
import {
  CLIMB_VIDEO_FRIEND_NOTICE_TYPES,
  CLIMB_VIDEO_NOTICE_TYPES,
} from '../../graphql/resolvers/shared/notification-feed-types';
import { publishNamelessNotices } from '../nameless-notices';
import { noticeClimbColumns, setNoticeClimb, type NoticeClimbFields } from '../notice-climbs';
import { openableClimbCondition } from './admission';

// What climbers hear about reports on a video (docs/product/video-moderation.md).
//
// - No actor, ever. For a report that is the reporter, and nobody but an admin learns
//   who that is. Nothing in here may say how many reported, or for what reason,
//   before an admin decided.
// - Written in the caller's transaction, sent out once it is committed.
// - In the app only, no push yet. The words are the app's (#9077). An app that does
//   not know the type shows its general line.

type NoticeType = (typeof CLIMB_VIDEO_NOTICE_TYPES)[number];
type NoticeContent = { recipientId: string } & (
  | { type: 'climb_video_restored' }
  | ({ type: Exclude<NoticeType, 'climb_video_restored' | 'climb_video_report_resolved'> } & {
      removedReason: NonNullable<ClimbVideoNotice['removedReason']>;
    })
  | { type: 'climb_video_report_resolved'; reportOutcome: NonNullable<ClimbVideoNotice['reportOutcome']> }
);
type NoticeVideo = Pick<HostedBetaRow, 'id' | 'boardName' | 'climbUuid'>;

/** Lock the recipients first, see `lockVideo`. */
export async function sendVideoNotices(
  tx: DbTransaction,
  { id: videoId, boardName, climbUuid }: NoticeVideo,
  contents: NoticeContent[],
) {
  if (contents.length === 0) {
    return;
  }
  const notices = contents.map((content) => ({
    removedReason: null,
    reportOutcome: null,
    ...content,
    uuid: randomUUID(),
  }));
  const written = await tx
    .insert(notifications)
    // The feed groups by the entity, so a video's notices stay apart from another's.
    .values(notices.map(({ uuid, recipientId, type }) => ({ uuid, recipientId, type, entityId: videoId })))
    .returning();
  await tx.insert(contexts).values(
    notices.map(({ uuid, removedReason, reportOutcome }) => ({
      notificationUuid: uuid,
      videoId,
      boardName,
      climbUuid,
      removedReason,
      reportOutcome,
    })),
  );
  publishNamelessNotices(tx, written, enrichVideoNotices);
}

const TYPES_WITH_VIDEO: readonly string[] = [...CLIMB_VIDEO_NOTICE_TYPES, ...CLIMB_VIDEO_FRIEND_NOTICE_TYPES];

type NoticeHolder = NoticeClimbFields & { uuid: string; type: string; climbVideoNotice?: ClimbVideoNotice | null };

/**
 * Adds the video and its climb to the notices among these notifications or groups.
 * The name and the holds of the climb stay out when the recipient can't open it any
 * more. The notices themselves outlive the video.
 */
export async function enrichVideoNotices(targets: NoticeHolder[], recipientId: string) {
  const holders = targets.filter(({ type }) => TYPES_WITH_VIDEO.includes(type));
  if (holders.length === 0) {
    return;
  }
  const rows = await db
    .select({
      notice: contexts,
      climb: noticeClimbColumns,
    })
    .from(contexts)
    .leftJoin(
      boardClimbs,
      and(
        eq(boardClimbs.uuid, contexts.climbUuid),
        eq(boardClimbs.boardType, contexts.boardName),
        openableClimbCondition(recipientId),
      ),
    )
    .where(
      inArray(
        contexts.notificationUuid,
        holders.map(({ uuid }) => uuid),
      ),
    );
  const byUuid = new Map(rows.map((row) => [row.notice.notificationUuid, row]));
  for (const holder of holders) {
    const row = byUuid.get(holder.uuid);
    if (row) {
      const { videoId, boardName, climbUuid, removedReason, reportOutcome } = row.notice;
      holder.climbVideoNotice = { videoId, removedReason, reportOutcome };
      setNoticeClimb(holder, boardName, climbUuid, row.climb);
    }
  }
}
