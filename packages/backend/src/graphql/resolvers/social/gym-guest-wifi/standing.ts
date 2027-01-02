import { and, eq, gt } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../../db/after-commit';
import { db } from '../../../../db/client';
import { autoApprovedClaimCondition, GYM_CLAIM_PROBATION_DAYS } from '../gym-claim-guardrails';
import { readStanding } from '../gym-notices/read';

const { gymClaimOwnershipDecisions, gymClaims, gyms } = dbSchema;

const PROBATION_MS = GYM_CLAIM_PROBATION_DAYS * 24 * 60 * 60 * 1000;

/**
 * Until when this member of staff isn't trusted with the gym's Wi-Fi, or null. For 14 days after a claim
 * approved itself, only an owner who got the gym from somebody that checked is trusted.
 *
 * Wider than the gym's own probation (`gymClaimProbationEndsAt`), which ends when the gym moves on or the
 * claim is reverted. The claimant can still be staff then. So can whoever became staff in between: a claim
 * only approves itself at a gym without an admin or an editor, so they came after it, and nothing says who
 * let them in. A claim that came along with a merged listing makes older staff wait too: the safe side.
 */
async function waitsUntil(gymId: number, userId: string, executor: typeof db | DbTransaction): Promise<Date | null> {
  const claims = await executor
    .select({
      claimantId: gymClaims.claimantUserId,
      decidedAt: gymClaimOwnershipDecisions.decidedAt,
      ownerId: gyms.ownerId,
    })
    .from(gymClaims)
    .innerJoin(gymClaimOwnershipDecisions, eq(gymClaimOwnershipDecisions.claimId, gymClaims.id))
    .innerJoin(gyms, eq(gyms.id, gymClaims.gymId))
    .where(
      and(
        eq(gymClaims.gymId, gymId),
        autoApprovedClaimCondition(['approved', 'revoked']),
        eq(gymClaimOwnershipDecisions.didTransfer, true),
        gt(gymClaimOwnershipDecisions.decidedAt, new Date(Date.now() - PROBATION_MS)),
      ),
    );
  const ends = claims
    .filter(({ claimantId, ownerId }) => userId !== ownerId || userId === claimantId)
    .map(({ decidedAt }) => decidedAt.getTime() + PROBATION_MS);
  return ends.length > 0 ? new Date(Math.max(...ends)) : null;
}

/** Whether the gym is run by its staff, whether this is one of them, and until when they have to wait. */
export async function readWifiStanding(gymId: number, userId: string, executor: typeof db | DbTransaction = db) {
  const { isRunByStaff, isStaff } = await readStanding(gymId, userId, executor);
  return { isRunByStaff, isStaff, waitsUntil: isStaff ? await waitsUntil(gymId, userId, executor) : null };
}
