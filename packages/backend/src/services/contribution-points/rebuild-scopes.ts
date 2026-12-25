/**
 * Every bucket a rebuild replans for a page of climbers (#8409,
 * `science-alignment.md` 1.1 and 6.1). A replan owns the earner's rows of one
 * kind family in one bucket, so planning a climber whole means naming each
 * bucket where a row can be wanted, and each bucket where one is live:
 *
 * - climbing and rating: the ISO week of each of the climber's ticks (server
 *   time). A participation, first-send or strength row sits in its tick's
 *   week, and a rating bundle in its opportunity's, one of the climber's sends;
 * - setting: the week of each send on a climb the climber authored, since a
 *   setting row sits in its sender's first-send week;
 * - beta: the week of each beta row the climber posted (parsed `created_at`);
 * - referral: the signup month of each invite the climber made, as an
 *   inviter (`referral-integration.md` 8.3);
 * - every bucket holding one of the climber's live rows, so a row nothing
 *   wants any more is revoked.
 */
import { and, inArray, isNull } from 'drizzle-orm';
import { boardBetaLinks, contributionPoints, referrals } from '@boardsesh/db/schema';
import {
  earnerBucketKey,
  isContributionKind,
  isIsoWeek,
  isoWeek,
  isSend,
  kindFamilyOf,
  parseBetaTimestamp,
  utcMonth,
} from '@boardsesh/contribution-points';
import type { FeedTransaction } from '../logbook-feed';
import { canonicalRefOf, climbKeyOf, unique, type FactReader } from './fact-reader';
import { emptyReplanScopes, type PlannedFamily, type ReplanScopes } from './replan';
import { authoredClimbsOf } from './tick-sources';

function addBucket(scopes: ReplanScopes, family: PlannedFamily, userId: string, week: string): void {
  scopes[family].set(earnerBucketKey(userId, week), { userId, week });
}

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** A live row's bucket in its family's shape: a month for referral rows, an ISO week for the rest. */
function isPlannedBucket(family: PlannedFamily | null, bucket: string): family is PlannedFamily {
  if (family === null) {
    return false;
  }
  return family === 'referral' ? MONTH.test(bucket) : isIsoWeek(bucket);
}

/** The page's climbers, each with every bucket they could earn in or hold a live row in. */
export async function wholeClimberScopes(
  transaction: FeedTransaction,
  reader: FactReader,
  userIds: readonly string[],
): Promise<ReplanScopes> {
  const scopes = emptyReplanScopes();
  if (userIds.length === 0) {
    return scopes;
  }
  for (const tick of await reader.ticksOfUsers(userIds)) {
    const week = isoWeek(tick.createdAt);
    addBucket(scopes, 'climbing', tick.userId, week);
    if (isSend(tick)) {
      addBucket(scopes, 'rating', tick.userId, week);
    }
  }

  const authored = await authoredClimbsOf(transaction, userIds);
  const setterOf = new Map(authored.map((climb) => [climbKeyOf(climb), climb.setterId]));
  for (const tick of await reader.ticksOnClimbs(authored)) {
    const setterId = setterOf.get(climbKeyOf(canonicalRefOf(tick)));
    if (setterId && isSend(tick)) {
      addBucket(scopes, 'setting', setterId, isoWeek(tick.createdAt));
    }
  }

  const posted = await transaction
    .select({ userId: boardBetaLinks.createdByUserId, createdAt: boardBetaLinks.createdAt })
    .from(boardBetaLinks)
    .where(inArray(boardBetaLinks.createdByUserId, unique(userIds)));
  for (const beta of posted) {
    const postedAt = parseBetaTimestamp(beta.createdAt)?.at;
    if (beta.userId && postedAt) {
      addBucket(scopes, 'beta', beta.userId, isoWeek(postedAt));
    }
  }

  const invited = await transaction
    .select({ userId: referrals.referrerId, signedUpAt: referrals.signedUpAt })
    .from(referrals)
    .where(inArray(referrals.referrerId, unique(userIds)));
  for (const invite of invited) {
    addBucket(scopes, 'referral', invite.userId, utcMonth(invite.signedUpAt));
  }

  const live = await transaction
    .selectDistinct({
      userId: contributionPoints.userId,
      kind: contributionPoints.kind,
      bucket: contributionPoints.bucket,
    })
    .from(contributionPoints)
    .where(and(inArray(contributionPoints.userId, unique(userIds)), isNull(contributionPoints.revokedAt)));
  for (const row of live) {
    const family = isContributionKind(row.kind) ? kindFamilyOf(row.kind) : null;
    if (isPlannedBucket(family, row.bucket)) {
      addBucket(scopes, family, row.userId, row.bucket);
    }
  }
  return scopes;
}
