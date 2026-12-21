import { and, eq, inArray, isNull, ne, or, sql } from 'drizzle-orm';
import {
  CONTRIBUTION_KIND_FAMILIES,
  HISTORY_KIND_GROUPS,
  historyReasonFor,
  LIFETIME_PERIOD,
  type ReferralKind,
} from '@boardsesh/contribution-points';
import { contributionPoints } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { KIND_GROUP_ORDER, LIFETIME_MONTH_KEY, type HistoryCursor } from './history-cursor';
import type { GroupRow } from './history-groups';

/**
 * The invite (referral) groups of the points history: lifetime groups, period
 * `all`, never a month (`referral-integration.md` 9, owner decision 7).
 *
 * - One live group per invite kind and one "Invite no longer counts" group per
 *   kind, each counting invitees and summing points. `superseded` rows never
 *   show, as for every kind.
 * - No date leaves this read: a referral row's `earned_at` is signup + 7 or
 *   + 28 days, so a period or a month would date one invitee's signup. The
 *   invitee agreed to "Your inviter sees totals"; these are those totals.
 * - They come first, on the first page, ahead of the newest month. Their
 *   cursor's `monthKey` is `LIFETIME_MONTH_KEY`, below every real month's
 *   key, so the keyset order is unchanged and month paging never sees them.
 *
 * At most four groups, so the cursor is applied after the aggregate. The read
 * goes through the `(user_id, kind, bucket)` index.
 */

const REFERRAL_KINDS: ReferralKind[] = [...CONTRIBUTION_KIND_FAMILIES.referral];

/** A row-wise `(keys) > (cursor)` over the cursor tuple, byte order for the strings (`COLLATE "C"`). */
function isAfter(group: HistoryCursor, cursor: HistoryCursor): boolean {
  const left = [group.monthKey, group.monthGroup, group.dayKey, group.kindOrder];
  const right = [cursor.monthKey, cursor.monthGroup, cursor.dayKey, cursor.kindOrder];
  for (let index = 0; index < left.length; index++) {
    if (left[index] !== right[index]) {
      return left[index] > right[index];
    }
  }
  const byBytes = (leftKey: string, rightKey: string) => Buffer.compare(Buffer.from(leftKey), Buffer.from(rightKey));
  return (
    (byBytes(group.climbKey, cursor.climbKey) ||
      group.revokedKey - cursor.revokedKey ||
      byBytes(group.reasonKey, cursor.reasonKey)) > 0
  );
}

/** The viewer's lifetime invite groups after `after`, in page order, at most `limit`. */
export async function readLifetimeGroups(
  viewerId: string,
  after: HistoryCursor | null,
  limit: number,
): Promise<GroupRow[]> {
  const revoked = sql<boolean>`${contributionPoints.revokedAt} IS NOT NULL`;
  const rows = await db
    .select({
      kind: contributionPoints.kind,
      revoked,
      points: sql<number>`SUM(${contributionPoints.points})::int`,
      count: sql<number>`COUNT(DISTINCT ${contributionPoints.sourceId})::int`,
    })
    .from(contributionPoints)
    .where(
      and(
        eq(contributionPoints.userId, viewerId),
        inArray(contributionPoints.kind, REFERRAL_KINDS),
        or(isNull(contributionPoints.revokeReason), ne(contributionPoints.revokeReason, 'superseded')),
      ),
    )
    .groupBy(contributionPoints.kind, revoked);
  const groups = rows.map(({ kind, revoked: isRevoked, points, count }): GroupRow => {
    const kindGroup = HISTORY_KIND_GROUPS[kind as ReferralKind];
    // Every taken-back invite reads "Invite no longer counts", whatever revoked it.
    const reason = isRevoked ? historyReasonFor(kind as ReferralKind, null) : null;
    return {
      period: LIFETIME_PERIOD,
      periodKind: 'all',
      kind: kindGroup,
      revoked: isRevoked,
      revokeReason: reason,
      points,
      count,
      climbBoardType: null,
      climbUuid: null,
      unreadableClimb: false,
      boardType: null,
      angle: null,
      cursor: {
        monthKey: LIFETIME_MONTH_KEY,
        monthGroup: 1,
        dayKey: 0,
        kindOrder: KIND_GROUP_ORDER.indexOf(kindGroup),
        climbKey: '*',
        revokedKey: isRevoked ? 1 : 0,
        reasonKey: reason ?? '',
      },
    };
  });
  return groups
    .filter((group) => !after || isAfter(group.cursor, after))
    .sort((left, right) => (isAfter(left.cursor, right.cursor) ? 1 : -1))
    .slice(0, limit);
}
