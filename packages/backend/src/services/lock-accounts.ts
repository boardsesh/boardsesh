import { inArray } from 'drizzle-orm';
import { users } from '@boardsesh/db/schema';
import type { DbTransaction } from '../db/after-commit';

/**
 * These accounts, held until the transaction ends. They can't be deleted meanwhile.
 * A new name or picture doesn't wait for this, but signing out or a new password
 * does, because those lock the account themselves: never call anything outside the
 * database while it is held. Null is an account that is gone already.
 *
 * Start every write about a report with this, for everybody it writes about: who it
 * is about, who reported, who gets a notice, and the admin. Deleting an account locks
 * it before its reports, and the other way around the two would wait for each other.
 * For the same reason it is always in one order, so one call has to name them all.
 */
export async function lockAccounts(tx: DbTransaction, ids: readonly (string | null | undefined)[]) {
  const people = ids.filter((id) => id != null);
  await tx.select({ id: users.id }).from(users).where(inArray(users.id, people)).orderBy(users.id).for('key share');
}
