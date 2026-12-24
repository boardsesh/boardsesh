import { and, eq, inArray, isNull, sql } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { commentPrivacyCondition } from '../shared/activity-privacy';
import { isFieldSelected } from '../shared/selected-fields';

export type ClimbLogSocial = { upvotes: number; userVote: number; commentCount: number };

export const NO_CLIMB_LOG_SOCIAL: ClimbLogSocial = { upvotes: 0, userVote: 0, commentCount: 0 };

/**
 * Likes, the viewer's own like and the reply count for one page of logs, in at
 * most three statements however long the page is. Each runs only when the client
 * asked for its field, so an app from before likes on logs pays for none.
 *
 * `tickUuids` must be logs the viewer may read: `climbLogs` hands over the rows
 * its own privacy conditions let through. Replies carry an audience of their
 * own, so they are counted through it: "2 replies" must not open onto one.
 */
export async function climbLogSocialCounts(
  tickUuids: readonly string[],
  viewerUserId: string | null,
  selectedFields: ReadonlySet<string> | null,
): Promise<ReadonlyMap<string, ClimbLogSocial>> {
  if (tickUuids.length === 0) {
    return new Map();
  }
  const uuids = [...tickUuids];
  const { voteCounts, votes, comments } = dbSchema;
  const [likes, ownVotes, replies] = await Promise.all([
    isFieldSelected(selectedFields, 'upvotes')
      ? db
          .select({ uuid: voteCounts.entityId, total: voteCounts.upvotes })
          .from(voteCounts)
          .where(and(eq(voteCounts.entityType, 'tick'), inArray(voteCounts.entityId, uuids)))
      : [],
    viewerUserId && isFieldSelected(selectedFields, 'userVote')
      ? db
          .select({ uuid: votes.entityId, vote: votes.value })
          .from(votes)
          .where(and(eq(votes.userId, viewerUserId), eq(votes.entityType, 'tick'), inArray(votes.entityId, uuids)))
      : [],
    isFieldSelected(selectedFields, 'commentCount')
      ? db
          .select({ uuid: comments.entityId, total: sql<number>`COUNT(*)::int` })
          .from(comments)
          .where(
            and(
              eq(comments.entityType, 'tick'),
              inArray(comments.entityId, uuids),
              isNull(comments.deletedAt),
              commentPrivacyCondition(viewerUserId),
            ),
          )
          .groupBy(comments.entityId)
      : [],
  ]);

  const likesByUuid = new Map(likes.map((row) => [row.uuid, Number(row.total)]));
  const votesByUuid = new Map(ownVotes.map((row) => [row.uuid, row.vote]));
  const repliesByUuid = new Map(replies.map((row) => [row.uuid, Number(row.total)]));
  return new Map(
    uuids.map((uuid) => [
      uuid,
      {
        upvotes: likesByUuid.get(uuid) ?? 0,
        // A stored downvote is not a like, and logs have no downvotes to show.
        userVote: votesByUuid.get(uuid) === 1 ? 1 : 0,
        commentCount: repliesByUuid.get(uuid) ?? 0,
      },
    ]),
  );
}
