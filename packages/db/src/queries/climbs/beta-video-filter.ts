import { and, eq, exists, notExists, or, sql, type SQL } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import { resolveBetaVideoFilter } from '@boardsesh/shared-schema';
import { boardBetaLinks, boardClimbs, userProfiles } from '../../schema/index';
import { betaPrivacyCondition } from '../activity-privacy';
import type { BoardRouteParams, ClimbSearchParams } from './types';

const queryBuilder = new QueryBuilder();
// Same URL-to-handle rule as userBetaLinks. This scalar subquery is independent
// of the candidate climb, so PostgreSQL resolves the profile once per query.
const INSTAGRAM_HANDLE_PATTERN = '(?i)^(?:https?://)?(?:www[.])?instagram[.]com/([A-Za-z0-9._]+)/?';

/** Beta belongs to a climb at every angle, and only readable, listed links count. */
export function betaVideoFilterConditions(
  params: BoardRouteParams,
  searchParams: ClimbSearchParams,
  viewerId?: string,
): SQL[] {
  const mode = resolveBetaVideoFilter(searchParams);
  if (mode === 'any') {
    return [];
  }
  if (mode === 'without_my_beta' && !viewerId) {
    return [sql`false`];
  }

  const beta = alias(boardBetaLinks, 'bl');
  let ownership: SQL | undefined;
  if (mode === 'without_my_beta' && viewerId) {
    const instagramHandle = queryBuilder
      .select({
        handle: sql<string | null>`substring(trim(${userProfiles.instagramUrl}) from ${INSTAGRAM_HANDLE_PATTERN})`,
      })
      .from(userProfiles)
      .where(eq(userProfiles.userId, viewerId))
      .limit(1);
    ownership = or(eq(beta.createdByUserId, viewerId), eq(beta.foreignUsername, sql`(${instagramHandle})`));
  }
  const readableLinks = queryBuilder
    .select({ present: sql`1` })
    .from(beta)
    .where(
      and(
        eq(beta.boardType, params.board_name),
        eq(beta.climbUuid, boardClimbs.uuid),
        sql`${beta.isListed} IS NOT FALSE`,
        betaPrivacyCondition(viewerId, beta),
        ownership,
      ),
    );
  return [mode === 'with_beta' ? exists(readableLinks) : notExists(readableLinks)];
}
