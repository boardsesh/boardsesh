import { and, eq, exists, isNull, not, or, sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { alias, QueryBuilder } from 'drizzle-orm/pg-core';
import * as schema from '../schema/index';
import {
  climbDraftVisibilityCondition,
  contentVisibilityCondition,
  ownedOrPublicClimbCondition,
  sessionCoMemberTickCondition,
} from './privacy';
import { sprayClimbVisibilityCondition } from './climbs/spray-visibility';
import { unavailableCatalogClimbCondition } from './climbs/withdrawn-catalog-climbs';

const queryBuilder = new QueryBuilder();

/**
 * The climb a comment thread, vote or one climb's own logs point at, read by
 * its id, may be read: it is published, or it is the viewer's own draft, and
 * it is not on a spray wall the viewer may not see. No account privacy, item
 * audience or follow relation applies to a published climb, and an unlisted
 * one still resolves by reference. The spray half is the wall's own rule.
 */
export function readableClimbCondition(
  climb: { userId: SQLWrapper; isDraft: SQLWrapper; boardType: SQLWrapper; layoutId: SQLWrapper },
  viewerId: string | null | undefined,
): SQL {
  return and(
    climbDraftVisibilityCondition(
      { boardType: climb.boardType, isDraft: climb.isDraft, userId: climb.userId },
      viewerId,
    ),
    sprayClimbVisibilityCondition({ boardType: climb.boardType, layoutId: climb.layoutId }, viewerId),
  )!;
}

/**
 * The climb a tick, beta link, comment, notification or proposal in a list or
 * feed points at may be shown: it is published and listed, or it is the
 * viewer's own, and it is not on a spray wall the viewer may not see. An
 * unlisted climb stays out of browse surfaces, so everything about it does
 * too; only its own page, read by reference, shows its logs and thread.
 */
export function listedClimbCondition(
  climb: { userId: SQLWrapper; isDraft: SQLWrapper; isListed: SQLWrapper; boardType: SQLWrapper; layoutId: SQLWrapper },
  viewerId: string | null | undefined,
): SQL {
  return and(
    ownedOrPublicClimbCondition(
      { boardType: climb.boardType, isDraft: climb.isDraft, isListed: climb.isListed, userId: climb.userId },
      viewerId,
    ),
    sprayClimbVisibilityCondition({ boardType: climb.boardType, layoutId: climb.layoutId }, viewerId),
  )!;
}

/**
 * Which climbs a tick, comment thread, vote or notification may be shown on.
 * `listed` (the default) is for feeds, inboxes, logbooks, profiles and every
 * other list: an unlisted climb and everything about it stay out. `by-reference`
 * is for one entity read by its id (a climb's own page, its logs, its comment
 * thread and votes), which a direct link to an unlisted climb still opens.
 * Proposals are always `listed`: a proposal is not a read of the climb by its
 * link, so it never discloses an unlisted climb to anyone but its owner.
 */
export type ClimbScope = 'listed' | 'by-reference';

export function scopedClimbCondition(
  climb: { userId: SQLWrapper; isDraft: SQLWrapper; isListed: SQLWrapper; boardType: SQLWrapper; layoutId: SQLWrapper },
  viewerId: string | null | undefined,
  climbScope: ClimbScope,
): SQL {
  return climbScope === 'by-reference'
    ? readableClimbCondition(climb, viewerId)
    : listedClimbCondition(climb, viewerId);
}

/**
 * Logs follow their author and item audience. Session and board privacy hides
 * board identity only; draft, publication and spray-wall rules still apply.
 * Raw owner reads can retain a missing climb without exposing its cached name.
 * `authorRelease` widens only the author/audience half (see
 * `sessionTickVisibleCondition`); the climb half always applies.
 */
export function tickPrivacyCondition(
  viewerId: string | null | undefined,
  ticks: {
    uuid: SQLWrapper;
    userId: SQLWrapper;
    climbUuid: SQLWrapper;
    boardType: SQLWrapper;
  } = schema.boardseshTicks,
  allowOwnWithoutClimb = false,
  climbScope: ClimbScope = 'listed',
  authorRelease?: SQL,
): SQL {
  const climb = alias(schema.boardClimbs, 'privacy_tick_climb');
  const climbAlias = alias(schema.boardClimbAliases, 'privacy_tick_climb_alias');
  const canonicalClimbUuid = queryBuilder
    .select({ uuid: climbAlias.canonicalUuid })
    .from(climbAlias)
    .where(and(eq(climbAlias.aliasUuid, ticks.climbUuid), eq(climbAlias.boardType, ticks.boardType)));
  const referencedClimb = and(
    eq(climb.uuid, sql`COALESCE((${canonicalClimbUuid}), ${ticks.climbUuid})`),
    eq(climb.boardType, ticks.boardType),
  );
  return and(
    authorRelease
      ? or(contentVisibilityCondition('tick', ticks.uuid, ticks.userId, viewerId), authorRelease)
      : contentVisibilityCondition('tick', ticks.uuid, ticks.userId, viewerId),
    // A tick never reveals another climber's draft, an unlisted climb outside
    // that climb's own page, or a climb on a wall the viewer cannot see. It is
    // never hidden because of who set its climb. Enriched feeds may retain
    // denormalized names after deletion, so only raw owner reads allow a
    // missing parent.
    or(
      allowOwnWithoutClimb && viewerId ? eq(ticks.userId, viewerId) : sql`false`,
      exists(
        queryBuilder
          .select({ uuid: climb.uuid })
          .from(climb)
          .where(and(referencedClimb, scopedClimbCondition(climb, viewerId, climbScope))),
      ),
    ),
  )!;
}

/**
 * A tick a session's own surfaces (its detail, summary and feed card) may count
 * and list: one the viewer may read (`tickPrivacyCondition`), or one a fellow
 * member of its session logged while in it (`sessionCoMemberTickCondition`,
 * #6582), shown with its climb, grade, attempts and result. The climb rule
 * still applies to both. Its note and clips still need `tickPrivacyCondition`.
 */
export function sessionTickVisibleCondition(
  viewerId: string | null | undefined,
  ticks: {
    uuid: SQLWrapper;
    userId: SQLWrapper;
    climbUuid: SQLWrapper;
    boardType: SQLWrapper;
    sessionId: SQLWrapper;
    climbedAt: SQLWrapper;
    boardId: SQLWrapper;
  } = schema.boardseshTicks,
): SQL {
  return tickPrivacyCondition(viewerId, ticks, false, 'listed', sessionCoMemberTickCondition(ticks, viewerId));
}

/**
 * Beta follows its author, its tick and its climb. The board it was filmed on
 * never hides it; readers blank `boardId` instead (`visibleBoardIdentityIds`).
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
