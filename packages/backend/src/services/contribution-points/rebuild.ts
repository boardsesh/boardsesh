/**
 * The full rebuild of the contribution ledger from source data (#8409, plan
 * 5.4 "Cursor safety" and 5.8 "Backfill"; `science-alignment.md` 8, PR 5).
 * It runs inside the worker job, one page per transaction after each tail
 * page, so the ledger keeps one writer. Its position is
 * `contribution_state.rebuild_cursor` (rebuild-cursor.ts):
 *
 * 1. **facts**: walk `boardsesh_ticks` by uuid, 2,000 ticks a page, and sync
 *    them exactly as the tail does (tick-facts.ts): native ticks of any status
 *    become `contribution_tick_facts`, each with its canonical climb, and
 *    imported sends on a pair with a native send become
 *    `contribution_send_blockers`. Then delete every fact and blocker in the
 *    page's uuid range whose tick is gone or no longer qualifies. Ticks that
 *    change behind the walk reach the copies through the tail.
 * 2. **plan**: walk every climber who could earn or hold a row
 *    (rebuild-users.ts), 200 a page, and replan every bucket of each
 *    (rebuild-scopes.ts) with the same planners and closures as the
 *    incremental path, then anonymise any row still naming an account that
 *    is gone. Grades are read as they are now, as every worker page reads
 *    them, so nothing about them is kept between phases.
 * 3. **totals**: recompute `contribution_totals` from the live rows, 1,000
 *    earners a page, and count the rows that had drifted.
 *
 * A rebuild never deletes a ledger row: a row nothing wants is revoked, an
 * exact revoked match is restored, and a changed one is superseded, as in
 * every worker page. A rebuild over a correct ledger writes nothing.
 *
 * Invite rows (`referral-integration.md` 4 and 8.3) are planned with the rest:
 * each inviter's cohorts, closed over shared invitees, against the stored
 * `referral_cutoff`, never the clock. The plan page locks the inviters first
 * and records their Community builder progress silently: a rebuild credits
 * history, and history raises no alert. `start` sets the first cutoff when
 * none is set (Route A), so the plan phase credits every invite earned by
 * then.
 */
import { and, eq, gt, inArray, isNull, lte, notExists, sql, type SQL } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import {
  boardseshTicks,
  contributionPoints,
  contributionSendBlockers,
  contributionState,
  contributionTickFacts,
  contributionTotals,
} from '@boardsesh/db/schema';
import { db, type Database } from '../../db/client';
import type { FeedTransaction } from '../logbook-feed';
import type { AppliedCounts } from './apply';
import { anonymiseClosedAccounts, closedAccountIds } from './closed-accounts';
import { contributionFactFilter, sendBlockerFilter } from './fact-selection';
import { formatRebuildCursor, parseRebuildCursor, type RebuildCursor, type RebuildPhase } from './rebuild-cursor';
import { wholeClimberScopes } from './rebuild-scopes';
import { nextRebuildUserPage, nextTotalsUserPage } from './rebuild-users';
import { referralCohortsOfActors } from './referral-facts';
import { initialiseReferralCutoff } from './referral-cutoff';
import { applyWithReferralProgress, prepareReferralScopes, type ProgressOptions } from './referral-progress';
import { planScopes, scopesForGroups } from './replan';
import { syncTickFacts } from './tick-facts';
import { planningReader } from './tick-sources';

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
 * Rows of a copy in the page's uuid range whose tick is gone or no longer
 * passes the copy's filter. The sync only sees ticks that still exist.
 */
function staleInRange(
  transaction: FeedTransaction,
  tickUuid: AnyPgColumn,
  range: { after: string; last: string | null },
  keeps: SQL | undefined,
) {
  const { after, last } = range;
  return and(
    gt(tickUuid, after),
    last === null ? undefined : lte(tickUuid, last),
    notExists(
      transaction
        .select({ uuid: boardseshTicks.uuid })
        .from(boardseshTicks)
        .where(and(eq(boardseshTicks.uuid, tickUuid), keeps)),
    ),
  );
}

/**
 * A page is the next 2,000 ticks of any kind, a walk of the uuid index alone:
 * filtering in the walk would read the heap of every Kilter-detached tick
 * until 2,000 matched, with no bound on a page's cost. The sync picks the
 * facts and blockers among them.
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
    await syncTickFacts(transaction, uuids);
  }
  const last = uuids.length === REBUILD_TICK_PAGE_SIZE ? uuids[uuids.length - 1] : null;
  const facts = contributionTickFacts;
  const blockers = contributionSendBlockers;
  const range = { after, last };
  await transaction.delete(facts).where(staleInRange(transaction, facts.tickUuid, range, contributionFactFilter()));
  await transaction.delete(blockers).where(staleInRange(transaction, blockers.tickUuid, range, sendBlockerFilter()));
  return {
    ...NOTHING,
    processed: uuids.length,
    next: last === null ? formatRebuildCursor('plan') : formatRebuildCursor('facts', last),
  };
}

async function planPage(transaction: FeedTransaction, after: string, options: PageOptions): Promise<PhaseStep> {
  const userIds = await nextRebuildUserPage(transaction, after, REBUILD_USER_PAGE_SIZE);
  if (userIds.length === 0) {
    return { ...NOTHING, next: formatRebuildCursor('totals') };
  }
  const reader = planningReader(transaction, 'facts');
  const closedIds = await closedAccountIds(transaction, userIds);
  const scopes = await wholeClimberScopes(transaction, reader, userIds);
  // A closed invitee's cohorts move its inviter's later invitees up in this page (5.4).
  for (const [key, cohort] of scopesForGroups(await referralCohortsOfActors(transaction, closedIds)).scopes.referral) {
    scopes.referral.set(key, cohort);
  }
  const locked = await prepareReferralScopes(transaction, scopes);
  const scoped = await planScopes(transaction, scopes, reader);
  const counts = await applyWithReferralProgress(transaction, scoped, locked, { ...options, alwaysSilent: true });
  const closed = await anonymiseClosedAccounts(transaction, closedIds);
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
      climbingPoints: sumOf('climbing'),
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
          sumsByUser.get(userId) ?? {
            userId,
            lifetimePoints: 0,
            climbingPoints: 0,
            helpPoints: 0,
            settingPoints: 0,
            communityPoints: 0,
          },
      ),
    )
    .onConflictDoUpdate({
      target: totals.userId,
      set: {
        lifetimePoints: sql`excluded.lifetime_points`,
        climbingPoints: sql`excluded.climbing_points`,
        helpPoints: sql`excluded.help_points`,
        settingPoints: sql`excluded.setting_points`,
        communityPoints: sql`excluded.community_points`,
        updatedAt: sql`now()`,
      },
      setWhere: sql`(${totals.lifetimePoints}, ${totals.climbingPoints}, ${totals.helpPoints}, ${totals.settingPoints}, ${totals.communityPoints})
        IS DISTINCT FROM (excluded.lifetime_points, excluded.climbing_points, excluded.help_points, excluded.setting_points, excluded.community_points)`,
    })
    .returning({ userId: totals.userId });
  return {
    ...NOTHING,
    processed: userIds.length,
    totalsCorrected: corrected.length,
    next: formatRebuildCursor('totals', userIds[userIds.length - 1]),
  };
}

type PageOptions = Pick<ProgressOptions, 'contributorsEnabled'>;

const PHASE_STEPS: Record<
  RebuildPhase,
  (transaction: FeedTransaction, after: string, options: PageOptions) => Promise<PhaseStep>
> = {
  facts: factsPage,
  plan: planPage,
  totals: totalsPage,
};

/** Run one page of a rebuild that is running. A waiting or absent rebuild does nothing. */
export async function runRebuildPage(
  database: Database = db,
  options: PageOptions = { contributorsEnabled: false },
): Promise<RebuildPageResult> {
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
    const { next, ...step } = await PHASE_STEPS[cursor.phase](transaction, cursor.after, options);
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
 * whole yet; the cursor is left as it was. `referralCutoff` is the cutoff in
 * force once a start succeeds, and `referralCutoffSet` says this start set it.
 */
export type RebuildStatus = {
  started: boolean;
  cursor: RebuildCursor | null;
  factsIncomplete?: true;
  referralCutoff?: Date;
  referralCutoffSet?: boolean;
};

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
 * nothing left to finish the facts. A start that goes ahead sets the first
 * referral cutoff when none is set (Route A, `referral-integration.md` 4).
 */
export async function startContributionRebuild(
  database: Database,
  options: { planOnly?: boolean; now?: Date } = {},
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
    const referral = await initialiseReferralCutoff(transaction, options.now);
    return {
      started: true,
      cursor: parseRebuildCursor(rebuildCursor),
      referralCutoff: referral.cutoff,
      referralCutoffSet: referral.initialised,
    };
  });
}

export async function readContributionRebuild(database: Database): Promise<RebuildCursor | null> {
  const [state] = await database
    .select({ rebuildCursor: contributionState.rebuildCursor })
    .from(contributionState)
    .where(eq(contributionState.id, 1));
  return state ? parseRebuildCursor(state.rebuildCursor) : null;
}
