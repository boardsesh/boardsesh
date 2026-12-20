import 'server-only';
import { and, eq, inArray, isNull, or } from 'drizzle-orm';
import { boardClimbs } from '@boardsesh/db/schema';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { getPool } from '../db/db';
import { withReadDeadline } from '../db/read-deadline';
import { remainingReadBudgetMs } from '../db/request-read-budget';
import type { BoardName } from '../types';

/** Check the primary at admission, including every rendered recommendation.
 * Deleted accounts can leave user_id null, so check authorship independently.
 */
export async function arePublicCatalogueClimbs(board: string, uuids: string[], budgetMs: number) {
  const query = new QueryBuilder()
    .select({ uuid: boardClimbs.uuid })
    .from(boardClimbs)
    .where(
      and(
        eq(boardClimbs.boardType, board as BoardName),
        inArray(boardClimbs.uuid, uuids),
        eq(boardClimbs.isListed, true),
        eq(boardClimbs.isHidden, false),
        or(isNull(boardClimbs.isDraft), eq(boardClimbs.isDraft, false)),
        isNull(boardClimbs.userId),
        eq(boardClimbs.isBoardseshAuthored, false),
      ),
    )
    .toSQL();
  const pool = getPool();
  const rows = await withReadDeadline(
    'public-climb-cache-admission',
    pool.unsafe(query.sql, query.params as Parameters<typeof pool.unsafe>[1]),
    Math.min(budgetMs, remainingReadBudgetMs()),
  );
  return rows.length === uuids.length;
}
