import { and, eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { enqueueBetaReplan } from '../../../services/contribution-points/enqueue';
import { logger } from '../../../utils/logger';

type BetaLinkRow = typeof dbSchema.boardBetaLinks.$inferSelect;

/** The thumbnail or username an Instagram row needs to count as a verified video (`isVerifiedBeta`). */
function hasVerifiedIdentity(thumbnail: string | null, foreignUsername: string | null): boolean {
  return Boolean(thumbnail) || Boolean(foreignUsername);
}

/**
 * Store the thumbnail and username a live metadata fetch found for a beta row.
 * Both decide whether an Instagram video competes for first beta, so when the
 * write flips that answer on a climber's video it drops the climb's key for the
 * contribution points worker (#8409) in the same transaction.
 */
export async function persistEnrichedBetaLink(
  row: BetaLinkRow,
  persistedThumbnail: string | null,
  newUsername: string | null,
): Promise<void> {
  const needsDbUpdate =
    (persistedThumbnail && persistedThumbnail !== row.thumbnail) ||
    (newUsername && newUsername !== row.foreignUsername);
  if (!needsDbUpdate) {
    return;
  }
  const thumbnail = persistedThumbnail ?? row.thumbnail;
  const verifiedChanged =
    hasVerifiedIdentity(row.thumbnail, row.foreignUsername) !== hasVerifiedIdentity(thumbnail, newUsername);
  try {
    await db.transaction(async (transaction) => {
      const updated = await transaction
        .update(dbSchema.boardBetaLinks)
        .set({ thumbnail, foreignUsername: newUsername })
        .where(
          and(
            eq(dbSchema.boardBetaLinks.boardType, row.boardType),
            eq(dbSchema.boardBetaLinks.climbUuid, row.climbUuid),
            eq(dbSchema.boardBetaLinks.link, row.link),
          ),
        )
        .returning({ createdByUserId: dbSchema.boardBetaLinks.createdByUserId });
      const postedByClimber = updated.some((betaLink) => betaLink.createdByUserId !== null);
      if (verifiedChanged && postedByClimber) {
        await enqueueBetaReplan(transaction, [{ boardType: row.boardType, climbUuid: row.climbUuid }]);
      }
    });
  } catch (err) {
    logger.error('[BetaLinks] Failed to persist enriched metadata:', err);
  }
}
