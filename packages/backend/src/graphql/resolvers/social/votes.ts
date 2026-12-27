import { canReadSocialEntity, socialEntityPrivacyCondition } from '../shared/activity-privacy';
import { placeKey } from '../shared/social-places';
import { eq, and, inArray, isNull, sql } from 'drizzle-orm';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type { ConnectionContext, SocialEntityType } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { requireAuthenticated, applyRateLimit, validateInput } from '../shared/helpers';
import { VoteInputSchema, BulkVoteSummaryInputSchema, SocialEntityTypeSchema } from '../../../validation/schemas';
import { validateEntityExists } from './entity-validation';
import { lockReferencedClimb } from '../climbs/spray-climb-lock';
import { lockActiveBoardForWrite } from '../../../services/board-reference-lock';
import { isThreadPlace, threadsOf, type ThreadPlace } from '../../../services/hosted-beta/log-thread';
import { toggleThreadLike } from '../../../services/hosted-beta/thread-likes';
import { NO_TOTALS, totalsOf } from '../../../services/hosted-beta/thread-totals';
import { isWatchingOn } from '../../../services/hosted-beta/switches';
import { readableSocialEntityIds } from './entity-read-access';
import { publishSocialEvent } from '../../../events/index';
import { logger } from '../../../utils/logger';

/** Likes on a log or a video: those of the one conversation it is in. Nothing for one that is closed to them. */
async function threadVoteSummaries(places: ThreadPlace[], viewerId: string | null) {
  const totals = await totalsOf(await threadsOf(places, viewerId), viewerId, { comments: false });
  return places.map((place) => {
    const { upvotes, downvotes, viewerLiked } = totals.get(placeKey(place)) ?? NO_TOTALS;
    return { ...place, upvotes, downvotes, voteScore: upvotes - downvotes, userVote: viewerLiked ? 1 : 0 };
  });
}

async function getVoteSummary(
  entityType: SocialEntityType,
  entityId: string,
  authenticatedUserId: string | null | undefined,
) {
  const place = { entityType, entityId };
  if (isThreadPlace(place)) {
    const [summary] = await threadVoteSummaries([place], authenticatedUserId ?? null);
    return summary;
  }
  if (!(await canReadSocialEntity(entityType, entityId, authenticatedUserId))) {
    return { entityType, entityId, upvotes: 0, downvotes: 0, voteScore: 0, userVote: 0 };
  }
  if (!(await readableSocialEntityIds(entityType, [entityId], authenticatedUserId)).has(entityId)) {
    return { entityType, entityId, upvotes: 0, downvotes: 0, voteScore: 0, userVote: 0 };
  }
  // Single query to vote_counts table instead of 3 separate COUNT queries
  const [counts] = await db
    .select({
      upvotes: dbSchema.voteCounts.upvotes,
      downvotes: dbSchema.voteCounts.downvotes,
      score: dbSchema.voteCounts.score,
    })
    .from(dbSchema.voteCounts)
    .where(and(eq(dbSchema.voteCounts.entityType, entityType), eq(dbSchema.voteCounts.entityId, entityId)))
    .limit(1);

  const upvotes = counts?.upvotes ?? 0;
  const downvotes = counts?.downvotes ?? 0;

  let userVote = 0;
  if (authenticatedUserId) {
    const [myVote] = await db
      .select({ value: dbSchema.votes.value })
      .from(dbSchema.votes)
      .where(
        and(
          eq(dbSchema.votes.entityType, entityType),
          eq(dbSchema.votes.entityId, entityId),
          eq(dbSchema.votes.userId, authenticatedUserId),
        ),
      )
      .limit(1);
    userVote = myVote?.value || 0;
  }

  return {
    entityType,
    entityId,
    upvotes,
    downvotes,
    voteScore: upvotes - downvotes,
    userVote,
  };
}

export const socialVoteQueries = {
  voteSummary: async (
    _: unknown,
    { entityType, entityId }: { entityType: string; entityId: string },
    ctx: ConnectionContext,
  ) => {
    const validatedType = validateInput(SocialEntityTypeSchema, entityType, 'entityType') as SocialEntityType;
    const authenticatedUserId = ctx.isAuthenticated ? ctx.userId : null;

    return getVoteSummary(validatedType, entityId, authenticatedUserId);
  },

  bulkVoteSummaries: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    const validated = validateInput(BulkVoteSummaryInputSchema, input, 'input');
    const { entityType, entityIds } = validated;
    const authenticatedUserId = ctx.isAuthenticated ? ctx.userId : null;

    if (entityIds.length === 0) {
      return [];
    }
    const threadPlaces = entityIds.map((entityId) => ({ entityType, entityId })).filter(isThreadPlace);
    if (threadPlaces.length > 0) {
      return threadVoteSummaries(threadPlaces, authenticatedUserId ?? null);
    }
    const readableIds = await readableSocialEntityIds(entityType, entityIds, authenticatedUserId);
    const visibleEntityIds = entityIds.filter((entityId) => readableIds.has(entityId));
    if (visibleEntityIds.length === 0) {
      return entityIds.map((entityId) => ({
        entityType,
        entityId,
        upvotes: 0,
        downvotes: 0,
        voteScore: 0,
        userVote: 0,
      }));
    }

    // Single query to vote_counts instead of separate upvote/downvote GROUP BY queries
    const countResults = await db
      .select({
        entityId: dbSchema.voteCounts.entityId,
        upvotes: dbSchema.voteCounts.upvotes,
        downvotes: dbSchema.voteCounts.downvotes,
      })
      .from(dbSchema.voteCounts)
      .where(
        and(
          eq(dbSchema.voteCounts.entityType, entityType),
          inArray(dbSchema.voteCounts.entityId, visibleEntityIds),
          socialEntityPrivacyCondition(
            sql`${entityType}`,
            dbSchema.voteCounts.entityId,
            authenticatedUserId,
            'by-reference',
          ),
        ),
      );

    const votesMap = new Map<string, { upvotes: number; downvotes: number }>();
    for (const row of countResults) {
      votesMap.set(row.entityId, {
        upvotes: row.upvotes,
        downvotes: row.downvotes,
      });
    }

    // Batch fetch user votes if authenticated
    const userVotesMap = new Map<string, number>();
    if (authenticatedUserId) {
      const userVotes = await db
        .select({
          entityId: dbSchema.votes.entityId,
          value: dbSchema.votes.value,
        })
        .from(dbSchema.votes)
        .where(
          and(
            eq(dbSchema.votes.entityType, entityType),
            inArray(dbSchema.votes.entityId, visibleEntityIds),
            socialEntityPrivacyCondition(
              sql`${entityType}`,
              dbSchema.votes.entityId,
              authenticatedUserId,
              'by-reference',
            ),
            eq(dbSchema.votes.userId, authenticatedUserId),
          ),
        );

      for (const v of userVotes) {
        userVotesMap.set(v.entityId, v.value);
      }
    }

    return entityIds.map((entityId) => {
      const votes = votesMap.get(entityId) || { upvotes: 0, downvotes: 0 };
      return {
        entityType,
        entityId,
        upvotes: votes.upvotes,
        downvotes: votes.downvotes,
        voteScore: votes.upvotes - votes.downvotes,
        userVote: userVotesMap.get(entityId) || 0,
      };
    });
  },
};

/** The `db` singleton or a transaction's `tx`. */
type VoteExecutor = PgDatabase<PgQueryResultHKT, Record<string, unknown>>;

/** What can be deleted for good while a vote on it is on its way. A log and a video too: `toggleThreadLike`. */
const HELD_WHILE_VOTING: ReadonlySet<SocialEntityType> = new Set(['climb', 'board', 'gym']);

export const socialVoteMutations = {
  vote: async (_: unknown, { input }: { input: unknown }, ctx: ConnectionContext) => {
    requireAuthenticated(ctx);
    await applyRateLimit(ctx, 30, 'vote');

    const validated = validateInput(VoteInputSchema, input, 'input');
    const { entityType, entityId, value } = validated;
    const userId = ctx.userId!;
    const place = { entityType, entityId };

    // Liking a video goes with watching it, and follows the same switch.
    if (entityType === 'climb_video' && !isWatchingOn()) {
      throw new Error('Content not available');
    }
    await validateEntityExists(entityType as SocialEntityType, entityId, userId);

    const writeVote = async (executor: VoteExecutor): Promise<boolean> => {
      // Check for existing vote
      const [existing] = await executor
        .select({ id: dbSchema.votes.id, value: dbSchema.votes.value })
        .from(dbSchema.votes)
        .where(
          and(
            eq(dbSchema.votes.userId, userId),
            eq(dbSchema.votes.entityType, entityType as SocialEntityType),
            eq(dbSchema.votes.entityId, entityId),
          ),
        )
        .limit(1);

      let isFirstVote = false;
      if (existing) {
        if (existing.value === value) {
          // Same value — toggle off (remove vote)
          await executor.delete(dbSchema.votes).where(eq(dbSchema.votes.id, existing.id));
        } else {
          // Different value — update (direction change, not a new vote)
          await executor.update(dbSchema.votes).set({ value }).where(eq(dbSchema.votes.id, existing.id));
        }
      } else {
        // No existing vote — insert. The same climber's other request can land in
        // between: then theirs counts, and it is the one that tells the owner.
        const inserted = await executor
          .insert(dbSchema.votes)
          .values({
            userId,
            entityType: entityType as SocialEntityType,
            entityId,
            value,
          })
          .onConflictDoNothing()
          .returning({ id: dbSchema.votes.id });
        isFirstVote = inserted.length > 0;
      }
      return isFirstVote;
    };

    // The existence check above runs outside any transaction, and a spray climb
    // can be hard-deleted by its setter (`deleteClimb`, #5960). Holding the climb
    // until the vote commits stops a vote landing after the delete's sweep.
    const writeHeldVote = () =>
      db.transaction(async (tx) => {
        if (entityType === 'climb') {
          await lockReferencedClimb(tx, entityId);
        } else if (entityType === 'board') {
          if (!(await lockActiveBoardForWrite(tx, { uuid: entityId }))) {
            throw new Error('Content not available');
          }
        } else {
          const [gym] = await tx
            .select({ id: dbSchema.gyms.id })
            .from(dbSchema.gyms)
            .where(
              and(
                eq(dbSchema.gyms.uuid, entityId),
                isNull(dbSchema.gyms.deletedAt),
                isNull(dbSchema.gyms.mergedIntoGymId),
              ),
            )
            .for('share')
            .limit(1);
          if (!gym) {
            throw new Error('Content not available');
          }
        }
        if (entityType === 'board' || entityType === 'gym') {
          const [visibility] = await tx
            .select({
              allowed: socialEntityPrivacyCondition(sql`${entityType}`, sql`${entityId}`, userId, 'by-reference'),
            })
            .from(sql`(SELECT 1) privacy_check`);
          if (visibility?.allowed !== true) {
            throw new Error('Content not available');
          }
        }
        return writeVote(tx);
      });
    let isFirstVote: boolean;
    if (isThreadPlace(place)) {
      isFirstVote = await toggleThreadLike(place, userId);
    } else {
      isFirstVote = await (HELD_WHILE_VOTING.has(entityType) ? writeHeldVote() : writeVote(db));
    }

    // Recipients see a like, so downvotes, direction changes and toggles stay quiet.
    if (isFirstVote && value === 1) {
      publishSocialEvent({
        type: 'vote.cast',
        actorId: userId,
        entityType,
        entityId,
        timestamp: Date.now(),
        metadata: { value: String(value) },
      }).catch((err) => logger.error('[Votes] Failed to publish social event:', err));
    }

    return getVoteSummary(entityType as SocialEntityType, entityId, userId);
  },
};
