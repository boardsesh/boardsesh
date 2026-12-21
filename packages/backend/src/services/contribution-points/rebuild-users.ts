/**
 * The keyset pages a full rebuild (and its dry run) walks.
 *
 * A rebuild replans every climber whole: their sends (setting rows they
 * cause), their ratings and their first beta (rows they earn). So the climbers
 * to visit are everyone who could have a desired row, plus everyone who holds
 * a live row that may have to go:
 * - every climber with a native send (facts, or live ticks in a dry run);
 * - every poster of a beta row;
 * - every actor of a live setting row;
 * - every earner of a live rating or first-beta row.
 * Each arm reads its own index past the position and stops after one page, so
 * a page costs four short index scans whatever the table sizes.
 */
import { and, gt, inArray, isNull, sql, type SQL } from 'drizzle-orm';
import { union, type AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  boardBetaLinks,
  boardseshTicks,
  contributionPoints,
  contributionTickFacts,
  contributionTotals,
} from '@boardsesh/db/schema';
import { SETTING_SEND_KINDS } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { RATING_KINDS } from './apply';
import { nativeSendFilter, type TickSourceName } from './tick-sources';

/** One arm: the distinct ids in `column` past `after`, in order, at most `limit`. */
function idArm(
  transaction: FeedTransaction,
  column: AnyPgColumn,
  after: string,
  limit: number,
  where: SQL | undefined,
) {
  return transaction
    .selectDistinct({ userId: sql<string>`${column}`.as('user_id') })
    .from(column.table)
    .where(and(gt(column, after), where))
    .orderBy(column)
    .limit(limit);
}

function firstPage(rows: readonly { userId: string }[]): string[] {
  return rows.map((row) => row.userId);
}

/** The next climbers a rebuild's plan phase replans, past `after` in id order. */
export async function nextRebuildUserPage(
  transaction: FeedTransaction,
  after: string,
  limit: number,
  ticksFrom: TickSourceName = 'facts',
): Promise<string[]> {
  const ledger = contributionPoints;
  const senders =
    ticksFrom === 'facts'
      ? idArm(transaction, contributionTickFacts.userId, after, limit, undefined)
      : idArm(transaction, boardseshTicks.userId, after, limit, nativeSendFilter());
  const rows = await union(
    senders,
    idArm(transaction, boardBetaLinks.createdByUserId, after, limit, undefined),
    idArm(
      transaction,
      ledger.actorId,
      after,
      limit,
      and(inArray(ledger.kind, [...SETTING_SEND_KINDS]), isNull(ledger.revokedAt)),
    ),
    idArm(
      transaction,
      ledger.userId,
      after,
      limit,
      and(inArray(ledger.kind, [...RATING_KINDS, 'help_first_beta']), isNull(ledger.revokedAt)),
    ),
  )
    .orderBy(sql`user_id`)
    .limit(limit);
  return firstPage(rows);
}

/** The next earners whose totals the rebuild recomputes: anyone with a totals row or a live row. */
export async function nextTotalsUserPage(
  transaction: FeedTransaction,
  after: string,
  limit: number,
): Promise<string[]> {
  const rows = await union(
    idArm(transaction, contributionTotals.userId, after, limit, undefined),
    idArm(transaction, contributionPoints.userId, after, limit, isNull(contributionPoints.revokedAt)),
  )
    .orderBy(sql`user_id`)
    .limit(limit);
  return firstPage(rows);
}
