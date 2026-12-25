import { and, eq, exists, isNull, not, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import * as schema from '@boardsesh/db/schema';
import { betaLinkShownCondition, unavailableCatalogClimbCondition } from '@boardsesh/db/queries';
import { contentVisibilityCondition } from '../../../services/privacy';
import { listedClimbCondition, tickPrivacyCondition } from './activity-privacy';

// Predicate construction must not depend on a database connection or its mocks.
const queryBuilder = new QueryBuilder();

/**
 * Beta follows its author, its tick and its climb, and stays away once an admin took
 * it off or this viewer reported it. The board it was filmed on never hides it;
 * readers blank `boardId` instead (`visibleBoardIdentityIds`).
 */
export function betaPrivacyCondition(
  viewerId: string | null | undefined,
  beta: {
    boardType: SQLWrapper;
    climbUuid: SQLWrapper;
    link: SQLWrapper;
    createdByUserId: SQLWrapper;
    tickUuid: SQLWrapper;
  } = schema.boardBetaLinks,
): SQL {
  const tick = alias(schema.boardseshTicks, 'privacy_beta_tick');
  const climb = alias(schema.boardClimbs, 'privacy_beta_climb');
  return and(
    betaLinkShownCondition(viewerId, beta),
    contentVisibilityCondition(
      'beta',
      sql`${beta.boardType} || ':' || ${beta.climbUuid} || ':' || ${beta.link}`,
      beta.createdByUserId,
      viewerId,
    ),
    or(
      isNull(beta.tickUuid),
      exists(
        queryBuilder
          .select({ id: tick.id })
          .from(tick)
          .where(and(eq(tick.uuid, beta.tickUuid), tickPrivacyCondition(viewerId, tick))),
      ),
    ),
    exists(
      queryBuilder
        .select({ uuid: climb.uuid })
        .from(climb)
        .where(
          and(
            eq(climb.uuid, beta.climbUuid),
            eq(climb.boardType, beta.boardType),
            not(unavailableCatalogClimbCondition(sql`privacy_beta_climb.`)),
            // Beta is listed (recent beta, profiles, the climb's own section):
            // an unlisted climb's beta stays out like its logs.
            listedClimbCondition(climb, viewerId),
          ),
        ),
    ),
  )!;
}
