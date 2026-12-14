import { and, eq, exists, isNull, ne, sql, type SQL } from 'drizzle-orm';
import { GraphQLError } from 'graphql';
import type { ConnectionContext, GymDeleteBlocker } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { ownerHoldsClaimOrHandoverColumn } from './gym-run-by-staff';
import type { ModerationExecutor } from './board-moderation-events';

// ============================================
// Who may delete a gym (docs/product/gym-board-governance.md, "Deleting a gym")
// ============================================
//
// A climber who listed a gym by mistake may delete it while nobody else is
// affected. Anything else goes to our team through Report a problem, and a
// global admin removes it. One function decides, so the `Gym.canDelete` /
// `Gym.deleteBlocker` fields and `deleteGym` itself never disagree.

/** `extensions.code` on a refused owner delete; `extensions.reason` is the {@link GymDeleteBlocker}. */
export const GYM_DELETE_BLOCKED_CODE = 'GYM_DELETE_BLOCKED';

/**
 * Why a gym's owner may not delete it, or null when they may:
 *
 * - `CLAIMED`: they hold it through an approved claim or an admin handover
 *   (`listingState` RUN_BY_GYM, read with the same SQL). A gym in claim
 *   probation always reads CLAIMED.
 * - `OTHER_BOARDS`: a live board someone else owns is linked to it. Synced
 *   (SYSTEM) boards count: the gym is a real listing, not the climber's mistake.
 *
 * Callers have already checked that `userId` owns the gym. One query.
 */
export async function gymDeleteBlocker(
  gymId: number,
  userId: string,
  executor: ModerationExecutor = db,
): Promise<GymDeleteBlocker | null> {
  return (await readGymDeleteBlocker(eq(dbSchema.gyms.id, gymId), userId, executor)) ?? null;
}

/** The blocker for the gym `gymCondition` selects; undefined when no such gym exists. */
async function readGymDeleteBlocker(
  gymCondition: SQL,
  userId: string,
  executor: ModerationExecutor,
): Promise<GymDeleteBlocker | null | undefined> {
  const otherOwnersBoard = db
    .select({ one: sql`1` })
    .from(dbSchema.userBoards)
    .where(
      and(
        eq(dbSchema.userBoards.gymId, dbSchema.gyms.id),
        isNull(dbSchema.userBoards.deletedAt),
        ne(dbSchema.userBoards.ownerId, userId),
      ),
    );
  const [gym] = await executor
    .select({
      holdsClaimOrHandover: ownerHoldsClaimOrHandoverColumn(),
      otherOwnersBoardLinked: sql<boolean>`${exists(otherOwnersBoard)}`,
    })
    .from(dbSchema.gyms)
    .where(gymCondition)
    .limit(1);
  if (!gym) {
    return undefined;
  }
  if (gym.holdsClaimOrHandover === true) {
    return 'CLAIMED';
  }
  if (gym.otherOwnersBoardLinked === true) {
    return 'OTHER_BOARDS';
  }
  return null;
}

const BLOCKED_MESSAGES: Record<GymDeleteBlocker, string> = {
  CLAIMED: 'You run this gym through a claim, so our team removes it. Ask us to remove it with Report a problem.',
  OTHER_BOARDS:
    "Other climbers' boards are listed at this gym, so our team removes it. Ask us to remove it with Report a problem.",
};

export function gymDeleteBlockedError(blocker: GymDeleteBlocker): GraphQLError {
  return new GraphQLError(BLOCKED_MESSAGES[blocker], {
    extensions: { code: GYM_DELETE_BLOCKED_CODE, reason: blocker },
  });
}

/**
 * Call in a transaction just before writing `user_boards.gym_id = gymId`:
 * locks the gym row FOR KEY SHARE, the lock the link's foreign-key check takes
 * anyway, and throws 'Gym not found' when the gym is soft-deleted. A
 * `deleteGym` holding the row FOR UPDATE makes this wait; once it commits, the
 * re-read sees deleted_at set and the link is refused instead of landing on a
 * deleted gym. Taken at the same point as the foreign-key lock, so it adds no
 * new lock order.
 */
export async function lockLiveGymForBoardLink(gymId: number, tx: ModerationExecutor): Promise<void> {
  const [gym] = await tx
    .select({ id: dbSchema.gyms.id })
    .from(dbSchema.gyms)
    .where(and(eq(dbSchema.gyms.id, gymId), isNull(dbSchema.gyms.deletedAt)))
    .limit(1)
    .for('key share');
  if (!gym) {
    throw new Error('Gym not found');
  }
}

// ============================================
// Gym.canDelete / Gym.deleteBlocker
// ============================================

type GymParent = { uuid: string; ownerId: string };

// Per gym object AND viewer, so both fields share one query when a document
// selects both, and one object resolved for two viewers never hands the second
// the first one's answer. An entry lives only while the two fields share it.
type OwnerDeleteVerdict = { canDelete: boolean; blocker: GymDeleteBlocker | null };
const pendingVerdicts = new WeakMap<GymParent, Map<string, Promise<OwnerDeleteVerdict>>>();
const NOT_THE_OWNER: OwnerDeleteVerdict = { canDelete: false, blocker: null };

/** What the viewer may do as the gym's owner. Anyone who is not the owner gets no and costs no query. */
function ownerDeleteVerdict(gym: GymParent, ctx: ConnectionContext): Promise<OwnerDeleteVerdict> {
  const viewerId = ctx.isAuthenticated ? ctx.userId : undefined;
  if (!viewerId || viewerId !== gym.ownerId) {
    return Promise.resolve(NOT_THE_OWNER);
  }
  const pending = pendingVerdicts.get(gym) ?? new Map<string, Promise<OwnerDeleteVerdict>>();
  pendingVerdicts.set(gym, pending);
  const existing = pending.get(viewerId);
  if (existing) {
    return existing;
  }
  const decided = readGymDeleteBlocker(
    and(eq(dbSchema.gyms.uuid, gym.uuid), isNull(dbSchema.gyms.deletedAt))!,
    viewerId,
    db,
  )
    .then((blocker): OwnerDeleteVerdict =>
      // A gym deleted since the parent was read can't be deleted again.
      blocker === undefined ? NOT_THE_OWNER : { canDelete: blocker === null, blocker },
    )
    .finally(() => pending.delete(viewerId));
  pending.set(viewerId, decided);
  return decided;
}

export const gymDeleteFieldResolvers = {
  /** The owner's own delete only; a global admin's "Remove listing" is not reflected here. */
  canDelete: async (gym: GymParent, _args: unknown, ctx: ConnectionContext): Promise<boolean> =>
    (await ownerDeleteVerdict(gym, ctx)).canDelete,
  deleteBlocker: async (gym: GymParent, _args: unknown, ctx: ConnectionContext): Promise<GymDeleteBlocker | null> =>
    (await ownerDeleteVerdict(gym, ctx)).blocker,
};
