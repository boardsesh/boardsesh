import { and, eq, isNull, ne, notExists, sql, type SQL } from 'drizzle-orm';
import { QueryBuilder } from 'drizzle-orm/pg-core';
import { resourcePrivacy, userBoards } from '@boardsesh/db/schema';
import { resourceAccessCondition } from '@boardsesh/db/queries';
import { listableSprayWallCondition } from '../board/spray-wall-listing';

/** Shared by both search paths and sitemap enumeration. PostgreSQL's range
 * comparison excludes NULL, NaN and infinities as well as invalid coordinates. */
export function gymLocationFilter(
  required: boolean | undefined,
  latitudeColumn: SQL,
  longitudeColumn: SQL,
): SQL | null {
  return required ? sql`${latitudeColumn} BETWEEN -90 AND 90 AND ${longitudeColumn} BETWEEN -180 AND 180` : null;
}

/** Public cards, totals and search filters must agree with the anonymous gym board list. */
export function gymBoardListingConditions(viewerId?: string, canEdit = false): SQL[] {
  const conditions = [isNull(userBoards.deletedAt), listableSprayWallCondition(viewerId)];
  if (!canEdit) {
    // A gym link is never an invitation to an unlisted board.
    conditions.push(eq(userBoards.isPublic, true), eq(userBoards.isUnlisted, false));
  }
  if (viewerId || canEdit) {
    // Keep the independent board grant/owner check for editors too.
    conditions.push(resourceAccessCondition('board', userBoards.uuid, viewerId, { allowUnlistedLink: false }));
  } else {
    // With public flags already required, only a narrower policy can veto an
    // anonymous listing. No second lookup of the board or viewer grants.
    conditions.push(
      notExists(
        new QueryBuilder()
          .select({ id: resourcePrivacy.resourceId })
          .from(resourcePrivacy)
          .where(
            and(
              eq(resourcePrivacy.kind, 'board'),
              eq(resourcePrivacy.resourceId, userBoards.uuid),
              ne(resourcePrivacy.audience, 'public'),
            ),
          ),
      ),
    );
  }
  return conditions;
}
