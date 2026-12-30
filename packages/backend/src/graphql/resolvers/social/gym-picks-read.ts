import { and, asc, eq, getTableColumns, isNull, not, sql, type SQL } from 'drizzle-orm';
import { rowsFromResult } from '@boardsesh/db/client';
import { playlistVisibilityCondition } from '@boardsesh/db/queries';
import * as dbSchema from '@boardsesh/db/schema';
import type { GymPickFit, GymPicksSurface } from '@boardsesh/shared-schema';
import { db } from '../../../db/client';
import { formatOwnedPlaylist, getClimbCounts } from '../playlists/helpers/enrichment';
import { getPlaylistFollowStats } from '../playlists/helpers/follow-stats';
import { enrichBoards } from './boards';
import { gymBoardListingConditions } from './gym-discovery-filters';
import {
  GYM_INVENTORY_MAX_REFS,
  ledInventoryVariantsSql,
  ledPlaylistVariantsSql,
  type GradeCollectionHeader,
  type InventoryBoardRow,
} from './gym-inventory';
import { readIsGymRegular } from './gym-picks-newcomer';
import type { GymReportingTransaction } from './gym-reporting';

/** The board columns the fit check reads. */
export type PickBoard = Pick<
  InventoryBoardRow,
  'id' | 'uuid' | 'boardType' | 'layoutId' | 'sizeId' | 'setIds' | 'angle' | 'isAngleAdjustable'
>;

type Executor = Pick<GymReportingTransaction, 'execute'>;

/**
 * How many of one list's climbs light on one board, by the grade comparison's
 * check (`ledInventoryVariantsSql`: type, layout, size, sets, a routable angle,
 * a fixed board's own angle), and the one angle they share. Counts list rows,
 * as `climbCount` does, and stops at GYM_INVENTORY_MAX_REFS so a list that grew
 * after it was picked cannot make the read unbounded.
 */
function fitSql(board: PickBoard, playlistId: string): SQL {
  const collection: GradeCollectionHeader = { id: playlistId, uuid: '', name: '', boardType: '', layoutId: null };
  return sql`
    SELECT ${playlistId}::text AS "playlistId", count(*)::int AS "fitCount",
      CASE WHEN count(DISTINCT bounded.angle) = 1 THEN min(bounded.angle) END::int AS angle
    FROM (
      SELECT fitting.angle FROM (${ledInventoryVariantsSql(board, collection)}) fitting
      LIMIT ${GYM_INVENTORY_MAX_REFS}
    ) bounded
  `;
}

/**
 * True when a save could add this list to this board, as `assertNewPickFits`
 * checks it: at most GYM_INVENTORY_MAX_REFS climbs, and at least one lights on
 * the board. The caller checks visibility and the list's type and layout.
 *
 * CASE fixes the order: the size probe reads at most GYM_INVENTORY_MAX_REFS + 1
 * index entries, so the climb probe after it never walks a longer list, and it
 * stops at the first climb that lights.
 *
 * `OFFSET 0` keeps the climb probe per list. Without it Postgres may turn the
 * EXISTS into a hashed subplan that joins every list's climbs in the table
 * before the first row comes back (seen in EXPLAIN on a seeded dev database).
 */
export function pickableOnBoardSql(board: PickBoard, playlistId: SQL): SQL<boolean> {
  return sql<boolean>`(CASE
    WHEN EXISTS (SELECT 1 FROM playlist_climbs oversized WHERE oversized.playlist_id = ${playlistId}
      OFFSET ${GYM_INVENTORY_MAX_REFS}) THEN false
    ELSE EXISTS (SELECT 1 FROM (${ledPlaylistVariantsSql(board, playlistId)}) lit OFFSET 0)
  END)`;
}

/** Fit of each (board, list) pair in one statement, keyed `${boardId}:${playlistId}`. */
export async function readFits(
  executor: Executor,
  pairs: { board: PickBoard; playlistId: string }[],
): Promise<Map<string, GymPickFit>> {
  if (pairs.length === 0) {
    return new Map();
  }
  const statements = pairs.map(
    ({ board, playlistId }) =>
      sql`SELECT ${board.id}::text AS "boardId", fit.* FROM (${fitSql(board, playlistId)}) fit`,
  );
  const rows = rowsFromResult<{ boardId: string; playlistId: string } & GymPickFit>(
    await executor.execute(sql.join(statements, sql` UNION ALL `)),
  );
  return new Map(
    rows.map(({ boardId, playlistId, fitCount, angle }) => [`${boardId}:${playlistId}`, { fitCount, angle }]),
  );
}

export const fitKey = (boardId: number, playlistId: bigint | string) => `${boardId}:${playlistId.toString()}`;

/** Columns for a `Playlist` answer, with the viewer's role and pin riding on left joins. */
export function playlistColumns() {
  return {
    id: dbSchema.playlists.id,
    uuid: dbSchema.playlists.uuid,
    boardType: dbSchema.playlists.boardType,
    layoutId: dbSchema.playlists.layoutId,
    name: dbSchema.playlists.name,
    description: dbSchema.playlists.description,
    isPublic: dbSchema.playlists.isPublic,
    color: dbSchema.playlists.color,
    icon: dbSchema.playlists.icon,
    createdAt: dbSchema.playlists.createdAt,
    updatedAt: dbSchema.playlists.updatedAt,
    lastAccessedAt: dbSchema.playlists.lastAccessedAt,
    role: dbSchema.playlistOwnership.role,
    isPinnedByMe: sql<boolean>`${dbSchema.userPlaylistPins.id} IS NOT NULL`,
  };
}

/** Left-join conditions for `playlistColumns`: never match for a signed-out viewer. */
export function viewerPlaylistJoins(viewerId: string | null) {
  return {
    ownership: and(
      eq(dbSchema.playlistOwnership.playlistId, dbSchema.playlists.id),
      viewerId ? eq(dbSchema.playlistOwnership.userId, viewerId) : sql`false`,
    )!,
    pin: and(
      eq(dbSchema.userPlaylistPins.playlistId, dbSchema.playlists.id),
      viewerId ? eq(dbSchema.userPlaylistPins.userId, viewerId) : sql`false`,
    )!,
  };
}

type PlaylistRow = {
  id: bigint;
  uuid: string;
  boardType: string;
  layoutId: number | null;
  name: string;
  description: string | null;
  isPublic: boolean;
  color: string | null;
  icon: string | null;
  createdAt: Date;
  updatedAt: Date;
  lastAccessedAt: Date | null;
  role: string | null;
  isPinnedByMe: boolean;
};

/** `Playlist` answers in the order given. Grade band, creator and the rest come from the Playlist field resolvers. */
export async function playlistObjects(rows: PlaylistRow[], viewerId: string | null) {
  const [climbCounts, followStats] = await Promise.all([
    getClimbCounts(rows.map((row) => row.id)),
    getPlaylistFollowStats(
      rows.map((row) => row.uuid),
      viewerId,
    ),
  ]);
  return rows.map((row) => ({
    ...formatOwnedPlaylist({ ...row, role: row.role ?? '' }, climbCounts, followStats),
    userRole: row.role,
  }));
}

/** True when a signed-out climber could see this board at the gym and open this list. */
function visibleToClimbersSql(): SQL<boolean> {
  return sql<boolean>`(${and(...gymBoardListingConditions(undefined, false))} AND ${playlistVisibilityCondition(null)})`;
}

/**
 * The picks climbers may see and this staff member may not, because they and the
 * list's author are in a block. The editor never shows one, so no save names it:
 * the save has to put it back, or one person's block would take a public list
 * away from every climber. The board rules are the staff read's own, so a pick
 * whose board is gone is not kept.
 */
export function readPicksBehindBlock(tx: GymReportingTransaction, gymId: number, viewerId: string) {
  const picks = dbSchema.gymFeaturedPlaylists;
  return tx
    .select(getTableColumns(picks))
    .from(picks)
    .innerJoin(
      dbSchema.userBoards,
      and(eq(dbSchema.userBoards.id, picks.boardId), eq(dbSchema.userBoards.gymId, picks.gymId)),
    )
    .innerJoin(dbSchema.playlists, eq(dbSchema.playlists.id, picks.playlistId))
    .where(
      and(
        eq(picks.gymId, gymId),
        isNull(dbSchema.userBoards.mergedIntoBoardUuid),
        ...gymBoardListingConditions(viewerId, true),
        playlistVisibilityCondition(null),
        not(playlistVisibilityCondition(viewerId)),
      ),
    )
    .orderBy(asc(picks.position));
}

/** What a viewer who is not staff gets in place of the fit. */
const NO_FIT = { fitCount: null, angle: null } as const;

/**
 * The fit of every pick (staff only, null otherwise) and whether the viewer is
 * already a regular at the gym (signed in, and only where regulars get no
 * picks), in one read-only transaction under a 2-second statement timeout.
 * Nothing is read when neither is asked for.
 */
async function readFitsAndRegular(
  gymId: number,
  rows: { board: typeof dbSchema.userBoards.$inferSelect; playlist: { id: bigint } }[],
  regularId: string | null,
  canEdit: boolean,
): Promise<{ fits: Map<string, GymPickFit> | null; isRegular: boolean }> {
  if (!canEdit && !regularId) {
    return { fits: null, isRegular: false };
  }
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`SET LOCAL statement_timeout = '2000ms'`);
      return {
        fits: canEdit
          ? await readFits(
              tx,
              rows.map(({ board, playlist }) => ({ board: pickBoard(board), playlistId: playlist.id.toString() })),
            )
          : null,
        isRegular: regularId ? await readIsGymRegular(tx, regularId, gymId) : false,
      };
    },
    { accessMode: 'read only' },
  );
}

/**
 * A gym's picks as this viewer sees them (docs/product/gym-picks.md#who-sees-what).
 * Every row needs a live board still on this gym that the viewer may see there,
 * and a list the viewer may see. Staff (`canEdit`) also get rows hidden from
 * climbers, and every row even when they are regulars here (`shownToViewer` false).
 * On HOME there is no newcomer rule, and staff get only what climbers get.
 *
 * Only staff get `fitCount` and `angle`: this runs on every gym page view, and
 * the fit check can read GYM_INVENTORY_MAX_REFS rows per pick. Climbers get
 * null and rely on the check `setGymPicks` made when the pick was saved.
 */
export async function readGymPicks(gymId: number, viewerId: string | null, canEdit: boolean, surface: GymPicksSurface) {
  const joins = viewerPlaylistJoins(viewerId);
  const picks = dbSchema.gymFeaturedPlaylists;
  const rows = await db
    .select({
      board: dbSchema.userBoards,
      playlist: playlistColumns(),
      isVisibleToClimbers: visibleToClimbersSql(),
    })
    .from(picks)
    .innerJoin(
      dbSchema.userBoards,
      and(eq(dbSchema.userBoards.id, picks.boardId), eq(dbSchema.userBoards.gymId, picks.gymId)),
    )
    .innerJoin(dbSchema.playlists, eq(dbSchema.playlists.id, picks.playlistId))
    .leftJoin(dbSchema.playlistOwnership, joins.ownership)
    .leftJoin(dbSchema.userPlaylistPins, joins.pin)
    .where(
      and(
        eq(picks.gymId, gymId),
        isNull(dbSchema.userBoards.mergedIntoBoardUuid),
        ...gymBoardListingConditions(viewerId ?? undefined, canEdit),
        playlistVisibilityCondition(viewerId),
        canEdit && surface !== 'HOME' ? undefined : visibleToClimbersSql(),
      ),
    )
    .orderBy(asc(picks.position));
  if (rows.length === 0) {
    return [];
  }
  const regularId = surface === 'HOME' ? null : viewerId;
  const { fits, isRegular } = await readFitsAndRegular(gymId, rows, regularId, canEdit);
  // One answer for the whole gym: a regular gets none of its picks, staff get them all.
  if (isRegular && !canEdit) {
    return [];
  }
  const shown = rows.map((row) => ({ ...row, shownToViewer: !isRegular }));
  const [boards, playlists] = await Promise.all([
    enrichBoards(
      shown.map(({ board }) => ({ board })),
      viewerId ?? undefined,
    ),
    playlistObjects(
      shown.map(({ playlist }) => playlist),
      viewerId,
    ),
  ]);
  const boardsByUuid = new Map(boards.map((board) => [board.uuid, board]));
  return shown
    .flatMap(({ board, isVisibleToClimbers, shownToViewer }, index) => {
      const enriched = boardsByUuid.get(board.uuid);
      if (!enriched) {
        return [];
      }
      // Staff always have a fit row; climbers never ask for one.
      const fit = fits ? (fits.get(fitKey(board.id, playlists[index].id)) ?? { fitCount: 0, angle: null }) : NO_FIT;
      return [{ board: enriched, playlist: playlists[index], ...fit, isVisibleToClimbers, shownToViewer }];
    })
    .map((pick, position) => ({ position, ...pick }));
}

export function pickBoard(board: typeof dbSchema.userBoards.$inferSelect): PickBoard {
  return {
    id: board.id,
    uuid: board.uuid,
    boardType: board.boardType,
    layoutId: Number(board.layoutId),
    sizeId: Number(board.sizeId),
    setIds: board.setIds,
    angle: Number(board.angle),
    isAngleAdjustable: board.isAngleAdjustable,
  };
}
