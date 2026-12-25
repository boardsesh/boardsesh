/**
 * The keyset pages a full rebuild (and its dry run) walks.
 *
 * A rebuild replans every climber whole, as an earner (rebuild-scopes.ts).
 * So the climbers to visit are everyone who could earn a row, plus everyone
 * who holds or is named by a row that may have to go:
 * - every climber with a fact: a native tick of any status (facts, or live
 *   ticks through the same filter in a dry run). Climbing and rating rows;
 * - every Boardsesh author: setting rows, earned when others send their climbs;
 * - every poster of a beta row;
 * - every earner of a live row of any kind;
 * - every actor any row still names, live or revoked, so the plan phase
 *   sees each closed account a row names and anonymises it (plan 5.5);
 * - every inviter (`referrals.referrer_id`), and every earner of a referral
 *   row, live or revoked, so a stale invite row gets revoked
 *   (`referral-integration.md` 8.3).
 * Each arm reads its own index past the position and stops after one page, so
 * a page costs seven short index scans whatever the table sizes.
 */
import { and, gt, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm';
import { union, type AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  boardBetaLinks,
  boardClimbs,
  boardseshTicks,
  contributionPoints,
  contributionTickFacts,
  contributionTotals,
  referrals,
} from '@boardsesh/db/schema';
import { CONTRIBUTION_KIND_FAMILIES } from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { contributionFactFilter } from './fact-selection';
import type { TickSourceName } from './tick-sources';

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
  const climbers =
    ticksFrom === 'facts'
      ? idArm(transaction, contributionTickFacts.userId, after, limit, undefined)
      : idArm(transaction, boardseshTicks.userId, after, limit, contributionFactFilter());
  const rows = await union(
    climbers,
    idArm(transaction, boardClimbs.userId, after, limit, isNotNull(boardClimbs.userId)),
    idArm(transaction, boardBetaLinks.createdByUserId, after, limit, undefined),
    idArm(transaction, ledger.userId, after, limit, isNull(ledger.revokedAt)),
    idArm(transaction, ledger.actorId, after, limit, undefined),
    idArm(transaction, referrals.referrerId, after, limit, undefined),
    idArm(transaction, ledger.userId, after, limit, inArray(ledger.kind, [...CONTRIBUTION_KIND_FAMILIES.referral])),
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
