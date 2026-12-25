/**
 * The referral facts the invite planner reads (`referral-integration.md` 2,
 * 5.3, 5.4 and 8.3), straight from Codex's `referrals` table. The ledger only
 * reads it: presence of `activated_at` and `retained_at`, `excluded` and
 * `signed_up_at`. `deal_id`, `needs_review`, `check_after` and `claimed_at`
 * are never read here.
 *
 * A referral cohort is one inviter's invitees who signed up in one UTC month:
 * the `referral_cohort:<inviter>:<month>` bucket key, scoped as the
 * (inviter, month) pair.
 *
 * - `readReferralFacts`: every `referrals` row of the inviters, through
 *   `referrals_by_owner`. A scoped plan of one cohort needs the inviter's
 *   rows of that month only, but reading them all is one index range.
 * - `expandReferralKeys`: what `referral:<referred id>` names, the union of
 *   the cohort of the current `referrals` row and every cohort holding a
 *   referral-family ledger row for that invitee, live or revoked (5.3).
 * - `referralCohortsOfActors`: the cohorts of every referral-family row a
 *   closed account caused (5.4), read through `contribution_points_actor_idx`.
 * - `closeReferralScopes`: the shared-invitee closure every page that plans
 *   referral cohorts runs, so a moved invitee's revoke and insert share one
 *   diff (5.3).
 */
import { and, inArray, isNull } from 'drizzle-orm';
import { contributionPoints, referrals } from '@boardsesh/db/schema';
import {
  CONTRIBUTION_KIND_FAMILIES,
  earnerBucketKey,
  referralCohortGroupKey,
  utcMonth,
  type ReferralFact,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { unique, type UserWeekRef } from './fact-reader';

const REFERRAL_KINDS = [...CONTRIBUTION_KIND_FAMILIES.referral];

/** One inviter's signup-month cohort: `week` holds the `YYYY-MM` month, as every bucket ref does. */
export type ReferralCohortRef = UserWeekRef;

/** A referral cohort scope, keyed by `earnerBucketKey(inviter, month)`. */
export type ReferralCohortScope = Map<string, ReferralCohortRef>;

/** A closure that still grows after this many rounds names a cycle no real ledger has; stop there. */
const MAX_CLOSURE_ROUNDS = 10;

/** The `referrals` rows the inviters hold, as planner facts. */
export async function readReferralFacts(
  transaction: FeedTransaction,
  inviterIds: readonly string[],
): Promise<ReferralFact[]> {
  const wanted = unique(inviterIds);
  if (wanted.length === 0) {
    return [];
  }
  const rows = await transaction
    .select({
      referredUserId: referrals.userId,
      referrerId: referrals.referrerId,
      signedUpAt: referrals.signedUpAt,
      excluded: referrals.excluded,
      activatedAt: referrals.activatedAt,
      retainedAt: referrals.retainedAt,
    })
    .from(referrals)
    .where(inArray(referrals.referrerId, wanted));
  return rows.map(({ activatedAt, retainedAt, ...row }) => ({
    ...row,
    activated: activatedAt !== null,
    retained: retainedAt !== null,
  }));
}

function addCohort(scope: ReferralCohortScope, userId: string, month: string): boolean {
  const key = earnerBucketKey(userId, month);
  if (scope.has(key)) {
    return false;
  }
  scope.set(key, { userId, week: month });
  return true;
}

/** The cohort each referred account's current `referrals` row sits in. */
async function currentCohortsOf(transaction: FeedTransaction, referredIds: readonly string[]) {
  if (referredIds.length === 0) {
    return [];
  }
  const rows = await transaction
    .select({ userId: referrals.referrerId, signedUpAt: referrals.signedUpAt })
    .from(referrals)
    .where(inArray(referrals.userId, [...referredIds]));
  return rows.map((row) => ({ userId: row.userId, week: utcMonth(row.signedUpAt) }));
}

/** Every (inviter, month) holding a referral-family row caused by these accounts, live or revoked. */
async function ledgerCohortsOf(transaction: FeedTransaction, actorIds: readonly string[], liveOnly = false) {
  if (actorIds.length === 0) {
    return [];
  }
  const rows = await transaction
    .selectDistinct({ userId: contributionPoints.userId, week: contributionPoints.bucket })
    .from(contributionPoints)
    .where(
      and(
        inArray(contributionPoints.actorId, [...actorIds]),
        inArray(contributionPoints.kind, REFERRAL_KINDS),
        liveOnly ? isNull(contributionPoints.revokedAt) : undefined,
      ),
    );
  return rows;
}

/** Section 5.4: the cohort keys of every referral-family row naming a closed account, live or revoked. */
export async function referralCohortsOfActors(
  transaction: FeedTransaction,
  actorIds: readonly string[],
): Promise<string[]> {
  const cohorts = await ledgerCohortsOf(transaction, unique(actorIds));
  return cohorts.map((cohort) => referralCohortGroupKey(cohort.userId, cohort.week));
}

/** Section 5.3: what `referral:<referred id>` names, as cohort keys. */
export async function expandReferralKeys(
  transaction: FeedTransaction,
  referredIds: readonly string[],
): Promise<string[]> {
  const ids = unique(referredIds);
  const cohorts = [...(await currentCohortsOf(transaction, ids)), ...(await ledgerCohortsOf(transaction, ids))];
  return unique(cohorts.map((cohort) => referralCohortGroupKey(cohort.userId, cohort.week)));
}

/** The invitees a set of cohorts plans or holds a live row for. */
async function inviteesOfCohorts(transaction: FeedTransaction, cohorts: readonly ReferralCohortRef[]) {
  const inviterIds = unique(cohorts.map((cohort) => cohort.userId));
  const wanted = new Set(cohorts.map((cohort) => earnerBucketKey(cohort.userId, cohort.week)));
  const fromFacts = (await readReferralFacts(transaction, inviterIds))
    .filter((fact) => wanted.has(earnerBucketKey(fact.referrerId, utcMonth(fact.signedUpAt))))
    .map((fact) => fact.referredUserId);
  const live = await transaction
    .select({
      userId: contributionPoints.userId,
      bucket: contributionPoints.bucket,
      sourceId: contributionPoints.sourceId,
    })
    .from(contributionPoints)
    .where(
      and(
        inArray(contributionPoints.userId, inviterIds),
        inArray(contributionPoints.kind, REFERRAL_KINDS),
        inArray(contributionPoints.bucket, unique(cohorts.map((cohort) => cohort.week))),
        isNull(contributionPoints.revokedAt),
      ),
    );
  const fromLedger = live
    .filter((row) => wanted.has(earnerBucketKey(row.userId, row.bucket)))
    .map((row) => row.sourceId);
  return unique([...fromFacts, ...fromLedger]);
}

/**
 * Section 5.3, widened to the safe side: for every invitee a scoped cohort
 * plans or holds live, add the cohort of their current `referrals` row and
 * the cohort of their live row under any inviter (at most one per kind,
 * `contribution_points_referral_once_idx`), and repeat until nothing new
 * appears. The spec reads only the live rows; the current row is added too, so
 * a page that revokes an invitee's old row also plans the inviter who now
 * wants it, and the insert never waits for the backstop. Mutates `scope`;
 * returns how many cohorts it added.
 */
export async function closeReferralScopes(transaction: FeedTransaction, scope: ReferralCohortScope): Promise<number> {
  let added = 0;
  let frontier = [...scope.values()];
  for (let round = 0; frontier.length > 0 && round < MAX_CLOSURE_ROUNDS; round += 1) {
    const invitees = await inviteesOfCohorts(transaction, frontier);
    const cohorts = [
      ...(await currentCohortsOf(transaction, invitees)),
      ...(await ledgerCohortsOf(transaction, invitees, true)),
    ];
    frontier = cohorts.filter((cohort) => addCohort(scope, cohort.userId, cohort.week));
    added += frontier.length;
  }
  return added;
}

/** The inviters a cohort scope names, sorted for the lock order. */
export function invitersOf(scope: ReadonlyMap<string, ReferralCohortRef>): string[] {
  return unique([...scope.values()].map((cohort) => cohort.userId)).sort();
}

/** Drop every cohort of an inviter outside `kept` (`lockInviters` found the account gone). */
export function keepInviters(scope: ReferralCohortScope, kept: ReadonlySet<string>): void {
  for (const [key, cohort] of scope) {
    if (!kept.has(cohort.userId)) {
      scope.delete(key);
    }
  }
}
