import { eq } from 'drizzle-orm';
import { gymGuestWifi } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../../db/after-commit';

/**
 * Deletes a gym's network and its password, and gives back whether there was one. Never hide it
 * instead: a hidden row leaves a password behind for the gym's next owner. Hold the gym's lock.
 */
export async function deleteGuestWifi(tx: DbTransaction, gymId: number): Promise<boolean> {
  const deleted = await tx
    .delete(gymGuestWifi)
    .where(eq(gymGuestWifi.gymId, gymId))
    .returning({ gymId: gymGuestWifi.gymId });
  return deleted.length > 0;
}
