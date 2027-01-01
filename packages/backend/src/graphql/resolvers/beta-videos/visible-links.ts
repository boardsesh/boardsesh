import { and, inArray } from 'drizzle-orm';
import { publicBetaEnabled } from '@boardsesh/db/queries';
import { boardBetaLinks as links } from '@boardsesh/db/schema';
import { db } from '../../../db/client';
import { visibleBoardIdentityIds } from '../../../services/privacy';
import { betaLogReadable } from '../shared/beta-privacy';

type Video = { tickUuid: string | null; boardId: number | null; angle: number | null; link: string };

/**
 * A link may have been cached while its log was public. Recheck the current
 * attachment and log permissions on the primary before returning any of the
 * fields copied from a log. A removed or replaced attachment also fails closed.
 */
async function visibleLinks(items: readonly Video[], viewerId: string | null | undefined) {
  const ids = items.flatMap(({ tickUuid }) => (tickUuid ? [tickUuid] : []));
  if (!publicBetaEnabled()) {
    return null;
  }
  if (ids.length === 0) {
    return new Map<string, string>();
  }
  const rows = await db
    .select({ tickUuid: links.tickUuid, link: links.link })
    .from(links)
    .where(and(inArray(links.tickUuid, ids), betaLogReadable(viewerId)));
  return new Map(rows.map(({ tickUuid, link }) => [tickUuid, link]));
}

export async function withVisibleBetaBoards<T extends Video>(
  items: readonly T[],
  viewerId: string | null | undefined,
  authorOf: (item: T) => string | null = () => null,
): Promise<T[]> {
  const [visible, readable] = await Promise.all([
    visibleBoardIdentityIds(
      items.map((item) => item.boardId),
      viewerId,
    ),
    visibleLinks(items, viewerId),
  ]);
  return items.map((item) => {
    // Older log deletions only cleared tickUuid. A board on a detached
    // link identifies metadata copied from the log. Standalone links have no board.
    if (readable && (item.tickUuid ? readable.get(item.tickUuid) !== item.link : item.boardId != null)) {
      return { ...item, tickUuid: null, boardId: null, angle: null };
    }
    if (item.boardId == null || visible.has(item.boardId) || (!!viewerId && authorOf(item) === viewerId)) {
      return item;
    }
    return { ...item, boardId: null };
  });
}
