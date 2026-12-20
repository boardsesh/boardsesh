import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import type { DbInstance } from '@boardsesh/db/client';
import {
  accountEmailProofs,
  accountEmailRequests,
  authEmailVerificationTokens,
  authPasswordRecoveryTokens,
  users,
} from '@boardsesh/db/schema/auth';
import { lockIdentityManifest } from '../current-store/foundation-context';
import { transactionSettings } from '../current-store/command-context';

/** Only consumed, UID-bound receipts issued during this user's lifetime qualify.
 * No inference from the old timestamp, a provider link or a mailed-but-unused token.
 * Read one page at a time, never overwrite newer evidence or change an identity. */
export async function importAccountEmailProofs(database: DbInstance, apply: boolean) {
  const seen = new Set<string>();
  let imported = 0;
  for (const receipts of [authEmailVerificationTokens, authPasswordRecoveryTokens]) {
    const source = receipts === authEmailVerificationTokens ? 'confirmation' : 'reset';
    let cursor = '';
    for (;;) {
      const page = await database.transaction(async (transaction) => {
        await transactionSettings(transaction);
        if (apply) {
          await lockIdentityManifest(transaction);
        }
        const query = transaction
          .select({
            userId: users.id,
            email: users.email,
            delivered: receipts.deliveredEmail,
            normalized: receipts.normalizedEmail,
            consumedAt: receipts.consumedAt,
            hash: receipts.tokenHash,
          })
          .from(receipts)
          .innerJoin(users, eq(receipts.userId, users.id))
          .leftJoin(accountEmailProofs, eq(accountEmailProofs.userId, users.id))
          .where(
            and(
              gt(receipts.tokenHash, cursor),
              isNotNull(receipts.consumedAt),
              isNull(receipts.supersededAt),
              lte(users.createdAt, receipts.issuedAt),
              lte(receipts.issuedAt, receipts.consumedAt),
              lte(receipts.consumedAt, receipts.expiresAt),
              isNull(accountEmailProofs.userId),
            ),
          )
          .orderBy(asc(receipts.tokenHash))
          .limit(200);
        const rows = await (apply ? query.for('update', { of: users }) : query);
        for (const row of rows) {
          if (
            !row.consumedAt ||
            seen.has(row.userId) ||
            !row.normalized ||
            normalizeAccountEmail(row.email) !== row.normalized ||
            normalizeAccountEmail(row.delivered) !== row.normalized
          ) {
            continue;
          }
          seen.add(row.userId);
          if (apply) {
            const saved = await transaction
              .insert(accountEmailProofs)
              .values({
                userId: row.userId,
                email: row.normalized,
                verifiedAt: row.consumedAt,
                source,
              })
              .onConflictDoNothing()
              .returning({ userId: accountEmailProofs.userId });
            imported += saved.length;
          }
        }
        return rows.at(-1)?.hash;
      });
      if (!page) {
        break;
      }
      cursor = page;
    }
  }
  return { eligible: seen.size, imported };
}

/** No link can still be confirmed once the database clock passes expiry. */
export async function pruneAccountEmailRequests(database: DbInstance) {
  return database.transaction(async (transaction) => {
    await transactionSettings(transaction);
    const expired = transaction
      .select({ hash: accountEmailRequests.tokenHash })
      .from(accountEmailRequests)
      .where(lte(accountEmailRequests.expiresAt, sql`clock_timestamp()`))
      .orderBy(asc(accountEmailRequests.expiresAt))
      .limit(1000)
      .for('update', { skipLocked: true });
    const removed = await transaction
      .delete(accountEmailRequests)
      .where(inArray(accountEmailRequests.tokenHash, expired))
      .returning({ id: accountEmailRequests.userId });
    return removed.length;
  });
}
