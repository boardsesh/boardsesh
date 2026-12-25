/**
 * The Community builder count (`referral-integration.md` 6.2): invitees
 * holding a live `COMMUNITY_BUILDER_KIND` row, one per invitee
 * (`contribution_points_referral_once_idx`). It moves when the worker writes
 * an activation row at signup + 7 days, not when `activated_at` is set.
 *
 * Its own file so Codex's `getCounts` (services/referrals/dashboard.ts) can
 * read it without importing the worker's progress code, which imports
 * `getCounts` back.
 */
import { and, count, eq, isNull } from 'drizzle-orm';
import { contributionPoints } from '@boardsesh/db/schema';
import { COMMUNITY_BUILDER_KIND } from '@boardsesh/contribution-points';
import type { db } from '../../db/client';

/** Any query runner: the pool or a transaction. */
type Reader = Pick<typeof db, 'select'>;

/** Invitees holding a live activation row: the Community builder count. */
export async function countContributors(reader: Reader, inviterId: string): Promise<number> {
  const [row] = await reader
    .select({ contributors: count() })
    .from(contributionPoints)
    .where(
      and(
        eq(contributionPoints.userId, inviterId),
        eq(contributionPoints.kind, COMMUNITY_BUILDER_KIND),
        isNull(contributionPoints.revokedAt),
      ),
    );
  return row?.contributors ?? 0;
}
