/**
 * The stored referral cutoff (`referral-integration.md` 4 and 8.2):
 * `contribution_state.referral_cutoff`. An invite row is written once its
 * `earned_at` (signup + 7 days for activation, + 28 days for retention) is at
 * or before it. The planner and the rebuild read the stored value, never the
 * clock, so a rebuild equals the incremental ledger.
 *
 * - **First cutoff: an operator only.** `start` (Route A,
 *   `initialiseReferralCutoff`, in the transaction that requests the rebuild)
 *   or `referral-cutoff init` (Route B, `initReferralCutoff`). Until then the
 *   hourly step does nothing, which leaves a window to pre-veto farmed invites
 *   before anything is credited.
 * - **Hourly advance.** Each worker run starts with `advanceReferralCutoff` in
 *   its own short transaction: it moves the cutoff to the start of the current
 *   UTC hour and enqueues the cohorts whose windows ended in between.
 * - **Daily backstop.** When the advanced interval contains 04:00 UTC it
 *   enqueues every cohort instead, so drift from a writer that skipped its
 *   enqueue lasts a day at most. Testing the interval, not the hour, means a
 *   worker idle through the whole 04:00 hour still runs it on its next advance.
 *
 * Times come from the caller's clock (`now`), truncated to the UTC hour, so
 * tests can drive it. The operator commands that set the first cutoff run on
 * an operator's machine, so they pass the database clock (`databaseNow`), as
 * the spec's `date_trunc('hour', now())` does; a skewed laptop clock would
 * otherwise credit invites early or stall the hourly step until the worker's
 * clock caught up. The crossing query adds fixed-length hours: Postgres
 * adds `interval '7 days'` in the session TimeZone, which is 167 or 169 hours
 * across a DST change, while the planner adds exactly 7 × 24 hours.
 */
import { and, eq, inArray, or, sql, type SQL } from 'drizzle-orm';
import { contributionPoints, contributionState, referrals } from '@boardsesh/db/schema';
import { enqueueContributionDirty } from '@boardsesh/db/queries';
import {
  CONTRIBUTION_KIND_FAMILIES,
  REFERRAL_ACTIVATION_EARNED_AFTER_DAYS,
  REFERRAL_RETENTION_EARNED_AFTER_DAYS,
  referralCohortGroupKey,
} from '@boardsesh/contribution-points';
import type { Database } from '../../db/client';
import type { FeedTransaction } from '../logbook-feed';
import { unique } from './fact-reader';

/** The daily backstop runs when an advance crosses this hour, UTC. */
export const REFERRAL_BACKSTOP_HOUR_UTC = 4;

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

/** The windows' lengths in whole hours, from the planner's day counts. */
export const REFERRAL_WINDOW_HOURS = [
  REFERRAL_ACTIVATION_EARNED_AFTER_DAYS * 24,
  REFERRAL_RETENTION_EARNED_AFTER_DAYS * 24,
] as const;

/** The start of `now`'s UTC hour: every cutoff this file writes. */
export function referralCutoffHour(now: Date): Date {
  return new Date(Math.floor(now.getTime() / HOUR_MS) * HOUR_MS);
}

/** The database's clock, for operator commands: the machine they run on may be skewed. */
export async function databaseNow(database: Pick<Database, 'execute'>): Promise<Date> {
  const [row] = await database.execute<{ now: Date | string }>(sql`select now() as now`);
  if (!row) {
    throw new Error('The database returned no clock reading');
  }
  return new Date(row.now);
}

/** Whether `(from, to]` contains a `REFERRAL_BACKSTOP_HOUR_UTC` boundary. More than 24 hours always does. */
export function containsBackstopBoundary(from: Date, to: Date): boolean {
  const shift = REFERRAL_BACKSTOP_HOUR_UTC * HOUR_MS;
  return Math.floor((to.getTime() - shift) / DAY_MS) > Math.floor((from.getTime() - shift) / DAY_MS);
}

const instant = (at: Date) => sql`${at.toISOString()}::timestamptz`;
const signupMonth = sql<string>`to_char(${referrals.signedUpAt} AT TIME ZONE 'UTC', 'YYYY-MM')`;

function windowEndIn(hours: number, from: Date, to: Date): SQL | undefined {
  const earnedAt = sql`(${referrals.signedUpAt} + ${hours}::int * interval '1 hour')`;
  return and(sql`${earnedAt} <= ${instant(to)}`, sql`${earnedAt} > ${instant(from)}`);
}

/** Cohorts with an activation or retention window that ended in `(from, to]`. A sequential scan of `referrals`. */
export async function crossedReferralCohorts(transaction: FeedTransaction, from: Date, to: Date): Promise<string[]> {
  const rows = await transaction
    .selectDistinct({ userId: referrals.referrerId, month: signupMonth })
    .from(referrals)
    .where(or(...REFERRAL_WINDOW_HOURS.map((hours) => windowEndIn(hours, from, to))));
  return rows.map((row) => referralCohortGroupKey(row.userId, row.month));
}

/** Every cohort a `referrals` row or a referral-family ledger row names: the backstop and `init`. */
export async function everyReferralCohort(transaction: FeedTransaction): Promise<string[]> {
  const fromReferrals = await transaction
    .selectDistinct({ userId: referrals.referrerId, month: signupMonth })
    .from(referrals);
  const fromLedger = await transaction
    .selectDistinct({ userId: contributionPoints.userId, month: contributionPoints.bucket })
    .from(contributionPoints)
    .where(inArray(contributionPoints.kind, [...CONTRIBUTION_KIND_FAMILIES.referral]));
  return unique([...fromReferrals, ...fromLedger].map((row) => referralCohortGroupKey(row.userId, row.month)));
}

async function lockState(transaction: FeedTransaction) {
  const [state] = await transaction
    .select({ referralCutoff: contributionState.referralCutoff })
    .from(contributionState)
    .where(eq(contributionState.id, 1))
    .for('update');
  return state;
}

async function storeCutoff(transaction: FeedTransaction, cutoff: Date): Promise<void> {
  await transaction
    .update(contributionState)
    .set({ referralCutoff: cutoff, updatedAt: sql`now()` })
    .where(eq(contributionState.id, 1));
}

/** The stored cutoff, or null when none is set (or the worker has not created its state row). */
export async function readReferralCutoff(transaction: Pick<FeedTransaction, 'select'>): Promise<Date | null> {
  const [state] = await transaction
    .select({ referralCutoff: contributionState.referralCutoff })
    .from(contributionState)
    .where(eq(contributionState.id, 1));
  return state?.referralCutoff ?? null;
}

export type ReferralCutoffAdvance = { from: Date; to: Date; cohorts: number; backstop: boolean };

/**
 * Called at the start of `runContributionPoints`, in its own short
 * transaction. Does nothing, and returns null, while the state row is missing,
 * the cutoff is NULL, or it is already at this hour. Otherwise enqueues the
 * crossed cohorts (every cohort when the interval holds 04:00 UTC), moves the
 * cutoff to this hour and commits. During a rebuild the keys wait in the
 * outbox, which the tail reads only for account keys until it is done.
 */
export async function advanceReferralCutoff(
  database: Database,
  now: Date = new Date(),
): Promise<ReferralCutoffAdvance | null> {
  return database.transaction(async (transaction) => {
    await transaction.execute(sql`select set_config('lock_timeout', '5s', true)`);
    const state = await lockState(transaction);
    const to = referralCutoffHour(now);
    const from = state?.referralCutoff ?? null;
    if (from === null || from.getTime() >= to.getTime()) {
      return null;
    }
    const backstop = containsBackstopBoundary(from, to);
    const keys = backstop
      ? await everyReferralCohort(transaction)
      : await crossedReferralCohorts(transaction, from, to);
    await enqueueContributionDirty(transaction, keys, backstop ? 'referral_backstop' : 'referral_cutoff');
    await storeCutoff(transaction, to);
    return { from, to, cohorts: keys.length, backstop };
  });
}

/**
 * The `referral-cutoff init` command (Route B, the ledger already live): sets
 * the first cutoff and enqueues every cohort, so normal worker pages credit
 * every historic invite earned by then. Refuses a cutoff that is already set,
 * and a database whose worker has not run yet (no state row).
 */
export async function initReferralCutoff(
  database: Database,
  now: Date = new Date(),
): Promise<{ cutoff: Date; cohorts: number }> {
  return database.transaction(async (transaction) => {
    const state = await lockState(transaction);
    if (!state) {
      throw new Error('The contribution worker has not run yet; there is no state row to set a cutoff on.');
    }
    if (state.referralCutoff !== null) {
      throw new Error(`The referral cutoff is already set (${state.referralCutoff.toISOString()}); nothing changed.`);
    }
    const cutoff = referralCutoffHour(now);
    const keys = await everyReferralCohort(transaction);
    await enqueueContributionDirty(transaction, keys, 'referral_cutoff_init');
    await storeCutoff(transaction, cutoff);
    return { cutoff, cohorts: keys.length };
  });
}

/**
 * Route A: `start` sets the first cutoff, when none is set, in the
 * transaction that requests the rebuild, whose plan phase then credits every
 * historic invite. The caller holds the state row. Returns the cutoff in
 * force afterwards and whether this call set it.
 */
export async function initialiseReferralCutoff(
  transaction: FeedTransaction,
  now: Date = new Date(),
): Promise<{ cutoff: Date; initialised: boolean }> {
  const [set] = await transaction
    .update(contributionState)
    .set({ referralCutoff: referralCutoffHour(now), updatedAt: sql`now()` })
    .where(and(eq(contributionState.id, 1), sql`${contributionState.referralCutoff} IS NULL`))
    .returning({ referralCutoff: contributionState.referralCutoff });
  if (set?.referralCutoff) {
    return { cutoff: set.referralCutoff, initialised: true };
  }
  const stored = await readReferralCutoff(transaction);
  if (stored === null) {
    throw new Error('contribution_state has no row; the worker has not run yet');
  }
  return { cutoff: stored, initialised: false };
}
