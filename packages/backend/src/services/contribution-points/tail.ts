/**
 * One page of the contribution points worker (plan 5.4 steps 1-4,
 * `science-alignment.md` 6), in one transaction:
 *
 * 1. read up to 1,000 tick changes below the feed horizon, up to 500 outbox
 *    keys, and apart from those the oldest two `canon:` and two
 *    `climb_state:` keys;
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
 * with one difference: this cursor never skips (rebuild-cursor.ts).
 * - The first run creates the cursor at the feed horizon and asks for a full
 *   rebuild (`requested`), which waits for an operator: the launch backfill
 *   runs after the replica dry run (docs/product/contribution-points.md).
 * - A changed feed generation, or a cursor behind the feed's 90-day prune,
 *   starts a full rebuild at once, because pruned change rows can't say which
 *   ticks changed. Such a gap also restarts a rebuild already in progress: the
 *   changes in the gap may sit behind its position, where it would never read
 *   them again. A `requested` rebuild stays requested, still waiting for its
 *   operator. Either way the tail carries on from the horizon.
 *
 * While a rebuild waits or backfills facts (`holdsLedgerWrites`), a page keeps
 * the facts and the cursor up to date but replans nothing: the facts are
 * partial, and planning from them would grant rows the rebuild then takes
 * back. Its plan phase replans everyone afterwards. The page reads and clears
 * only `account:` keys, because closing a deleted account still runs (nothing
 * may name it), and the referral keys (`referral:`, `referral_cohort:`): the
 * referral planner reads only `referrals`, the overrides and the stored
 * cutoff, never a tick fact, so an admin exclusion or veto lands within
 * minutes instead of after a backfill of hours. Every other key stays for the
 * first page that replans again.
 *
 * While any rebuild runs (requested, facts, plan or totals), referral progress
 * is recorded silently: a rebuild credits history silently (spec 4, 6.3), and
 * the tail replanning a cohort before the plan phase reaches it must not turn
 * that history loud.
 *
 * Referral cohorts (`referral-integration.md` 8.3) ride the same page: a
 * `referral:` key expands to its cohorts, a closed account adds the cohorts of
 * every invite row it caused (5.4), the cohorts close over shared invitees
 * (5.3), and their inviters are locked before any ledger row (5.5). Each
 * changed inviter's referral progress is recorded after the diff, loud only
 * for an activation row earned within 48 hours of the cutoff (6.3).
 *
 * Outbox keys come in two kinds: group keys the planners read directly, and
 * source keys (`tick:`, `climb-state:`, `beta:`) that name what a writer
 * changed. Source keys are expanded here (source-keys.ts), against the facts
 * as they stand when the page reads them: a climb-state key becomes its
 * canonical climb's paged `climb_state:` key, the others fact changes.
 *
 * READ COMMITTED, not the walker's REPEATABLE READ: rows below the horizon are
 * committed and stay visible to every later statement, and the outbox delete
 * must see a key a writer bumped mid-page (`seq` moved), which would be a
 * serialization failure under REPEATABLE READ. The one exception is the
 * prune, which can delete rows between the feed check and the change read, so
 * the watermark is checked again after the read (`readChanges`). The worker
 * is the only writer of every table it changes but the outbox, and
 * `contribution_state` is locked for the page, so a second worker waits
 * instead of writing beside it.
 */
import { and, asc, eq, inArray, like, notLike, or, sql, type SQL } from 'drizzle-orm';
import { contributionDirty, contributionState, logbookChanges } from '@boardsesh/db/schema';
import { enqueueContributionDirty, parseContributionSourceKey } from '@boardsesh/db/queries';
import { expandChange, parseGroupKey } from '@boardsesh/contribution-points';
import { db, type Database } from '../../db/client';
import { logger } from '../../utils/logger';
import {
  positionIsBefore,
  readLogbookFeedState,
  type FeedTransaction,
  type LogbookFeedPosition,
  type LogbookFeedState,
} from '../logbook-feed';
import type { AppliedCounts } from './apply';
import {
  anonymiseClosedAccounts,
  closedAccountKey,
  removeClosedAccountFacts,
  splitClosedAccountKeys,
} from './closed-accounts';
import { createBetaReader } from './beta-reader';
import { expandToBucketKeys } from './expansions';
import { createFactReader, unique } from './fact-reader';
import {
  DEFAULT_CONTRIBUTION_PAGE_SIZES,
  expandClimbStatePage,
  keepPagedKey,
  readCanonPage,
  type ContributionPageSizes,
  type PagedEntry,
} from './outbox-pages';
import { REBUILD_REQUESTED, formatRebuildCursor, holdsLedgerWrites, parseRebuildCursor } from './rebuild-cursor';
import { referralCohortsOfActors } from './referral-facts';
import { applyWithReferralProgress, prepareReferralScopes } from './referral-progress';
import { isEmptyScopes, replanScopes, scopesForGroups } from './replan';
import { expandSourceKeys } from './source-keys';
import { syncTickFacts } from './tick-facts';

export const CONTRIBUTION_CHANGE_PAGE_SIZE = 1000;
export const CONTRIBUTION_DIRTY_PAGE_SIZE = 500;

export type ContributionPageResult = AppliedCounts & {
  changes: number;
  dirtyKeys: number;
  groups: number;
  /** Referral cohorts (inviter and signup month) the page replanned. */
  referralCohorts: number;
  anonymised: number;
  /** This page found a gap and asked for a full rebuild. */
  rebuildRequested: boolean;
  /** A rebuild waits to start or is backfilling facts, so this page replanned nothing. */
  rebuildPending: boolean;
  hasMore: boolean;
};

type CursorRead = {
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

const NOTHING_APPLIED: AppliedCounts = { inserted: 0, revoked: 0, superseded: 0, restored: 0 };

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
async function readChanges(transaction: FeedTransaction) {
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

/** `canon:` and `climb_state:` keys, read on their own so a backlog of them never fills a page. */
const PAGED_KEY_PATTERNS = ['canon:%', 'climb\\_state:%'];
/** What a page reads while a rebuild holds ledger writes: account closures and referral replans. */
const HELD_PAGE_KEY_PATTERNS = [`${closedAccountKey('')}%`, 'referral:%', 'referral\\_cohort:%'];

async function readOutboxKeys(transaction: FeedTransaction, where: SQL | undefined, limit: number) {
  return transaction
    .select({ groupKey: contributionDirty.groupKey, seq: contributionDirty.seq, reason: contributionDirty.reason })
    .from(contributionDirty)
    .where(where)
    .orderBy(asc(contributionDirty.seq))
    .limit(limit);
}

type DirtyEntry = Awaited<ReturnType<typeof readOutboxKeys>>[number];

/**
 * Oldest keys first. Paged keys are read apart, one more
 * of each type than a page works, so a long queue of them can't hold back the
 * keys behind it and a page still knows when some are left. While a rebuild
 * is pending, only the keys that close an account or replan a referral cohort.
 */
async function readDirtyPage(
  transaction: FeedTransaction,
  pagedKeys: number,
  heldOnly: boolean,
): Promise<DirtyEntry[]> {
  if (heldOnly) {
    const held = or(...HELD_PAGE_KEY_PATTERNS.map((pattern) => like(contributionDirty.groupKey, pattern)));
    return readOutboxKeys(transaction, held, CONTRIBUTION_DIRTY_PAGE_SIZE);
  }
  const otherKeys = await readOutboxKeys(
    transaction,
    and(...PAGED_KEY_PATTERNS.map((pattern) => notLike(contributionDirty.groupKey, pattern))),
    CONTRIBUTION_DIRTY_PAGE_SIZE,
  );
  const pagedEntries: DirtyEntry[] = [];
  for (const pattern of PAGED_KEY_PATTERNS) {
    pagedEntries.push(...(await readOutboxKeys(transaction, like(contributionDirty.groupKey, pattern), pagedKeys + 1)));
  }
  return [...otherKeys, ...pagedEntries];
}

/**
 * Delete each handled key only where `seq` is still what this page read; a
 * writer that bumped it keeps its key. The keys are locked first, in key order
 * and skipping any a writer holds: that writer is about to bump `seq` (or roll
 * back, leaving a key the next run replans again), and never waiting on it
 * means the page can't deadlock with a writer that locks several keys.
 */
async function clearDirtyKeys(transaction: FeedTransaction, keys: readonly DirtyEntry[]) {
  if (keys.length === 0) {
    return;
  }
  const locked = await transaction
    .select({ groupKey: contributionDirty.groupKey })
    .from(contributionDirty)
    .where(
      or(
        ...keys.map(({ groupKey, seq }) =>
          and(eq(contributionDirty.groupKey, groupKey), eq(contributionDirty.seq, seq)),
        ),
      ),
    )
    .orderBy(asc(contributionDirty.groupKey))
    .for('update', { skipLocked: true });
  if (locked.length > 0) {
    await transaction.delete(contributionDirty).where(
      inArray(
        contributionDirty.groupKey,
        locked.map((row) => row.groupKey),
      ),
    );
  }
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
  /** Keys this version reads nothing for: left in the outbox. */
  leftKeys: string[];
  /** Paged keys over the per-page limit, left for a later page. */
  deferred: number;
  /** Keys read besides the paged ones: a full page of them means more may wait. */
  otherKeys: number;
};

/** The list a `canon:` or `climb_state:` key joins, null for any other key. */
function pagedListOf(page: OutboxPage, parsed: ReturnType<typeof parseGroupKey>) {
  if (parsed?.type === 'canon') {
    return page.canon;
  }
  return parsed?.type === 'climb_state' ? page.climbState : null;
}

function sortOutbox(dirty: readonly DirtyEntry[], pagedKeys: number): OutboxPage {
  const { accountIds, groupEntries } = splitClosedAccountKeys(dirty);
  const page: OutboxPage = {
    accountIds,
    canon: [],
    climbState: [],
    planned: [],
    handled: dirty.filter((entry) => !groupEntries.includes(entry)),
    leftKeys: [],
    deferred: 0,
    otherKeys: dirty.length,
  };
  for (const entry of groupEntries) {
    const parsed = parseGroupKey(entry.groupKey);
    const paged = pagedListOf(page, parsed);
    if (paged) {
      page.otherKeys -= 1;
    }
    if (parseContributionSourceKey(entry.groupKey) !== null) {
      page.planned.push(entry.groupKey);
      page.handled.push(entry);
    } else if (parsed === null) {
      page.leftKeys.push(entry.groupKey);
    } else if (paged && 'climbUuid' in parsed && paged.length < pagedKeys) {
      paged.push({ ...entry, boardType: parsed.boardType, climbUuid: parsed.climbUuid });
      page.handled.push(entry);
    } else if (paged) {
      page.deferred += 1;
    } else {
      page.planned.push(entry.groupKey);
      page.handled.push(entry);
    }
  }
  return page;
}

/**
 * How many times each `climb_angle` key was named: once per change at the
 * climb-angle, since `expandChange` names a key once per change.
 */
function climbAngleChangeCounts(groupKeys: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const groupKey of groupKeys) {
    if (parseGroupKey(groupKey)?.type === 'climb_angle') {
      counts.set(groupKey, (counts.get(groupKey) ?? 0) + 1);
    }
  }
  return counts;
}

/** What a page's replan does with referral progress (referral-progress.ts). */
export type ContributionPageOptions = { contributorsEnabled: boolean };

/**
 * Bucket keys of the expansion keys, then the ledger diff of their buckets.
 * Referral cohorts close over shared invitees and their inviters are locked
 * before the diff reads a ledger row.
 */
async function replanKeys(
  transaction: FeedTransaction,
  groupKeys: readonly string[],
  options: ContributionPageOptions,
  alwaysSilent: boolean,
) {
  const parsed = unique(groupKeys).flatMap((groupKey) => {
    const key = parseGroupKey(groupKey);
    return key ? [key] : [];
  });
  const bucketKeys = await expandToBucketKeys(
    { transaction, reader: createFactReader(transaction), betaReader: createBetaReader(transaction) },
    parsed,
    climbAngleChangeCounts(groupKeys),
  );
  const { scopes } = scopesForGroups(bucketKeys);
  const locked = await prepareReferralScopes(transaction, scopes);
  const referralCohorts = scopes.referral.size;
  if (isEmptyScopes(scopes)) {
    return { counts: NOTHING_APPLIED, groups: bucketKeys.length, referralCohorts };
  }
  const scoped = await replanScopes(transaction, scopes);
  const counts = await applyWithReferralProgress(transaction, scoped, locked, {
    alwaysSilent,
    contributorsEnabled: options.contributorsEnabled,
  });
  return { counts, groups: bucketKeys.length, referralCohorts };
}

export async function runContributionPage(
  database: Database = db,
  pageSizes: ContributionPageSizes = DEFAULT_CONTRIBUTION_PAGE_SIZES,
  options: ContributionPageOptions = { contributorsEnabled: false },
): Promise<ContributionPageResult> {
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`select set_config('statement_timeout', '60s', true), set_config('lock_timeout', '5s', true), set_config('idle_in_transaction_session_timeout', '60s', true)`,
    );
    const { cursor, changes } = await readChanges(transaction);
    const dirty = await readDirtyPage(transaction, pageSizes.pagedKeys, cursor.rebuildPending);
    const outbox = sortOutbox(dirty, pageSizes.pagedKeys);
    if (outbox.leftKeys.length > 0) {
      logger.warn('[ContributionPoints] Left outbox keys for a later page or version', {
        keys: outbox.leftKeys.slice(0, 20),
      });
    }
    // An alias change re-syncs the facts of one page of the climb's ticks; the rest wait in the key.
    // Its first page also replans the climb's beta, which the fact sync never names.
    const keptCursors: { entry: DirtyEntry; cursor: string }[] = [];
    const canonTickUuids: string[] = [];
    const canonGroupKeys: string[] = [];
    for (const entry of outbox.canon) {
      const canonPage = await readCanonPage(transaction, entry, pageSizes.canonTicks);
      canonTickUuids.push(...canonPage.tickUuids);
      canonGroupKeys.push(...canonPage.groupKeys);
      if (canonPage.nextCursor !== null) {
        keptCursors.push({ entry, cursor: canonPage.nextCursor });
      }
    }
    const tickSync = await syncTickFacts(
      transaction,
      unique([...changes.map((change) => change.tickUuid), ...canonTickUuids]),
    );
    const closed = await removeClosedAccountFacts(transaction, [...outbox.accountIds, ...tickSync.removedFactUserIds]);
    let counts = NOTHING_APPLIED;
    let groups = 0;
    let referralCohorts = 0;
    let enqueued = 0;
    if (!cursor.rebuildPending) {
      const reader = createFactReader(transaction);
      for (const entry of outbox.climbState) {
        const climbStatePage = await expandClimbStatePage(transaction, reader, entry, pageSizes.climbStateFacts);
        enqueued += climbStatePage.enqueued;
        if (climbStatePage.nextCursor !== null) {
          keptCursors.push({ entry, cursor: climbStatePage.nextCursor });
        }
      }
      // Source keys (`tick:`, `climb-state:`, `beta:`) become fact changes or paged keys; others pass through.
      const sources = await expandSourceKeys(transaction, outbox.planned);
      // A writer's climb-state key becomes its canonical climb's `climb_state:` key, walked by later pages.
      await enqueueContributionDirty(transaction, sources.climbStateKeys, 'climb_state');
      enqueued += sources.climbStateKeys.length;
      const replanned = await replanKeys(
        transaction,
        [
          ...[...tickSync.changes, ...closed.changes, ...sources.changes].flatMap(expandChange),
          ...tickSync.blockerGroupKeys,
          ...sources.groupKeys,
          ...canonGroupKeys,
          // A closed invitee's cohorts revoke its rows and move later invitees up (5.4).
          ...(await referralCohortsOfActors(transaction, closed.userIds)),
        ],
        options,
        cursor.rebuildActive,
      );
      counts = replanned.counts;
      groups = replanned.groups;
      referralCohorts = replanned.referralCohorts;
    } else if (outbox.planned.length > 0) {
      // Held page: only referral keys were read; they plan from `referrals` alone, never tick facts.
      const replanned = await replanKeys(transaction, outbox.planned, options, true);
      ({ counts, groups, referralCohorts } = replanned);
    }
    const closedRows = await anonymiseClosedAccounts(transaction, closed.userIds);
    await clearDirtyKeys(transaction, outbox.handled);
    for (const { entry, cursor: nextCursor } of keptCursors) {
      await keepPagedKey(transaction, entry.groupKey, entry.seq, nextCursor);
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
      referralCohorts,
      anonymised: closedRows.anonymised,
      rebuildRequested: cursor.restarted,
      rebuildPending: cursor.rebuildPending,
      // A full outbox page of keys left for another version is not more work for this one.
      hasMore:
        fullPage ||
        keptCursors.length > 0 ||
        enqueued > 0 ||
        outbox.deferred > 0 ||
        (outbox.otherKeys === CONTRIBUTION_DIRTY_PAGE_SIZE && outbox.handled.length > 0),
    };
  });
}
