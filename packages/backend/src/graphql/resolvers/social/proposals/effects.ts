import { eq, and, sql, desc, isNull } from 'drizzle-orm';
import { db } from '../../../../db/client';
import * as dbSchema from '@boardsesh/db/schema';
import { CLIMBER_VOTE_GRADE_BOARDS, recomputeClimbStats } from '@boardsesh/db/queries';
import { queueClimbStatsRecompute } from '../../ticks/debounced-climb-stats-publisher';
import type { ProposalExecutor } from './lifecycle';
import { enqueueClimbStateReplan } from '../../../../services/contribution-points/enqueue';

/**
 * On a board whose grade is the climbers' vote (#5971, spray), the approved
 * community grade is the first thing its grade rule reads, so a change to it has
 * to reach `board_climb_stats.display_difficulty` — the column lists, search, the
 * offline mirror and the play drawer all read. Recomputed in the caller's
 * transaction, so the community grade and the climb's grade commit together.
 */
async function recomputeVoteGradedClimb(
  proposal: typeof dbSchema.climbProposals.$inferSelect,
  executor: ProposalExecutor,
): Promise<void> {
  const angle = voteGradedAngle(proposal);
  if (angle == null) {
    return;
  }
  await recomputeClimbStats(executor, proposal.boardType, proposal.climbUuid, angle);
}

/** The angle of a grade proposal on a climbers'-vote board, or null for any other proposal. */
function voteGradedAngle(proposal: typeof dbSchema.climbProposals.$inferSelect): number | null {
  if (proposal.type !== 'grade' || proposal.angle == null) {
    return null;
  }
  if (!(CLIMBER_VOTE_GRADE_BOARDS as readonly string[]).includes(proposal.boardType)) {
    return null;
  }
  return proposal.angle;
}

/**
 * Tell open play drawers about a grade an approval or a revert just changed.
 * Call it AFTER the transaction that applied the effect has committed: the
 * debounced pass re-reads the row and publishes `climbStatsUpdated`, which is
 * how a session's drawers learn the new grade. The recompute is idempotent, so
 * running it again over the row the effect already wrote changes nothing.
 */
export function publishVoteGradedClimbStats(proposal: typeof dbSchema.climbProposals.$inferSelect): void {
  const angle = voteGradedAngle(proposal);
  if (angle == null) {
    return;
  }
  queueClimbStatsRecompute(proposal.boardType, proposal.climbUuid, angle);
}

/**
 * Apply the effect of an approved proposal to the climb community/classic status.
 *
 * Takes the executor its caller is writing through so the effect can land in the
 * same transaction as the `open -> approved` status flip: an approved proposal
 * whose effect was lost describes a climb that never changed.
 */
export async function applyProposalEffect(
  proposal: typeof dbSchema.climbProposals.$inferSelect,
  executor: ProposalExecutor = db,
): Promise<void> {
  if (proposal.type === 'grade' || proposal.type === 'benchmark') {
    // UPSERT climb_community_status
    const [existing] = await executor
      .select()
      .from(dbSchema.climbCommunityStatus)
      .where(
        and(
          eq(dbSchema.climbCommunityStatus.climbUuid, proposal.climbUuid),
          eq(dbSchema.climbCommunityStatus.boardType, proposal.boardType),
          eq(dbSchema.climbCommunityStatus.angle, proposal.angle!),
        ),
      )
      .limit(1);

    const updates: Record<string, unknown> = {
      updatedAt: new Date(),
      lastProposalId: proposal.id,
    };

    if (proposal.type === 'grade') {
      updates.communityGrade = proposal.proposedValue;
    } else if (proposal.type === 'benchmark') {
      updates.isBenchmark = proposal.proposedValue === 'true';
    }

    if (existing) {
      await executor
        .update(dbSchema.climbCommunityStatus)
        .set(updates)
        .where(eq(dbSchema.climbCommunityStatus.id, existing.id));
    } else {
      await executor.insert(dbSchema.climbCommunityStatus).values({
        climbUuid: proposal.climbUuid,
        boardType: proposal.boardType,
        angle: proposal.angle!,
        communityGrade: proposal.type === 'grade' ? proposal.proposedValue : null,
        isBenchmark: proposal.type === 'benchmark' ? proposal.proposedValue === 'true' : false,
        lastProposalId: proposal.id,
      });
    }
    await recomputeVoteGradedClimb(proposal, executor);
  } else if (proposal.type === 'hide') {
    // The hidden flag lives on the climb row itself — hidden climbs drop out of
    // browse and search but stay openable by direct link. `updated_at`/`sync_seq`
    // are bumped by a BEFORE UPDATE trigger, so don't set them here.
    const shouldHide = proposal.proposedValue === 'true';
    await executor
      .update(dbSchema.boardClimbs)
      .set({ isHidden: shouldHide, hiddenAt: shouldHide ? new Date() : null })
      .where(
        and(eq(dbSchema.boardClimbs.uuid, proposal.climbUuid), eq(dbSchema.boardClimbs.boardType, proposal.boardType)),
      );
    // A hidden climb earns no contribution points; the worker replans it.
    await enqueueClimbStateReplan(executor, proposal.boardType, proposal.climbUuid);
  } else if (proposal.type === 'classic') {
    // UPSERT climb_classic_status
    const [existing] = await executor
      .select()
      .from(dbSchema.climbClassicStatus)
      .where(
        and(
          eq(dbSchema.climbClassicStatus.climbUuid, proposal.climbUuid),
          eq(dbSchema.climbClassicStatus.boardType, proposal.boardType),
        ),
      )
      .limit(1);

    if (existing) {
      await executor
        .update(dbSchema.climbClassicStatus)
        .set({
          isClassic: proposal.proposedValue === 'true',
          updatedAt: new Date(),
          lastProposalId: proposal.id,
        })
        .where(eq(dbSchema.climbClassicStatus.id, existing.id));
    } else {
      await executor.insert(dbSchema.climbClassicStatus).values({
        climbUuid: proposal.climbUuid,
        boardType: proposal.boardType,
        isClassic: proposal.proposedValue === 'true',
        lastProposalId: proposal.id,
      });
    }
  }
}

/**
 * Revert the effect of a previously-approved proposal.
 * Finds the most recent OTHER approved proposal of the same type for the same climb+angle
 * and reverts to that value (or to the default if none exists).
 */
export async function revertProposalEffect(
  proposal: typeof dbSchema.climbProposals.$inferSelect,
  executor: ProposalExecutor = db,
): Promise<void> {
  if (proposal.type === 'grade' || proposal.type === 'benchmark') {
    // Find the most recent other approved proposal of the same type for this climb+angle
    const conditions = [
      eq(dbSchema.climbProposals.climbUuid, proposal.climbUuid),
      eq(dbSchema.climbProposals.boardType, proposal.boardType),
      eq(dbSchema.climbProposals.type, proposal.type),
      eq(dbSchema.climbProposals.status, 'approved'),
      sql`${dbSchema.climbProposals.id} != ${proposal.id}`,
    ];
    if (proposal.angle != null) {
      conditions.push(eq(dbSchema.climbProposals.angle, proposal.angle));
    }

    const [previousProposal] = await executor
      .select()
      .from(dbSchema.climbProposals)
      .where(and(...conditions))
      .orderBy(desc(dbSchema.climbProposals.resolvedAt))
      .limit(1);

    const [existing] = await executor
      .select()
      .from(dbSchema.climbCommunityStatus)
      .where(
        and(
          eq(dbSchema.climbCommunityStatus.climbUuid, proposal.climbUuid),
          eq(dbSchema.climbCommunityStatus.boardType, proposal.boardType),
          eq(dbSchema.climbCommunityStatus.angle, proposal.angle!),
        ),
      )
      .limit(1);

    if (existing) {
      const updates: Record<string, unknown> = {
        updatedAt: new Date(),
        lastProposalId: previousProposal?.id || null,
      };

      if (proposal.type === 'grade') {
        updates.communityGrade = previousProposal?.proposedValue || null;
      } else if (proposal.type === 'benchmark') {
        updates.isBenchmark = previousProposal ? previousProposal.proposedValue === 'true' : false;
      }

      await executor
        .update(dbSchema.climbCommunityStatus)
        .set(updates)
        .where(eq(dbSchema.climbCommunityStatus.id, existing.id));
    }
    await recomputeVoteGradedClimb(proposal, executor);
  } else if (proposal.type === 'hide') {
    // Fall back to whatever the previous approved hide decision said; with none,
    // the climb goes back to visible. Hide proposals are climb-wide, so they
    // always carry a null angle.
    const [previousProposal] = await executor
      .select()
      .from(dbSchema.climbProposals)
      .where(
        and(
          eq(dbSchema.climbProposals.climbUuid, proposal.climbUuid),
          eq(dbSchema.climbProposals.boardType, proposal.boardType),
          eq(dbSchema.climbProposals.type, 'hide'),
          eq(dbSchema.climbProposals.status, 'approved'),
          isNull(dbSchema.climbProposals.angle),
          sql`${dbSchema.climbProposals.id} != ${proposal.id}`,
        ),
      )
      // NULLS LAST, explicitly: Postgres sorts NULL first under DESC, so an
      // approved row that predates `resolved_at` being written would outrank
      // every dated decision and decide the climb's visibility on its own.
      .orderBy(sql`${dbSchema.climbProposals.resolvedAt} DESC NULLS LAST`)
      .limit(1);

    const shouldHide = previousProposal ? previousProposal.proposedValue === 'true' : false;
    await executor
      .update(dbSchema.boardClimbs)
      .set({
        isHidden: shouldHide,
        hiddenAt: shouldHide ? (previousProposal?.resolvedAt ?? new Date()) : null,
      })
      .where(
        and(eq(dbSchema.boardClimbs.uuid, proposal.climbUuid), eq(dbSchema.boardClimbs.boardType, proposal.boardType)),
      );
    await enqueueClimbStateReplan(executor, proposal.boardType, proposal.climbUuid);
  } else if (proposal.type === 'classic') {
    // Find the most recent other approved classic proposal for this climb
    const [previousProposal] = await executor
      .select()
      .from(dbSchema.climbProposals)
      .where(
        and(
          eq(dbSchema.climbProposals.climbUuid, proposal.climbUuid),
          eq(dbSchema.climbProposals.boardType, proposal.boardType),
          eq(dbSchema.climbProposals.type, 'classic'),
          eq(dbSchema.climbProposals.status, 'approved'),
          sql`${dbSchema.climbProposals.id} != ${proposal.id}`,
        ),
      )
      .orderBy(desc(dbSchema.climbProposals.resolvedAt))
      .limit(1);

    const [existing] = await executor
      .select()
      .from(dbSchema.climbClassicStatus)
      .where(
        and(
          eq(dbSchema.climbClassicStatus.climbUuid, proposal.climbUuid),
          eq(dbSchema.climbClassicStatus.boardType, proposal.boardType),
        ),
      )
      .limit(1);

    if (existing) {
      const classicUpdates: Record<string, unknown> = {
        isClassic: previousProposal ? previousProposal.proposedValue === 'true' : false,
        updatedAt: new Date(),
        lastProposalId: previousProposal?.id || null,
      };
      await executor
        .update(dbSchema.climbClassicStatus)
        .set(classicUpdates)
        .where(eq(dbSchema.climbClassicStatus.id, existing.id));
    }
  }
}
