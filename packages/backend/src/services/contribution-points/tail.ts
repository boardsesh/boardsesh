/**
 * One page of the contribution points worker (plan 5.4 steps 1-4), in one
 * transaction: read up to 1,000 tick changes below the feed horizon and up to
 * 500 outbox keys, bring the tick facts up to date, replan every group they
 * dirty, write the difference and the totals, then move the cursor and clear
 * the outbox keys it replanned. A failure rolls all of it back, so the next
 * run reads the same page again.
 *
 * Modelled on the partner webhook walker (services/partner-webhooks/logbook.ts)
 * with one difference: this cursor never skips. A first run, a changed feed
 * generation or a cursor behind the feed's 90-day prune asks for a full
 * rebuild (`rebuild_cursor`), because pruned change rows can't say which ticks
 * changed, then carries on from the horizon.
 *
 * READ COMMITTED, not the walker's REPEATABLE READ: rows below the horizon are
 * committed and stay visible to every later statement, and the outbox delete
 * must see a key a writer bumped mid-page (`seq` moved), which would be a
 * serialization failure under REPEATABLE READ. The worker is the only writer
 * of every table it changes but the outbox, and `contribution_state` is
 * locked for the page, so a second worker waits instead of writing beside it.
 */
import { and, asc, eq, notLike, or, sql } from 'drizzle-orm';
import { contributionDirty, contributionState, logbookChanges } from '@boardsesh/db/schema';
import { expandChange } from '@boardsesh/contribution-points';
import { db, type Database } from '../../db/client';
import { logger } from '../../utils/logger';
import { readLogbookFeedState, type FeedTransaction, type LogbookFeedPosition } from '../logbook-feed';
import { anonymiseDeletedActors, applyLedgerPlan, type AppliedCounts } from './apply';
import { replanScopes, scopesForGroups } from './replan';
import { syncTickFacts } from './tick-facts';

export const CONTRIBUTION_CHANGE_PAGE_SIZE = 1000;
export const CONTRIBUTION_DIRTY_PAGE_SIZE = 500;

/**
 * `contribution_state.rebuild_cursor` while a full rebuild is wanted and has
 * not started. The rebuild job (#8409 PR 5) picks it up and replaces it with
 * its own position.
 */
export const CONTRIBUTION_REBUILD_REQUESTED = 'requested';

export type ContributionPageResult = AppliedCounts & {
  changes: number;
  dirtyKeys: number;
  groups: number;
  anonymised: number;
  rebuildRequested: boolean;
  hasMore: boolean;
};

type CursorRead = { position: LogbookFeedPosition; horizon: string; rebuildRequested: boolean };

/** Lock the cursor row (creating it on the first run) and decide where this page starts. */
async function readCursor(transaction: FeedTransaction): Promise<CursorRead> {
  const feed = await readLogbookFeedState(transaction);
  const initialized = await transaction
    .insert(contributionState)
    .values({ id: 1, feedGeneration: feed.generation, txid: feed.horizon, seq: '0' })
    .onConflictDoNothing()
    .returning({ id: contributionState.id });
  const [cursor] = await transaction.select().from(contributionState).where(eq(contributionState.id, 1)).for('update');
  const prunedPast =
    BigInt(cursor.txid) < BigInt(feed.prunedThrough.txid) ||
    (cursor.txid === feed.prunedThrough.txid && BigInt(cursor.seq) < BigInt(feed.prunedThrough.seq));
  const stale = initialized.length > 0 || cursor.feedGeneration !== feed.generation || prunedPast;
  if (stale) {
    await transaction
      .update(contributionState)
      .set({
        feedGeneration: feed.generation,
        txid: feed.horizon,
        seq: '0',
        rebuildCursor: cursor.rebuildCursor ?? CONTRIBUTION_REBUILD_REQUESTED,
        updatedAt: sql`now()`,
      })
      .where(eq(contributionState.id, 1));
    return { position: { txid: feed.horizon, seq: '0' }, horizon: feed.horizon, rebuildRequested: true };
  }
  return { position: { txid: cursor.txid, seq: cursor.seq }, horizon: feed.horizon, rebuildRequested: false };
}

async function readChangePage(transaction: FeedTransaction, cursor: CursorRead) {
  return transaction
    .select({
      txid: sql<string>`${logbookChanges.txid}::text`,
      seq: sql<string>`${logbookChanges.seq}::text`,
      tickUuid: logbookChanges.tickUuid,
    })
    .from(logbookChanges)
    .where(
      and(
        sql`${logbookChanges.txid} < ${cursor.horizon}::xid8`,
        sql`(${logbookChanges.txid}, ${logbookChanges.seq}) > (${cursor.position.txid}::xid8, ${cursor.position.seq}::bigint)`,
      ),
    )
    .orderBy(asc(logbookChanges.txid), asc(logbookChanges.seq))
    .limit(CONTRIBUTION_CHANGE_PAGE_SIZE);
}

/** Oldest keys first. Referral keys wait for the referral planner (#8934) and are left unread. */
async function readDirtyPage(transaction: FeedTransaction) {
  return transaction
    .select({ groupKey: contributionDirty.groupKey, seq: contributionDirty.seq })
    .from(contributionDirty)
    .where(notLike(contributionDirty.groupKey, 'referral:%'))
    .orderBy(asc(contributionDirty.seq))
    .limit(CONTRIBUTION_DIRTY_PAGE_SIZE);
}

/** Delete each replanned key only where `seq` is still what this page read; a writer that bumped it keeps its key. */
async function clearDirtyKeys(transaction: FeedTransaction, keys: readonly { groupKey: string; seq: number }[]) {
  if (keys.length === 0) {
    return;
  }
  await transaction
    .delete(contributionDirty)
    .where(
      or(
        ...keys.map(({ groupKey, seq }) =>
          and(eq(contributionDirty.groupKey, groupKey), eq(contributionDirty.seq, seq)),
        ),
      ),
    );
}

export async function runContributionPage(database: Database = db): Promise<ContributionPageResult> {
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`select set_config('statement_timeout', '60s', true), set_config('lock_timeout', '5s', true), set_config('idle_in_transaction_session_timeout', '60s', true)`,
    );
    const cursor = await readCursor(transaction);
    const changes = await readChangePage(transaction, cursor);
    const tickSync = await syncTickFacts(transaction, [...new Set(changes.map((change) => change.tickUuid))]);
    const dirty = await readDirtyPage(transaction);
    const groupKeys = new Set([...tickSync.changes.flatMap(expandChange), ...dirty.map((entry) => entry.groupKey)]);
    const { scopes, deferredKeys, unknownKeys } = scopesForGroups(groupKeys);
    if (unknownKeys.length > 0) {
      logger.warn('[ContributionPoints] Dropped outbox keys no planner reads', { keys: unknownKeys.slice(0, 20) });
    }
    const { plan } = await replanScopes(transaction, scopes);
    const counts = await applyLedgerPlan(transaction, plan);
    const anonymised = await anonymiseDeletedActors(transaction, tickSync.removedFactUserIds);
    const deferred = new Set(deferredKeys);
    await clearDirtyKeys(
      transaction,
      dirty.filter((entry) => !deferred.has(entry.groupKey)),
    );
    const fullPage = changes.length === CONTRIBUTION_CHANGE_PAGE_SIZE;
    const last = changes.at(-1);
    await transaction
      .update(contributionState)
      .set({
        txid: fullPage && last ? last.txid : cursor.horizon,
        seq: fullPage && last ? last.seq : '0',
        updatedAt: sql`now()`,
      })
      .where(eq(contributionState.id, 1));
    return {
      ...counts,
      changes: changes.length,
      dirtyKeys: dirty.length,
      groups: groupKeys.size,
      anonymised,
      rebuildRequested: cursor.rebuildRequested,
      hasMore: fullPage || dirty.length === CONTRIBUTION_DIRTY_PAGE_SIZE,
    };
  });
}
