/**
 * One page of the contribution points worker (plan 5.4 steps 1-4,
 * `science-alignment.md` 6), in one transaction:
 *
 * 1. read up to 1,000 tick changes below the feed horizon and up to 500
 *    outbox keys;
 * 2. bring the facts and blockers of the changed ticks up to date, with one
 *    page of the ticks each `canon:` key names (outbox-pages.ts);
 * 3. turn every fact change, blocker change and outbox key into expansion
 *    keys, expand those into bucket keys (expansions.ts), and replan each
 *    (earner, family, bucket) they name; a `climb_state:` key writes one page
 *    of its bucket keys back to the outbox instead;
 * 4. write the difference and the totals, close deleted accounts, move the
 *    cursor, and clear the outbox keys it handled.
 *
 * A failure rolls all of it back, so the next run reads the same page again.
 *
 * Modelled on the partner webhook walker (services/partner-webhooks/logbook.ts)
 * with one difference: this cursor never skips. A first run, a changed feed
 * generation or a cursor behind the feed's 90-day prune asks for a full
 * rebuild (`rebuild_cursor = 'requested'`), because pruned change rows can't
 * say which ticks changed, then carries on from the horizon. Such a gap also
 * restarts a rebuild already in progress: the changes in the gap may sit
 * behind its position, where it would never read them again.
 *
 * While `rebuild_cursor` is set, a page keeps the facts and the cursor up to
 * date and clears the outbox, but replans nothing: the facts are partial until
 * the rebuild (#8409 PR 5) backfills them, and planning from partial facts
 * would grant rows the rebuild then takes back. Closing a deleted account
 * still runs, because nothing may name it.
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
import { expandChange, parseGroupKey } from '@boardsesh/contribution-points';
import { db, type Database } from '../../db/client';
import { logger } from '../../utils/logger';
import {
  positionIsBefore,
  readLogbookFeedState,
  type FeedTransaction,
  type LogbookFeedPosition,
} from '../logbook-feed';
import { applyLedgerPlan, type AppliedCounts } from './apply';
import { anonymiseClosedAccounts, removeClosedAccountFacts, splitClosedAccountKeys } from './closed-accounts';
import { createBetaReader } from './beta-reader';
import { expandToBucketKeys } from './expansions';
import { createFactReader, unique } from './fact-reader';
import {
  expandClimbStatePage,
  keepPagedKey,
  PAGED_KEYS_PER_PAGE,
  readCanonPage,
  type PagedEntry,
} from './outbox-pages';
import { isEmptyScopes, replanScopes, scopesForGroups } from './replan';
import { syncTickFacts } from './tick-facts';

export const CONTRIBUTION_CHANGE_PAGE_SIZE = 1000;
export const CONTRIBUTION_DIRTY_PAGE_SIZE = 500;

/**
 * `contribution_state.rebuild_cursor` while a full rebuild is wanted and has
 * not started. The rebuild job (#8409 PR 5) picks it up, replaces it with its
 * own position, and clears it once the facts are backfilled and replanned.
 */
export const CONTRIBUTION_REBUILD_REQUESTED = 'requested';

export type ContributionPageResult = AppliedCounts & {
  changes: number;
  dirtyKeys: number;
  groups: number;
  anonymised: number;
  /** This page found a gap and asked for a full rebuild. */
  rebuildRequested: boolean;
  /** A rebuild is wanted or running, so this page replanned nothing. */
  rebuildPending: boolean;
  hasMore: boolean;
};

type CursorRead = {
  position: LogbookFeedPosition;
  horizon: string;
  restarted: boolean;
  rebuildPending: boolean;
};

const NOTHING_APPLIED: AppliedCounts = { inserted: 0, revoked: 0, superseded: 0, restored: 0 };

/** Lock the cursor row (creating it on the first run) and decide where this page starts. */
async function readCursor(transaction: FeedTransaction): Promise<CursorRead> {
  const feed = await readLogbookFeedState(transaction);
  const initialized = await transaction
    .insert(contributionState)
    .values({ id: 1, feedGeneration: feed.generation, txid: feed.horizon, seq: '0' })
    .onConflictDoNothing()
    .returning({ id: contributionState.id });
  const [cursor] = await transaction.select().from(contributionState).where(eq(contributionState.id, 1)).for('update');
  const stale =
    initialized.length > 0 ||
    cursor.feedGeneration !== feed.generation ||
    positionIsBefore({ txid: cursor.txid, seq: cursor.seq }, feed.prunedThrough);
  if (stale) {
    await transaction
      .update(contributionState)
      .set({
        feedGeneration: feed.generation,
        txid: feed.horizon,
        seq: '0',
        rebuildCursor: CONTRIBUTION_REBUILD_REQUESTED,
        updatedAt: sql`now()`,
      })
      .where(eq(contributionState.id, 1));
    return { position: { txid: feed.horizon, seq: '0' }, horizon: feed.horizon, restarted: true, rebuildPending: true };
  }
  return {
    position: { txid: cursor.txid, seq: cursor.seq },
    horizon: feed.horizon,
    restarted: false,
    rebuildPending: cursor.rebuildCursor !== null,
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

/** Oldest keys first. Referral keys wait for the referral planner (#8934), left unread so they never fill a page. */
async function readDirtyPage(transaction: FeedTransaction) {
  return transaction
    .select({ groupKey: contributionDirty.groupKey, seq: contributionDirty.seq, reason: contributionDirty.reason })
    .from(contributionDirty)
    .where(notLike(contributionDirty.groupKey, 'referral%'))
    .orderBy(asc(contributionDirty.seq))
    .limit(CONTRIBUTION_DIRTY_PAGE_SIZE);
}

type DirtyEntry = Awaited<ReturnType<typeof readDirtyPage>>[number];

/** Delete each handled key only where `seq` is still what this page read; a writer that bumped it keeps its key. */
async function clearDirtyKeys(transaction: FeedTransaction, keys: readonly DirtyEntry[]) {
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

type OutboxPage = {
  accountIds: string[];
  /** Keys whose rows are read in pages (outbox-pages.ts); at most `PAGED_KEYS_PER_PAGE` of each. */
  canon: (PagedEntry & DirtyEntry)[];
  climbState: (PagedEntry & DirtyEntry)[];
  /** Bucket and expansion keys the planners read. */
  planned: string[];
  /** Handled by this page: cleared once it commits. */
  handled: DirtyEntry[];
  /** Keys this version reads nothing for, or paged keys over the per-page limit: left in the outbox. */
  leftKeys: string[];
  /** Paged keys over the per-page limit, so a later page has work. */
  deferred: number;
};

/** The list a `canon:` or `climb_state:` key joins, null for any other key. */
function pagedListOf(page: OutboxPage, parsed: ReturnType<typeof parseGroupKey>) {
  if (parsed?.type === 'canon') {
    return page.canon;
  }
  return parsed?.type === 'climb_state' ? page.climbState : null;
}

function sortOutbox(dirty: readonly DirtyEntry[]): OutboxPage {
  const { accountIds, groupEntries } = splitClosedAccountKeys(dirty);
  const page: OutboxPage = {
    accountIds,
    canon: [],
    climbState: [],
    planned: [],
    handled: dirty.filter((entry) => !groupEntries.includes(entry)),
    leftKeys: [],
    deferred: 0,
  };
  for (const entry of groupEntries) {
    const parsed = parseGroupKey(entry.groupKey);
    const paged = pagedListOf(page, parsed);
    if (parsed === null || parsed.type === 'referral' || parsed.type === 'referral_cohort') {
      page.leftKeys.push(entry.groupKey);
    } else if (paged && 'climbUuid' in parsed && paged.length < PAGED_KEYS_PER_PAGE) {
      paged.push({ ...entry, boardType: parsed.boardType, climbUuid: parsed.climbUuid });
      page.handled.push(entry);
    } else if (paged) {
      page.leftKeys.push(entry.groupKey);
      page.deferred += 1;
    } else {
      page.planned.push(entry.groupKey);
      page.handled.push(entry);
    }
  }
  return page;
}

/** Bucket keys of the expansion keys, then the ledger diff of their buckets. */
async function replanKeys(transaction: FeedTransaction, groupKeys: Iterable<string>) {
  const parsed = unique(groupKeys).flatMap((groupKey) => {
    const key = parseGroupKey(groupKey);
    return key ? [key] : [];
  });
  const bucketKeys = await expandToBucketKeys(
    { transaction, reader: createFactReader(transaction), betaReader: createBetaReader(transaction) },
    parsed,
  );
  const { scopes } = scopesForGroups(bucketKeys);
  const counts = isEmptyScopes(scopes)
    ? NOTHING_APPLIED
    : await applyLedgerPlan(transaction, await replanScopes(transaction, scopes));
  return { counts, groups: bucketKeys.length };
}

export async function runContributionPage(database: Database = db): Promise<ContributionPageResult> {
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`select set_config('statement_timeout', '60s', true), set_config('lock_timeout', '5s', true), set_config('idle_in_transaction_session_timeout', '60s', true)`,
    );
    const cursor = await readCursor(transaction);
    const changes = await readChangePage(transaction, cursor);
    const dirty = await readDirtyPage(transaction);
    const outbox = sortOutbox(dirty);
    if (outbox.leftKeys.length > 0) {
      logger.warn('[ContributionPoints] Left outbox keys for a later page or version', {
        keys: outbox.leftKeys.slice(0, 20),
      });
    }
    // An alias change re-syncs facts even during a rebuild, which reads the facts it leaves behind.
    const keptCursors: { groupKey: string; cursor: string }[] = [];
    const canonTickUuids: string[] = [];
    for (const entry of outbox.canon) {
      const canonPage = await readCanonPage(transaction, entry);
      canonTickUuids.push(...canonPage.tickUuids);
      if (canonPage.nextCursor !== null) {
        keptCursors.push({ groupKey: entry.groupKey, cursor: canonPage.nextCursor });
      }
    }
    const tickSync = await syncTickFacts(
      transaction,
      unique([...changes.map((change) => change.tickUuid), ...canonTickUuids]),
    );
    const closed = await removeClosedAccountFacts(transaction, [...outbox.accountIds, ...tickSync.removedFactUserIds]);
    let counts = NOTHING_APPLIED;
    let groups = 0;
    let enqueued = 0;
    if (!cursor.rebuildPending) {
      const reader = createFactReader(transaction);
      for (const entry of outbox.climbState) {
        const climbStatePage = await expandClimbStatePage(transaction, reader, entry);
        enqueued += climbStatePage.enqueued;
        if (climbStatePage.nextCursor !== null) {
          keptCursors.push({ groupKey: entry.groupKey, cursor: climbStatePage.nextCursor });
        }
      }
      const replanned = await replanKeys(transaction, [
        ...[...tickSync.changes, ...closed.changes].flatMap(expandChange),
        ...tickSync.blockerGroupKeys,
        ...outbox.planned,
      ]);
      counts = replanned.counts;
      groups = replanned.groups;
    }
    const closedRows = await anonymiseClosedAccounts(transaction, closed.userIds);
    await clearDirtyKeys(transaction, outbox.handled);
    for (const { groupKey, cursor: nextCursor } of keptCursors) {
      await keepPagedKey(transaction, groupKey, nextCursor);
    }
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
      revoked: counts.revoked + closedRows.revoked,
      changes: changes.length,
      dirtyKeys: dirty.length,
      groups,
      anonymised: closedRows.anonymised,
      rebuildRequested: cursor.restarted,
      rebuildPending: cursor.rebuildPending,
      // A full outbox page of keys left for another version is not more work for this one.
      hasMore:
        fullPage ||
        keptCursors.length > 0 ||
        enqueued > 0 ||
        outbox.deferred > 0 ||
        (dirty.length === CONTRIBUTION_DIRTY_PAGE_SIZE && outbox.handled.length > 0),
    };
  });
}
