import { and, desc, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { resourceAccessCondition } from '@boardsesh/db/queries';
import { userBoards } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { canAccessBoard, canAccessResource, canAccessResourceWithoutLink } from '../../../services/privacy';
import { isSprayBoardType, sprayBoardRowIsReadable } from '../climbs/spray-read-access';
import { followBoardMergeChain, isRowAnonReadable } from '../board-presence/shared';

type BoardRow = typeof userBoards.$inferSelect;
type BoardSlugLink = {
  board: BoardRow;
  slugIsLink: boolean;
  /** Only valid for the active row's own link and an anonymous, non-spray read. */
  anonymousLinkAccess?: boolean;
};

/**
 * Resolve a valid slug to its active board, following merge tombstones when the
 * slug has no active owner. Callers apply their own visibility or session guard
 * before exposing this raw row; no enrichment or membership writes happen here.
 */
export async function resolveBoardBySlug(slug: string): Promise<BoardRow | null> {
  return (await resolveBoardLinkBySlug(slug))?.board ?? null;
}

/**
 * `resolveBoardBySlug`, plus whether the slug is still the link of the board it
 * resolved to. An active row's own slug is. A merged-away row's slug redirects
 * to the surviving board, but carries the link across only when one owner holds
 * both: slugs are derived from names and reused once a board is gone, so an old
 * shared link must not open somebody else's Unlisted board. When `slugIsLink`
 * is false the caller reads the survivor without the link.
 */
export async function resolveBoardLinkBySlug(slug: string, checkAnonymousLink = false): Promise<BoardSlugLink | null> {
  if (!slug || slug.length > 120 || !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(slug)) {
    return null;
  }

  // Project access rather than filtering: a denied active slug must still
  // shadow an older tombstone. Use the shared link policy in the same
  // snapshot as the board. A merged slug needs the survivor's own check.
  const [active] = await db
    .select({
      board: userBoards,
      ...(checkAnonymousLink
        ? { anonymousLinkAccess: sql<boolean>`${resourceAccessCondition('board', userBoards.uuid, null)}` }
        : {}),
    })
    .from(userBoards)
    .where(and(eq(userBoards.slug, slug), isNull(userBoards.deletedAt)))
    .limit(1);
  if (active) {
    return { ...active, slugIsLink: true };
  }

  // A slug can have several merged losers; the latest deletion is authoritative.
  // Plain soft-deletes never resolve, and the shared walk bounds merge chains.
  const [merged] = await db
    .select()
    .from(userBoards)
    .where(and(eq(userBoards.slug, slug), isNotNull(userBoards.mergedIntoBoardUuid), isNotNull(userBoards.deletedAt)))
    .orderBy(desc(userBoards.deletedAt))
    .limit(1);
  if (!merged) {
    return null;
  }
  const survivor = await followBoardMergeChain(merged.mergedIntoBoardUuid);
  return survivor ? { board: survivor, slugIsLink: survivor.ownerId === merged.ownerId } : null;
}

export async function canReadBoardBySlug(
  { board, slugIsLink, anonymousLinkAccess }: BoardSlugLink,
  wallUuid: string | null | undefined,
  viewerId: string | undefined,
): Promise<boolean> {
  if (!isSprayBoardType(board.boardType)) {
    if (!viewerId && slugIsLink && anonymousLinkAccess !== undefined) {
      return anonymousLinkAccess === true;
    }
    return canAccessBoard(board.uuid, viewerId, slugIsLink ? board.uuid : null);
  }
  if (wallUuid === board.uuid) {
    return (
      (await sprayBoardRowIsReadable(board, viewerId, 'capability')) && canAccessResource('board', board.uuid, viewerId)
    );
  }
  // The spray wall's slug alone takes the wall's enumerable rule and the
  // no-link reading, behind the legacy anonymous mask.
  if (!viewerId && !isRowAnonReadable(board)) {
    return false;
  }
  return (
    (await sprayBoardRowIsReadable(board, viewerId, 'enumerable')) &&
    canAccessResourceWithoutLink('board', board.uuid, viewerId)
  );
}
