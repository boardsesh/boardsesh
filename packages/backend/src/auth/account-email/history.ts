import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, sql } from 'drizzle-orm';
import { normalizeAccountEmail } from '@boardsesh/auth-protocol/account-email';
import type { DbInstance } from '@boardsesh/db/client';
import {
  accountEmailProofs as proofs,
  accountEmailRequests as requests,
  authEmailVerificationTokens,
  authPasswordRecoveryTokens,
  users,
} from '@boardsesh/db/schema/auth';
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
          .leftJoin(proofs, eq(proofs.userId, users.id))
          .where(
            and(
              gt(receipts.tokenHash, cursor),
              isNotNull(receipts.consumedAt),
              isNull(receipts.supersededAt),
              lte(users.createdAt, receipts.issuedAt),
              lte(receipts.issuedAt, receipts.consumedAt),
              lte(receipts.consumedAt, receipts.expiresAt),
              isNull(proofs.userId),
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
              .insert(proofs)
              .values({
                userId: row.userId,
                email: row.normalized,
                verifiedAt: row.consumedAt,
                source,
              })
              .onConflictDoNothing()
              .returning({ userId: proofs.userId });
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
      .select({ hash: requests.tokenHash })
      .from(requests)
      .where(lte(requests.expiresAt, sql`clock_timestamp()`))
      .orderBy(asc(requests.expiresAt))
      .limit(1000)
      .for('update', { skipLocked: true });
    const removed = await transaction
      .delete(requests)
      .where(inArray(requests.tokenHash, expired))
      .returning({ id: requests.userId });
    return removed.length;
  });
}
