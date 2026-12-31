import { and, eq, not, sql, type SQL } from 'drizzle-orm';
import type { Climb } from '@boardsesh/shared-schema';
import * as dbSchema from '@boardsesh/db/schema';
import {
  climbDraftVisibilityCondition,
  sprayClimbVisibilityCondition,
  unavailableCatalogClimbCondition,
  isRecommendationType,
  type RecommendationType,
} from '@boardsesh/db/queries';
import type { WeekOnBoardReason, WeekOnBoardStep } from '@boardsesh/shared-schema/generated';
import { db } from '../../../../db/client';
import { UNIFIED_TABLES } from '../../../../db/queries/util/table-select';
import {
  activeBoardFromFields,
  allBoardsHydrateOptions,
  naturalRankOrder,
  type ActiveBoardFields,
  type PlaylistPage,
  type PlaylistViewSource,
} from './playlist-view';

// What the smart lists share: the shape of their answer, and their rows as a
// `PlaylistViewSource`. The logbook lists (`queries/smart-playlists.ts`) and
// Climb later (`climb-later/smart-list.ts`) each bring their own rows.

// Logbook-derived smart playlists (computed from the user's own ticks).
export type LogbookPlaylistType = 'FIVE_STARS' | 'MOST_REPEATED' | 'PROJECTS';
/**
 * The climber's favourites, private to them. `LIKED_CLIMBS` is what apps from
 * before the list was renamed ask for: the same climbs, in the same order, under the
 * uuids those apps know them by (`likedClimbsListSql`).
 */
export type ClimbLaterPlaylistType = 'CLIMB_LATER' | 'LIKED_CLIMBS';
// Catalog-derived recommendations (computed for the user's board) share the
// same query envelope but a different candidate source.
/** The full lists behind Home's "This week on your board". */
export type WeekPlaylistType = 'RECOMMENDED_TRENDING' | 'RECOMMENDED_FRESH';
export type RecommendationPlaylistType = RecommendationType | WeekPlaylistType;
export type SmartPlaylistType =
  | LogbookPlaylistType
  | ClimbLaterPlaylistType
  | RecommendationPlaylistType
  | 'CREATED_CLIMBS';

export const isClimbLaterPlaylistType = (type: string): type is ClimbLaterPlaylistType =>
  type === 'CLIMB_LATER' || type === 'LIKED_CLIMBS';

export const isWeekPlaylistType = (type: string): type is WeekPlaylistType =>
  type === 'RECOMMENDED_TRENDING' || type === 'RECOMMENDED_FRESH';

export const isRecommendationPlaylistType = (type: string): type is RecommendationPlaylistType =>
  isWeekPlaylistType(type) || isRecommendationType(type);

export type SmartPlaylistMeta = {
  type: SmartPlaylistType;
  userId: string;
  userName: string;
  userAvatar: string | null;
  climbCount: number;
};

export type SmartPlaylistPage = {
  meta: SmartPlaylistMeta;
  climbs: Climb[];
  totalCount: number;
  /** Only under a filtering view: the list's count with no view filter applied. */
  unfilteredCount?: number | null;
  hasMore: boolean;
  /** Only on the week lists: how far the list had to look, and why each climb is on it. */
  step?: WeekOnBoardStep | null;
  reasons?: WeekOnBoardReason[];
};

/** The alias the view queries read a smart list's rows under. */
const SMART_ROWS = 'smart_refs';

function smartRowsColumn(column: 'climb_uuid' | 'board_type' | 'angle' | 'natural_rank'): SQL {
  return sql`${sql.identifier(SMART_ROWS)}.${sql.identifier(column)}`;
}

/**
 * The list's own order as a 1-based rank over every row, with ties broken on
 * the row key like the lists' paged queries, which a view must have for OFFSET
 * paging to neither repeat nor skip a row.
 */
export function naturalRankSql(order: SQL) {
  return sql<number>`ROW_NUMBER() OVER (ORDER BY ${order})`.as('natural_rank');
}

/**
 * A smart list's rows, `(climb_uuid, board_type, natural_rank)`, as a view
 * source. `keepsAngle` says the rows also carry the `angle` the list stored for
 * each climb.
 *
 * What the app shows: a climb on the active board's type at the wall angle (the
 * row reads its live stats there), any other at the angle the list kept, and at
 * its most-ascended angle when it kept none. The sort and the grade filters read
 * the same angle, so the order matches the grade on the row (`allBoardsScope`'s
 * rule). The hydrator's own visibility rules apply before paging, so a row it
 * would drop never takes a page slot or a place in the counts.
 */
export function smartRowsViewSource(
  rowsSql: SQL,
  input: ActiveBoardFields,
  viewerUserId: string | null | undefined,
  { keepsAngle = false }: { keepsAngle?: boolean } = {},
): PlaylistViewSource {
  const climbs = UNIFIED_TABLES.climbs;
  const activeBoard = activeBoardFromFields(input);
  const { activeAngle } = input;
  const keptAngle = keepsAngle ? smartRowsColumn('angle') : sql`NULL::int`;
  const offActiveBoardAngle = keepsAngle ? keptAngle : null;
  return {
    rows: sql`(${rowsSql}) AS ${sql.identifier(SMART_ROWS)}`,
    climbJoin: and(
      eq(climbs.boardType, smartRowsColumn('board_type')),
      eq(climbs.uuid, smartRowsColumn('climb_uuid')),
    )!,
    where: and(
      not(unavailableCatalogClimbCondition()),
      climbDraftVisibilityCondition(
        { boardType: climbs.boardType, userId: climbs.userId, isDraft: climbs.isDraft },
        viewerUserId,
      ),
      sprayClimbVisibilityCondition({ boardType: climbs.boardType, layoutId: climbs.layoutId }, viewerUserId ?? null),
    ),
    refColumns: {
      climbUuid: sql<string>`${smartRowsColumn('climb_uuid')}`,
      playlistAngle: sql<number | null>`${keptAngle}`,
    },
    preferredAngle:
      activeBoard != null && activeAngle != null
        ? sql`CASE WHEN ${climbs.boardType} = ${activeBoard.boardName} THEN ${activeAngle}::int ELSE ${keptAngle} END`
        : offActiveBoardAngle,
    activeBoard,
    order: naturalRankOrder(smartRowsColumn('natural_rank')),
    hydrateOptions: (items) => allBoardsHydrateOptions(input, items),
  };
}

/**
 * The meta and page of a list under a view. The hero count is the list's,
 * before the view's filters, on page 0, the page clients read the meta from;
 * `unfilteredCount` is computed for page 0 only, so later pages of a filtering
 * view fall back to the filtered count.
 */
export function viewResult(meta: Omit<SmartPlaylistMeta, 'climbCount'>, viewPage: PlaylistPage): SmartPlaylistPage {
  return {
    meta: { ...meta, climbCount: viewPage.unfilteredCount ?? viewPage.totalCount },
    climbs: viewPage.climbs,
    totalCount: viewPage.totalCount,
    unfilteredCount: viewPage.unfilteredCount ?? null,
    hasMore: viewPage.hasMore,
  };
}

/** Display name + avatar for the playlist hero, or null if the user is gone. */
export async function fetchUserMeta(userId: string): Promise<{ userName: string; userAvatar: string | null } | null> {
  const [user] = await db
    .select({
      name: dbSchema.users.name,
      image: dbSchema.users.image,
      displayName: dbSchema.userProfiles.displayName,
      avatarUrl: dbSchema.userProfiles.avatarUrl,
    })
    .from(dbSchema.users)
    .leftJoin(dbSchema.userProfiles, eq(dbSchema.userProfiles.userId, dbSchema.users.id))
    .where(eq(dbSchema.users.id, userId))
    .limit(1);
  if (!user) {
    return null;
  }
  return {
    userName: user.displayName || user.name || 'Climber',
    userAvatar: user.avatarUrl || user.image || null,
  };
}
