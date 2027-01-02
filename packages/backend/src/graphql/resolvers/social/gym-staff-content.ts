import { eq } from 'drizzle-orm';
import { gymNotices } from '@boardsesh/db/schema';
import type { DbTransaction } from '../../../db/after-commit';
import { deleteGuestWifi } from './gym-guest-wifi/delete';
import { takeDownNotice } from './gym-notices/take-down';

/**
 * What a gym's staff told its climbers goes when somebody else gets the gym, or nobody has it any
 * more: their notice comes down and their guest Wi-Fi is deleted. Call it in the transaction that
 * moves the gym, under the gym's lock. The next owner never inherits either.
 */
export async function clearStaffContent(tx: DbTransaction, gymId: number, by: string): Promise<void> {
  await takeDownNotice(tx, eq(gymNotices.gymId, gymId), { by, reason: 'admin' });
  await deleteGuestWifi(tx, gymId);
}
