import { eq } from 'drizzle-orm';
import * as dbSchema from '@boardsesh/db/schema';
import type { CompRow } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import type { DbTransaction } from '../../../db/after-commit';
import { resolveCanonicalGym } from '../social/gyms';

/**
 * The one gym a comp belongs to (docs/product/gym-comps.md, "Roles"). Listing
 * a gym's comps, deciding who hosts a comp and naming its gym all read this, so
 * a comp can never be listed at one gym while another gym's staff run it.
 *
 * 1. The comp's own gym, following merges to the surviving gym.
 * 2. Only when that gym is gone (deleted without a merge, or a broken merge
 *    chain): the gym the comp's board stands at now, also followed to its
 *    survivor.
 *
 * Moving a board to another gym without a merge does not move its comps: they
 * stay with the gym that created them.
 */

type GymRow = typeof dbSchema.gyms.$inferSelect;
type Executor = typeof db | DbTransaction;

async function canonicalGymById(executor: Executor, gymId: number): Promise<GymRow | null> {
  const [gym] = await executor.select().from(dbSchema.gyms).where(eq(dbSchema.gyms.id, gymId)).limit(1);
  return gym ? resolveCanonicalGym(gym, executor) : null;
}

export async function resolveCompGym(
  comp: Pick<CompRow, 'gymId' | 'boardId'>,
  executor: Executor = db,
): Promise<GymRow | null> {
  const ownGym = await canonicalGymById(executor, comp.gymId);
  if (ownGym) {
    return ownGym;
  }
  const [board] = await executor
    .select({ gymId: dbSchema.userBoards.gymId })
    .from(dbSchema.userBoards)
    .where(eq(dbSchema.userBoards.id, comp.boardId))
    .limit(1);
  return board?.gymId ? canonicalGymById(executor, board.gymId) : null;
}
