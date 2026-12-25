import { sql, type SQL, type SQLWrapper } from 'drizzle-orm';
import { unavailableCatalogClimbCondition } from '../climbs/withdrawn-catalog-climbs';
import type { ViewerId } from './viewer';

/**
 * Published and listed: a climb that is public to everyone, signed in or not,
 * whoever set it. Parenthesized, so it can be negated or ANDed as it is.
 *
 * No account privacy, item audience, follow relation or deleted-account record
 * is consulted. A list (search, setter pages, feeds, recommendations,
 * playlists) that has no owner to serve filters on this alone.
 *
 * Both tests are two-valued on purpose. `is_draft` is nullable and NULL is not a
 * draft; `is_listed` is nullable in the schema and only TRUE is listed. Written
 * `IS NOT TRUE` / `IS TRUE` the predicate is never NULL, so `NOT` of it is its
 * exact complement and every row is on one side or the other.
 */
export function publicClimbCondition(climb: { isDraft: SQLWrapper; isListed: SQLWrapper }): SQL {
  return sql`(${climb.isDraft} IS NOT TRUE AND ${climb.isListed} IS TRUE)`;
}

/**
 * A viewer-aware list: every published, listed climb
 * ({@link publicClimbCondition}) plus the viewer's own drafts and
 * unlisted climbs. Spray-wall drafts also qualify when the caller provides
 * boardType; callers MUST apply the current spray-wall access predicate too.
 * Catalogue drafts remain owner-only, including ownerless imports.
 */
export function ownedOrPublicClimbCondition(
  climb: { isDraft: SQLWrapper; isListed: SQLWrapper; userId: SQLWrapper; boardType?: SQLWrapper },
  viewerId: ViewerId,
): SQL {
  const sharedSprayDraft = climb.boardType
    ? sql`(COALESCE(${climb.boardType} = 'spray', false) AND ${climb.isDraft} IS TRUE)`
    : sql`false`;
  return sql`(${publicClimbCondition(climb)} OR ${sharedSprayDraft} OR COALESCE(${climb.userId} = ${viewerId ?? null}, false))`;
}

/**
 * Read-by-reference draft policy. Published climbs and spray-wall drafts qualify;
 * catalogue drafts qualify only for their Boardsesh owner. Omitting boardType
 * retains the conservative owner-only behavior for existing callers.
 *
 * Callers MUST separately enforce current spray-wall access, including any held
 * capability. A board type is not authorization to read a wall. Public snapshot
 * and discovery exports continue to use the publication-only predicate.
 * Comparisons are two-valued so NOT is safe even after a nullable outer join.
 */
export function climbDraftVisibilityCondition(
  climb: { isDraft: SQLWrapper; userId: SQLWrapper; boardType?: SQLWrapper },
  viewerId: ViewerId,
): SQL {
  // Wall authorization is deliberately separate: a board type never grants wall access.
  const sharedSprayDraft = climb.boardType ? sql`COALESCE(${climb.boardType} = 'spray', false)` : sql`false`;
  return sql`(${climb.isDraft} IS NOT TRUE OR ${sharedSprayDraft} OR COALESCE(${climb.userId} = ${viewerId ?? null}, false))`;
}

/**
 * {@link climbDraftVisibilityCondition} for a row keyed by a climb reference
 * (stats, grades, history, neighbours): readable when the climb it belongs to
 * is published, is a spray-wall draft, or is the viewer's own catalogue draft.
 * The caller still enforces current wall access. A missing reference is unreadable.
 */
export function climbReferenceReadableCondition(
  reference: { boardType: SQLWrapper; climbUuid: SQLWrapper },
  viewerId: ViewerId,
): SQL {
  return sql`EXISTS (SELECT 1 FROM board_climbs privacy_reference_climb
    WHERE privacy_reference_climb.board_type = ${reference.boardType} AND privacy_reference_climb.uuid = ${reference.climbUuid}
    AND NOT ${unavailableCatalogClimbCondition(sql`privacy_reference_climb.`)}
    AND ${climbDraftVisibilityCondition({ userId: sql`privacy_reference_climb.user_id`, isDraft: sql`privacy_reference_climb.is_draft`, boardType: sql`privacy_reference_climb.board_type` }, viewerId)})`;
}
