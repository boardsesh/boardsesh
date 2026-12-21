/**
 * The full rebuild of the contribution ledger from source data (#8409, plan
 * 5.4 "Cursor safety" and 5.8 "Backfill"). It runs inside the worker job, one
 * page per transaction after each tail page, so the ledger keeps one writer.
 * Its position is `contribution_state.rebuild_cursor` (rebuild-cursor.ts):
 *
 * 1. **facts**: walk `boardsesh_ticks` by uuid, 2,000 ticks a page, upsert
 *    `contribution_tick_facts` for the native flashes and sends among them,
 *    and delete every fact in the page's uuid range whose tick is gone or no
 *    longer a native send.
 *    Ticks that change behind the walk reach the facts through the tail.
 * 2. **plan**: walk every climber who could hold or cause a row
 *    (rebuild-users.ts), 200 a page, and replan each whole with the same
 *    planners and closures as the incremental path, then anonymise any row
 *    still naming an account that is gone.
 * 3. **totals**: recompute `contribution_totals` from the live rows, 1,000
 *    earners a page, and count the rows that had drifted.
 *
 * A rebuild never deletes a ledger row: a row nothing wants is revoked, an
 * exact revoked match is restored, and a changed one is superseded, as in
 * every worker page. A rebuild over a correct ledger writes nothing.
 */
import { and, eq, gt, inArray, isNull, lte, notExists, sql } from 'drizzle-orm';
import {
  boardseshTicks,
  contributionPoints,
  contributionState,
  contributionTickFacts,
  contributionTotals,
} from '@boardsesh/db/schema';
import { db, type Database } from '../../db/client';
import type { FeedTransaction } from '../logbook-feed';
import { applyLedgerPlan, type AppliedCounts } from './apply';
import { anonymiseClosedAccounts, closedAccountIds } from './closed-accounts';
import { formatRebuildCursor, parseRebuildCursor, type RebuildCursor, type RebuildPhase } from './rebuild-cursor';
import { nextRebuildUserPage, nextTotalsUserPage } from './rebuild-users';
import { planScopes, userScopes } from './replan';
import { nativeSendFilter } from './tick-sources';
import { upsertTickFacts } from './tick-facts';

export const REBUILD_TICK_PAGE_SIZE = 2000;
export const REBUILD_USER_PAGE_SIZE = 200;
export const REBUILD_TOTALS_PAGE_SIZE = 1000;

export type RebuildPageResult = AppliedCounts & {
  /** The phase this page ran, or the waiting state when none ran. */
  phase: RebuildPhase | 'idle' | 'requested';
  /** Ticks, climbers or earners the page walked. */
  processed: number;
  anonymised: number;
  totalsCorrected: number;
  /** True while the rebuild has more pages, and on the page that finishes it. */
  hasMore: boolean;
};

const NOTHING: Omit<RebuildPageResult, 'phase' | 'hasMore'> = {
  inserted: 0,
  revoked: 0,
  superseded: 0,
  restored: 0,
  processed: 0,
  anonymised: 0,
  totalsCorrected: 0,
};

type PhaseStep = Omit<RebuildPageResult, 'phase' | 'hasMore'> & { next: string | null };

/**
 * A page is the next 2,000 ticks of any kind, a walk of the uuid index alone:
 * filtering to native sends in the walk would read the heap of every imported
 * tick and attempt until 2,000 matched, with no bound on a page's cost. The
 * upsert picks the native sends among them.
 */
async function factsPage(transaction: FeedTransaction, after: string): Promise<PhaseStep> {
  const page = await transaction
    .select({ uuid: boardseshTicks.uuid })
    .from(boardseshTicks)
    .where(gt(boardseshTicks.uuid, after))
    .orderBy(boardseshTicks.uuid)
    .limit(REBUILD_TICK_PAGE_SIZE);
  const uuids = page.map((tick) => tick.uuid);
  if (uuids.length > 0) {
    await upsertTickFacts(transaction, uuids);
  }
  const last = uuids.length === REBUILD_TICK_PAGE_SIZE ? uuids[uuids.length - 1] : null;
  const facts = contributionTickFacts;
  await transaction.delete(facts).where(
    and(
      gt(facts.tickUuid, after),
      last === null ? undefined : lte(facts.tickUuid, last),
      notExists(
        transaction
          .select({ uuid: boardseshTicks.uuid })
          .from(boardseshTicks)
          .where(and(eq(boardseshTicks.uuid, facts.tickUuid), nativeSendFilter())),
      ),
    ),
  );
  return {
    ...NOTHING,
    processed: uuids.length,
    next: last === null ? formatRebuildCursor('plan') : formatRebuildCursor('facts', last),
  };
}

async function planPage(transaction: FeedTransaction, after: string): Promise<PhaseStep> {
  const userIds = await nextRebuildUserPage(transaction, after, REBUILD_USER_PAGE_SIZE);
  if (userIds.length === 0) {
    return { ...NOTHING, next: formatRebuildCursor('totals') };
  }
  const { plan } = await planScopes(transaction, userScopes(userIds));
  const counts = await applyLedgerPlan(transaction, plan);
  const closed = await anonymiseClosedAccounts(transaction, await closedAccountIds(transaction, userIds));
  return {
    ...NOTHING,
    ...counts,
    revoked: counts.revoked + closed.revoked,
    anonymised: closed.anonymised,
    processed: userIds.length,
    next: formatRebuildCursor('plan', userIds[userIds.length - 1]),
  };
}

const sumOf = (category: string) =>
  sql<number>`coalesce(sum(${contributionPoints.points}) filter (where ${contributionPoints.category} = ${category}), 0)::int`;

async function totalsPage(transaction: FeedTransaction, after: string): Promise<PhaseStep> {
  const userIds = await nextTotalsUserPage(transaction, after, REBUILD_TOTALS_PAGE_SIZE);
  if (userIds.length === 0) {
    return { ...NOTHING, next: null };
  }
  const sums = await transaction
    .select({
      userId: contributionPoints.userId,
      lifetimePoints: sql<number>`coalesce(sum(${contributionPoints.points}), 0)::int`,
      helpPoints: sumOf('help'),
      settingPoints: sumOf('setting'),
      communityPoints: sumOf('community'),
    })
    .from(contributionPoints)
    .where(and(inArray(contributionPoints.userId, userIds), isNull(contributionPoints.revokedAt)))
    .groupBy(contributionPoints.userId);
  const sumsByUser = new Map(sums.map((row) => [row.userId, row]));
  const totals = contributionTotals;
  const corrected = await transaction
    .insert(totals)
    .values(
      userIds.map(
        (userId) =>
          sumsByUser.get(userId) ?? { userId, lifetimePoints: 0, helpPoints: 0, settingPoints: 0, communityPoints: 0 },
      ),
    )
    .onConflictDoUpdate({
      target: totals.userId,
      set: {
        lifetimePoints: sql`excluded.lifetime_points`,
        helpPoints: sql`excluded.help_points`,
        settingPoints: sql`excluded.setting_points`,
        communityPoints: sql`excluded.community_points`,
        updatedAt: sql`now()`,
      },
      setWhere: sql`(${totals.lifetimePoints}, ${totals.helpPoints}, ${totals.settingPoints}, ${totals.communityPoints})
        IS DISTINCT FROM (excluded.lifetime_points, excluded.help_points, excluded.setting_points, excluded.community_points)`,
    })
    .returning({ userId: totals.userId });
  return {
    ...NOTHING,
    processed: userIds.length,
    totalsCorrected: corrected.length,
    next: formatRebuildCursor('totals', userIds[userIds.length - 1]),
  };
}

const PHASE_STEPS: Record<RebuildPhase, (transaction: FeedTransaction, after: string) => Promise<PhaseStep>> = {
  facts: factsPage,
  plan: planPage,
  totals: totalsPage,
};

/** Run one page of a rebuild that is running. A waiting or absent rebuild does nothing. */
export async function runRebuildPage(database: Database = db): Promise<RebuildPageResult> {
  return database.transaction(async (transaction) => {
    await transaction.execute(
      sql`select set_config('statement_timeout', '60s', true), set_config('lock_timeout', '5s', true), set_config('idle_in_transaction_session_timeout', '60s', true)`,
    );
    const [state] = await transaction
      .select({ rebuildCursor: contributionState.rebuildCursor })
      .from(contributionState)
      .where(eq(contributionState.id, 1))
      .for('update');
    const cursor = parseRebuildCursor(state?.rebuildCursor ?? null);
    if (cursor.state !== 'running') {
      return { ...NOTHING, phase: cursor.state, hasMore: false };
    }
    const { next, ...step } = await PHASE_STEPS[cursor.phase](transaction, cursor.after);
    await transaction
      .update(contributionState)
      .set({ rebuildCursor: next, updatedAt: sql`now()` })
      .where(eq(contributionState.id, 1));
    return { ...step, phase: cursor.phase, hasMore: true };
  });
}

/**
 * `cursor` is null before the worker's first run has created the cursor row.
 * `factsIncomplete` marks a plan-only start refused because the facts are not
 * whole yet; the cursor is left as it was.
 */
export type RebuildStatus = { started: boolean; cursor: RebuildCursor | null; factsIncomplete?: true };

/** The facts are whole: no rebuild wants them, or one is already past its facts phase. */
function factsAreComplete(cursor: RebuildCursor): boolean {
  return cursor.state === 'idle' || (cursor.state === 'running' && cursor.phase !== 'facts');
}

/**
 * Start a full rebuild from its first phase, or from the plan phase when the
 * facts are known to be right (a planner change). The worker picks it up at
 * its next run, within a minute. Before the worker's first run there is no
 * cursor yet; that run asks for the rebuild itself, and this call starts
 * nothing. A plan-only start over a `requested` rebuild or a facts walk is
 * refused: planning from partial facts would turn ledger writes back on with
 * nothing left to finish the facts.
 */
export async function startContributionRebuild(
  database: Database,
  options: { planOnly?: boolean } = {},
): Promise<RebuildStatus> {
  return database.transaction(async (transaction) => {
    const [state] = await transaction
      .select({ rebuildCursor: contributionState.rebuildCursor })
      .from(contributionState)
      .where(eq(contributionState.id, 1))
      .for('update');
    if (!state) {
      return { started: false, cursor: null };
    }
    const current = parseRebuildCursor(state.rebuildCursor);
    if (options.planOnly && !factsAreComplete(current)) {
      return { started: false, cursor: current, factsIncomplete: true };
    }
    const rebuildCursor = formatRebuildCursor(options.planOnly ? 'plan' : 'facts');
    await transaction
      .update(contributionState)
      .set({ rebuildCursor, updatedAt: sql`now()` })
      .where(eq(contributionState.id, 1));
    return { started: true, cursor: parseRebuildCursor(rebuildCursor) };
  });
}

export async function readContributionRebuild(database: Database): Promise<RebuildCursor | null> {
  const [state] = await database
    .select({ rebuildCursor: contributionState.rebuildCursor })
    .from(contributionState)
    .where(eq(contributionState.id, 1));
  return state ? parseRebuildCursor(state.rebuildCursor) : null;
}
