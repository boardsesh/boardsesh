/**
 * Where a contribution page starts and the tick changes it reads (tail.ts):
 * the cursor row, locked for the page, and the feed checks that turn a gap
 * into a full rebuild (rebuild-cursor.ts).
 */
import { and, asc, eq, sql } from 'drizzle-orm';
import { contributionState, logbookChanges } from '@boardsesh/db/schema';
import {
  positionIsBefore,
  readLogbookFeedState,
  type FeedTransaction,
  type LogbookFeedPosition,
  type LogbookFeedState,
} from '../logbook-feed';
import { REBUILD_REQUESTED, formatRebuildCursor, holdsLedgerWrites, parseRebuildCursor } from './rebuild-cursor';

export const CONTRIBUTION_CHANGE_PAGE_SIZE = 1000;

export type CursorRead = {
  position: LogbookFeedPosition;
  generation: string;
  /** The stored rebuild position this page starts with. */
  rebuildCursor: string | null;
  horizon: string;
  restarted: boolean;
  rebuildPending: boolean;
  /** A rebuild is requested or running: referral progress is recorded silently. */
  rebuildActive: boolean;
};

/** A cursor the feed can no longer serve in full: another generation, or behind the prune. */
function feedGapBehind(cursor: { feedGeneration: string } & LogbookFeedPosition, feed: LogbookFeedState): boolean {
  return (
    cursor.feedGeneration !== feed.generation ||
    positionIsBefore({ txid: cursor.txid, seq: cursor.seq }, feed.prunedThrough)
  );
}

/**
 * A gap starts a rebuild at once, but a requested one stays requested: the
 * launch backfill waits for the dry run and an operator.
 */
function gapRebuildCursor(stored: string | null): string {
  return parseRebuildCursor(stored).state === 'requested' ? REBUILD_REQUESTED : formatRebuildCursor('facts');
}

/** Restart the cursor at the horizon with this rebuild position. */
async function requestRebuild(
  transaction: FeedTransaction,
  feed: LogbookFeedState,
  rebuildCursor: string,
): Promise<CursorRead> {
  await transaction
    .update(contributionState)
    .set({
      feedGeneration: feed.generation,
      txid: feed.horizon,
      seq: '0',
      rebuildCursor,
      updatedAt: sql`now()`,
    })
    .where(eq(contributionState.id, 1));
  return {
    position: { txid: feed.horizon, seq: '0' },
    generation: feed.generation,
    rebuildCursor,
    horizon: feed.horizon,
    restarted: true,
    rebuildPending: true,
    rebuildActive: true,
  };
}

/** Lock the cursor row (creating it on the first run) and decide where this page starts. */
async function readCursor(transaction: FeedTransaction): Promise<CursorRead> {
  const feed = await readLogbookFeedState(transaction);
  const initialized = await transaction
    .insert(contributionState)
    .values({ id: 1, feedGeneration: feed.generation, txid: feed.horizon, seq: '0' })
    .onConflictDoNothing()
    .returning({ id: contributionState.id });
  const [cursor] = await transaction.select().from(contributionState).where(eq(contributionState.id, 1)).for('update');
  if (initialized.length > 0) {
    return requestRebuild(transaction, feed, REBUILD_REQUESTED);
  }
  if (feedGapBehind(cursor, feed)) {
    return requestRebuild(transaction, feed, gapRebuildCursor(cursor.rebuildCursor));
  }
  return {
    position: { txid: cursor.txid, seq: cursor.seq },
    generation: cursor.feedGeneration,
    rebuildCursor: cursor.rebuildCursor,
    horizon: feed.horizon,
    restarted: false,
    rebuildPending: holdsLedgerWrites(cursor.rebuildCursor),
    rebuildActive: parseRebuildCursor(cursor.rebuildCursor).state !== 'idle',
  };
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

/**
 * The cursor and its page of changes, with no change missing. Each READ
 * COMMITTED statement takes its own snapshot, so a prune batch that commits
 * after `readCursor` checked the watermark can delete rows past the cursor
 * before the change read runs. A batch raises the watermark in the transaction
 * that deletes, so a watermark read after the change read sees every delete
 * the change read missed; if the cursor is now behind it, the page is a gap.
 */
export async function readChanges(transaction: FeedTransaction) {
  const cursor = await readCursor(transaction);
  const changes = await readChangePage(transaction, cursor);
  if (cursor.restarted) {
    return { cursor, changes };
  }
  const feed = await readLogbookFeedState(transaction);
  if (!feedGapBehind({ feedGeneration: cursor.generation, ...cursor.position }, feed)) {
    return { cursor, changes };
  }
  return { cursor: await requestRebuild(transaction, feed, gapRebuildCursor(cursor.rebuildCursor)), changes: [] };
}
