import { and, eq, exists, isNull, not, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import * as schema from '@boardsesh/db/schema';
import {
  betaLinkShownCondition,
  climbVideoLogCondition,
  climbVideoWatchableCondition,
  notBlockedCondition,
  publicBetaEnabled,
  unavailableCatalogClimbCondition,
  videoLogAttributionCondition,
} from '@boardsesh/db/queries';
import { contentVisibilityCondition } from '../../../services/privacy';
import { listedClimbCondition, tickPrivacyCondition } from './activity-privacy';

const queryBuilder = new QueryBuilder();
type Viewer = string | null | undefined;
type Link = {
  boardType: SQLWrapper;
  climbUuid: SQLWrapper;
  link: SQLWrapper;
  createdByUserId: SQLWrapper;
  tickUuid: SQLWrapper;
  isListed: SQLWrapper;
};

/** A video can be public while its link to a send, and every detail derived from it, stays private. */
export function betaLogReadable(viewerId: Viewer, beta: Link = schema.boardBetaLinks): SQL {
  const tick = alias(schema.boardseshTicks, 'privacy_beta_tick');
  return exists(
    queryBuilder
      .select({ id: tick.id })
      .from(tick)
      .where(
        and(
          eq(tick.uuid, beta.tickUuid),
          // Older imported rows can have a linked log and no creator attribution.
          or(isNull(beta.createdByUserId), eq(tick.userId, beta.createdByUserId)),
          videoLogAttributionCondition(viewerId, tick),
          tickPrivacyCondition(viewerId, tick),
        ),
      ),
  );
}

function audienceOfLink(viewerId: Viewer, beta: Link) {
  if (publicBetaEnabled()) {
    // Imported links with no author remain eligible. An orphaned privacy decision
    // never turns an account-deleted link into an anonymous catalogue entry.
    return and(
      sql`${beta.isListed} IS NOT FALSE`,
      notBlockedCondition(beta.createdByUserId, viewerId),
      or(
        sql`${beta.createdByUserId} IS NOT NULL`,
        contentVisibilityCondition(
          'beta',
          sql`${beta.boardType} || ':' || ${beta.climbUuid} || ':' || ${beta.link}`,
          beta.createdByUserId,
          viewerId,
        ),
      ),
    );
  }
  return and(
    contentVisibilityCondition(
      'beta',
      sql`${beta.boardType} || ':' || ${beta.climbUuid} || ':' || ${beta.link}`,
      beta.createdByUserId,
      viewerId,
    ),
    or(isNull(beta.tickUuid), betaLogReadable(viewerId, beta)),
  );
}

/** The video itself. Session joins must additionally check the associated tick. */
export function betaPrivacyCondition(viewerId: Viewer, beta: Link = schema.boardBetaLinks): SQL {
  const climb = alias(schema.boardClimbs, 'privacy_beta_climb');
  return and(
    betaLinkShownCondition(viewerId, beta),
    audienceOfLink(viewerId, beta),
    exists(
      queryBuilder
        .select({ uuid: climb.uuid })
        .from(climb)
        .where(
          and(
            eq(climb.uuid, beta.climbUuid),
            eq(climb.boardType, beta.boardType),
            not(unavailableCatalogClimbCondition(sql`privacy_beta_climb.`)),
            publicBetaEnabled() ? sql`${climb.isHidden} IS NOT TRUE` : undefined,
            listedClimbCondition(climb, viewerId),
          ),
        ),
    ),
  )!;
}

type Tick = { uuid: SQLWrapper; userId: SQLWrapper; boardType: SQLWrapper; climbUuid: SQLWrapper };

/**
 * A discovery signal only. The caller must authorize the tick first. The viewer must
 * be able to watch the same public video and to see the connection to its climber.
 */
export function publicBetaOnTick(tick: Tick, viewerId: Viewer, showHosted = false): SQL<boolean> {
  const { hostedBetaVideos: video, boardBetaLinks: link } = schema;
  return sql<boolean>`(
    (${showHosted} AND EXISTS (SELECT 1 FROM ${video}
      WHERE ${climbVideoLogCondition(viewerId, tick)}
        AND ${video.boardName} = ${tick.boardType}
        AND ${video.climbUuid} = ${tick.climbUuid}
        AND ${climbVideoWatchableCondition(null)}
        AND ${viewerId ? climbVideoWatchableCondition(viewerId) : sql`true`}))
    OR EXISTS (SELECT 1 FROM ${link}
      WHERE ${link.tickUuid} = ${tick.uuid} AND ${link.createdByUserId} = ${tick.userId}
        AND ${link.boardType} = ${tick.boardType} AND ${link.climbUuid} = ${tick.climbUuid}
        AND ${videoLogAttributionCondition(viewerId, tick)}
        AND ${link.isListed} IS TRUE AND ${betaPrivacyCondition(null)}
        AND ${viewerId ? betaLinkShownCondition(viewerId) : sql`true`})
  )`;
}
