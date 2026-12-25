import {
  canServeLocalUserData,
  isScopeDownloadComplete,
  parseOfflineBoardKey,
  type OfflineDatabase,
  type SqlValue,
  type OfflineBoardScope,
} from '@boardsesh/offline-sync';
import { isSizeScopedBoard } from '@boardsesh/board-config';
import type {
  Playlist,
  PlaylistCoverClimb,
  GetAllUserPlaylistsInput,
  GetAllUserPlaylistsQueryResponse,
  GetUserPlaylistsInput,
  GetUserPlaylistsQueryResponse,
  GetPlaylistQueryResponse,
  GetPlaylistsForClimbInput,
  GetPlaylistsForClimbQueryResponse,
  GetPlaylistsForClimbsInput,
  GetPlaylistsForClimbsQueryResponse,
  GetPlaylistClimbsInput,
  GetPlaylistClimbsQueryResponse,
  PlaylistSettersInput,
  GetPlaylistSettersQueryResponse,
} from '@boardsesh/graphql/operations/playlists';
import { parseCompatibleSizeIds } from './search-climbs-local';
import {
  boardScope,
  readMemberClimbsLocal,
  readMemberSettersLocal,
  unsupportedFilterReason,
  withOwner,
  type SqlFragment,
} from './climb-list-members-local';
import { withdrawnClimbTombstoneSql } from '@boardsesh/offline-sync/withdrawn-climb';

type PlaylistRow = {
  uuid: string;
  board_type: string;
  layout_id: number | null;
  name: string;
  description: string | null;
  is_public: number | null;
  color: string | null;
  icon: string | null;
  created_at: string;
  updated_at: string;
  last_accessed_at: string | null;
  climb_count: number;
};

export type PlaylistLocalUnavailableReason = 'user_data_unavailable' | 'board_not_downloaded' | 'filter_unsupported';

function mapPlaylist(row: PlaylistRow): Playlist {
  return {
    // SQLite stores UUIDs, not the server's numeric IDs. Every playlist write
    // accepts the UUID; using it here also keeps picker and detail IDs aligned.
    id: row.uuid,
    uuid: row.uuid,
    boardType: row.board_type,
    layoutId: row.layout_id,
    name: row.name,
    description: row.description ?? undefined,
    isPublic: row.is_public === 1,
    color: row.color ?? undefined,
    icon: row.icon ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    lastAccessedAt: row.last_accessed_at,
    climbCount: Number(row.climb_count),
    // Only owned playlists sync. Pins and follower aggregates do not sync;
    // these offline defaults are replaced by the next network answer.
    userRole: 'owner',
    followerCount: 0,
    isFollowedByMe: false,
    isPinnedByMe: false,
  };
}

const PLAYLIST_MEMBER_NOT_WITHDRAWN = `(${withdrawnClimbTombstoneSql('c.')}) IS NOT TRUE`;
const PLAYLIST_SELECT = `SELECT p.*, (
  SELECT COUNT(*) FROM playlist_climbs pc LEFT JOIN board_climbs c ON c.uuid = pc.climb_uuid
  WHERE pc.playlist_uuid = p.uuid AND ${PLAYLIST_MEMBER_NOT_WITHDRAWN}
) AS climb_count FROM playlists p`;
// The server's numeric ID is not mirrored. UUID is the stable offline tie-break.
const PLAYLIST_ORDER = 'ORDER BY COALESCE(p.last_accessed_at, p.updated_at) DESC, p.uuid DESC';

function playlistScope(input: { boardType?: string; layoutId?: number }): SqlFragment {
  const clauses: string[] = [];
  const binds: SqlValue[] = [];
  if (input.boardType) {
    clauses.push('p.board_type = ?');
    binds.push(input.boardType);
  }
  if (input.layoutId != null) {
    clauses.push('(p.layout_id = ? OR p.layout_id IS NULL)');
    binds.push(input.layoutId);
  }
  return { sql: clauses.length ? clauses.join(' AND ') : '1 = 1', binds };
}

export async function getAllUserPlaylistsLocal(
  db: OfflineDatabase,
  input: GetAllUserPlaylistsInput,
  viewerId: string,
): Promise<GetAllUserPlaylistsQueryResponse | null> {
  // Only owned playlists sync, so a saved list (SAVED, or ALL with the saved
  // ones in it) cannot be answered here: decline rather than pass the owned
  // ones off as the climber's saved library.
  if (input.source && input.source !== 'OWNED') {
    return null;
  }
  return withOwner(db, viewerId, async () => {
    const scope = playlistScope(input);
    const page = input.page ?? 0;
    const pageSize = input.pageSize ?? 20;
    const count = await db.getFirstAsync<{ total: number }>(
      `SELECT COUNT(*) AS total FROM playlists p WHERE ${scope.sql}`,
      scope.binds,
    );
    const rows = await db.getAllAsync<PlaylistRow>(
      `${PLAYLIST_SELECT} WHERE ${scope.sql} ${PLAYLIST_ORDER} LIMIT ? OFFSET ?`,
      [...scope.binds, pageSize + 1, page * pageSize],
    );
    return {
      allUserPlaylists: {
        playlists: rows.slice(0, pageSize).map(mapPlaylist),
        totalCount: Number(count?.total ?? 0),
        hasMore: rows.length > pageSize,
      },
    };
  });
}

/**
 * `coverClimbs` as the server answers it (`cover-climbs.ts` in the backend), read
 * from the phone: how many climbs a cover asks for at most, and how many rows of
 * one playlist the walk reads before it gives up and the list keeps its colour.
 */
export const LOCAL_COVER_CLIMBS_MAX_LIMIT = 3;
export const LOCAL_COVER_CLIMBS_WALK_CAP = 12;

type CoverClimbRow = {
  playlist_uuid: string;
  uuid: string;
  frames: string;
  layout_id: number;
  compatible_size_ids: string | null;
};

/**
 * The first `limit` climbs of each playlist by position that a cover can draw,
 * from `playlist_climbs ⋈ board_climbs`, so the climber's own lists keep their
 * covers with no signal. A climb whose board is not downloaded has no
 * `board_climbs` row and is skipped, as the server skips one it cannot draw.
 *
 * The same rules as the server's cover, so a cover does not change when the
 * phone goes offline:
 *  - the first {@link LOCAL_COVER_CLIMBS_WALK_CAP} rows by position are walked,
 *    and a skipped climb's place goes to the next one;
 *  - on the playlist's own board type, with frames and a layout;
 *  - published and listed, so no draft is drawn, the owner's own included
 *    (`publicClimbCondition`; stricter than the draft rule a climb read uses,
 *    `COALESCE(is_draft, 0) = 0 OR user_id = viewer`);
 *  - not hidden by the community, and not a retired Quantum route.
 * A spray climb reaches the phone only through a wall the climber may see (the
 * sync and the privacy cleanup keep it that way), as the playlist read assumes.
 *
 * Ties on position fall back to added-at, then the climb's uuid, so the answer
 * is the same on every read (the server breaks them in index order instead).
 */
async function readCoverClimbsLocal(
  db: OfflineDatabase,
  playlistUuids: readonly string[],
  limit: number,
): Promise<Map<string, PlaylistCoverClimb[]>> {
  const covers = new Map<string, PlaylistCoverClimb[]>();
  const uuids = [...new Set(playlistUuids)];
  if (uuids.length === 0) {
    return covers;
  }
  const coverLimit = Math.min(LOCAL_COVER_CLIMBS_MAX_LIMIT, Math.max(1, Math.trunc(limit)));
  for (let start = 0; start < uuids.length; start += 400) {
    const chunk = uuids.slice(start, start + 400);
    const rows = await db.getAllAsync<CoverClimbRow>(
      `WITH walked AS (
        SELECT pc.playlist_uuid, pc.climb_uuid,
          ROW_NUMBER() OVER (PARTITION BY pc.playlist_uuid ORDER BY pc.position, pc.added_at, pc.climb_uuid) AS walk_rank
        FROM playlist_climbs pc
        WHERE pc.playlist_uuid IN (${chunk.map(() => '?').join(', ')})
      ), drawable AS (
        SELECT w.playlist_uuid, c.uuid, c.frames, c.layout_id, c.compatible_size_ids,
          ROW_NUMBER() OVER (PARTITION BY w.playlist_uuid ORDER BY w.walk_rank) AS cover_rank
        FROM walked w
        JOIN playlists p ON p.uuid = w.playlist_uuid
        JOIN board_climbs c ON c.uuid = w.climb_uuid
        WHERE w.walk_rank <= ?
          AND c.board_type = p.board_type
          AND c.frames IS NOT NULL AND c.frames <> ''
          AND c.layout_id IS NOT NULL
          AND COALESCE(c.is_draft, 0) = 0 AND c.is_listed = 1
          AND COALESCE(c.is_hidden, 0) = 0
          AND ${PLAYLIST_MEMBER_NOT_WITHDRAWN}
      )
      SELECT playlist_uuid, uuid, frames, layout_id, compatible_size_ids FROM drawable
      WHERE cover_rank <= ? ORDER BY playlist_uuid, cover_rank`,
      [...chunk, LOCAL_COVER_CLIMBS_WALK_CAP, coverLimit],
    );
    for (const row of rows) {
      const cover: PlaylistCoverClimb = {
        uuid: row.uuid,
        frames: row.frames,
        layoutId: row.layout_id,
        compatibleSizeIds: parseCompatibleSizeIds(row.compatible_size_ids),
      };
      const existing = covers.get(row.playlist_uuid);
      if (existing) {
        existing.push(cover);
      } else {
        covers.set(row.playlist_uuid, [cover]);
      }
    }
  }
  return covers;
}

/**
 * `getAllUserPlaylistsLocal` with each playlist's `coverClimbs`, for the hub's
 * documents that ask for them (`GET_OWN_PLAYLISTS_WITH_COVER`,
 * `GET_LIBRARY_PLAYLISTS_WITH_COVER`). A playlist with nothing to draw gets an
 * empty list, as the server answers, and its tile shows its colour.
 */
export async function getAllUserPlaylistsWithCoversLocal(
  db: OfflineDatabase,
  input: GetAllUserPlaylistsInput,
  viewerId: string,
  coverLimit: number,
): Promise<GetAllUserPlaylistsQueryResponse | null> {
  if (input.source && input.source !== 'OWNED') {
    return null;
  }
  return withOwner(db, viewerId, async () => {
    const library = await getAllUserPlaylistsLocal(db, input, viewerId);
    if (!library) {
      return null;
    }
    const { playlists } = library.allUserPlaylists;
    const covers = await readCoverClimbsLocal(
      db,
      playlists.map((playlist) => playlist.uuid),
      coverLimit,
    );
    return {
      allUserPlaylists: {
        ...library.allUserPlaylists,
        playlists: playlists.map((playlist) => ({ ...playlist, coverClimbs: covers.get(playlist.uuid) ?? [] })),
      },
    };
  });
}

export async function getUserPlaylistsLocal(
  db: OfflineDatabase,
  input: GetUserPlaylistsInput,
  viewerId: string,
): Promise<GetUserPlaylistsQueryResponse | null> {
  return withOwner(db, viewerId, async () => {
    const scope = playlistScope(input);
    const rows = await db.getAllAsync<PlaylistRow>(
      `${PLAYLIST_SELECT} WHERE ${scope.sql} ${PLAYLIST_ORDER}`,
      scope.binds,
    );
    return { userPlaylists: rows.map(mapPlaylist) };
  });
}

export async function getPlaylistLocal(
  db: OfflineDatabase,
  playlistId: string,
  viewerId: string,
): Promise<GetPlaylistQueryResponse | null> {
  return withOwner(db, viewerId, async () => {
    const row = await db.getFirstAsync<PlaylistRow>(`${PLAYLIST_SELECT} WHERE p.uuid = ?`, [playlistId]);
    // A public playlist that isn't owned/synced must ask the server, rather
    // than becoming an authoritative "not found" in the query cache.
    return row ? { playlist: mapPlaylist(row) } : null;
  });
}

export async function getPlaylistsForClimbsLocal(
  db: OfflineDatabase,
  input: GetPlaylistsForClimbsInput,
  viewerId: string,
): Promise<GetPlaylistsForClimbsQueryResponse | null> {
  return withOwner(db, viewerId, async () => {
    const memberships = new Map<string, string[]>();
    const climbUuids = [...new Set(input.climbUuids)];
    const scope = playlistScope(input);
    for (let start = 0; start < climbUuids.length; start += 400) {
      const chunk = climbUuids.slice(start, start + 400);
      const rows = await db.getAllAsync<{ climb_uuid: string; playlist_uuid: string }>(
        `SELECT pc.climb_uuid, pc.playlist_uuid FROM playlist_climbs pc JOIN playlists p ON p.uuid = pc.playlist_uuid
         WHERE ${scope.sql} AND pc.climb_uuid IN (${chunk.map(() => '?').join(', ')}) ORDER BY pc.climb_uuid, pc.playlist_uuid`,
        [...scope.binds, ...chunk],
      );
      for (const row of rows) {
        const existing = memberships.get(row.climb_uuid);
        if (existing) {
          existing.push(row.playlist_uuid);
        } else {
          memberships.set(row.climb_uuid, [row.playlist_uuid]);
        }
      }
    }
    return { playlistsForClimbs: [...memberships].map(([climbUuid, playlistUuids]) => ({ climbUuid, playlistUuids })) };
  });
}

export async function getPlaylistsForClimbLocal(
  db: OfflineDatabase,
  input: GetPlaylistsForClimbInput,
  viewerId: string,
): Promise<GetPlaylistsForClimbQueryResponse | null> {
  const response = await getPlaylistsForClimbsLocal(db, { ...input, climbUuids: [input.climbUuid] }, viewerId);
  return response ? { playlistsForClimb: response.playlistsForClimbs[0]?.playlistUuids ?? [] } : null;
}

type CoverageRow = {
  uuid: string | null;
  board_type: string | null;
  layout_id: number | null;
  compatible_size_ids: string | null;
};

async function completePlaylistCoverage(db: OfflineDatabase, playlistId: string, viewerId: string): Promise<boolean> {
  const rows = await db.getAllAsync<CoverageRow>(
    `SELECT c.uuid, c.board_type, c.layout_id, c.compatible_size_ids FROM playlist_climbs pc
     LEFT JOIN board_climbs c ON c.uuid = pc.climb_uuid WHERE pc.playlist_uuid = ?
       AND ${PLAYLIST_MEMBER_NOT_WITHDRAWN}
       AND (c.uuid IS NULL OR COALESCE(c.is_draft, 0) = 0 OR c.user_id = ?
         OR (c.board_type = 'spray' AND EXISTS (SELECT 1 FROM spray_walls wall WHERE wall.layout_id = c.layout_id)))`,
    [playlistId, viewerId],
  );
  if (!rows.length) {
    return true;
  }
  if (rows.some((row) => !row.uuid || !row.board_type || row.layout_id == null)) {
    return false;
  }
  // Read settings once and probe each downloaded scope once, rather than one
  // asynchronous scope probe per climb in a long playlist.
  const { getSetting } = await import('../../settings/hooks');
  const scopes: OfflineBoardScope[] = [];
  for (const scopeKey of getSetting('syncEnabledBoards')) {
    const scope = parseOfflineBoardKey(scopeKey);
    if (scope && (await isScopeDownloadComplete(db, scopeKey))) {
      scopes.push(scope);
    }
  }
  return rows.every((row) =>
    scopes.some(
      (scope) =>
        scope.boardType === row.board_type &&
        scope.layoutId === row.layout_id &&
        (!isSizeScopedBoard(scope.boardType) ||
          (parseCompatibleSizeIds(row.compatible_size_ids) ?? []).includes(scope.sizeId)),
    ),
  );
}

export async function getPlaylistReadUnavailableReason(
  db: OfflineDatabase,
  input: GetPlaylistClimbsInput,
  viewerId: string,
): Promise<PlaylistLocalUnavailableReason | null> {
  if (!(await canServeLocalUserData(db, viewerId))) {
    return 'user_data_unavailable';
  }
  if (!(await db.getFirstAsync('SELECT uuid FROM playlists WHERE uuid = ?', [input.playlistId]))) {
    return 'user_data_unavailable';
  }
  const unsupported = await unsupportedFilterReason(db, input);
  if (unsupported) {
    return unsupported;
  }
  return (await completePlaylistCoverage(db, input.playlistId, viewerId)) ? null : 'board_not_downloaded';
}

export async function canServePlaylistClimbsLocal(
  db: OfflineDatabase,
  input: GetPlaylistClimbsInput,
  viewerId: string,
): Promise<boolean> {
  return (await getPlaylistReadUnavailableReason(db, input, viewerId)) === null;
}

export async function canServePlaylistSettersLocal(
  db: OfflineDatabase,
  input: PlaylistSettersInput,
  viewerId: string,
): Promise<boolean> {
  return (
    !!input.playlistId && (await canServePlaylistClimbsLocal(db, { ...input, playlistId: input.playlistId }, viewerId))
  );
}

function playlistBase(input: GetPlaylistClimbsInput, viewerId: string): SqlFragment {
  const resolvePreferred = (): SqlFragment => {
    if (input.boardName && input.angle != null) {
      return {
        sql: '?',
        binds: [input.angle],
      };
    }
    if (input.activeBoardName != null && input.activeAngle != null) {
      return {
        sql: 'CASE WHEN c.board_type = ? THEN ? ELSE pc.angle END',
        binds: [input.activeBoardName, input.activeAngle],
      };
    }
    return {
      sql: 'pc.angle',
      binds: [],
    };
  };
  const preferred: SqlFragment = resolvePreferred();
  const scope = input.boardName
    ? boardScope({ boardName: input.boardName, layoutId: input.layoutId, sizeId: input.sizeId, setIds: input.setIds })
    : { sql: '1 = 1', binds: [] };
  return {
    sql: `WITH playlist_members AS (
      SELECT c.*, pc.position, pc.added_at AS playlist_added_at, pc.angle AS playlist_angle,
        ${preferred.sql} AS preferred_angle
      FROM playlist_climbs pc JOIN board_climbs c ON c.uuid = pc.climb_uuid
      WHERE pc.playlist_uuid = ? AND ${PLAYLIST_MEMBER_NOT_WITHDRAWN} AND (COALESCE(c.is_draft, 0) = 0 OR c.user_id = ?
        OR (c.board_type = 'spray' AND EXISTS (SELECT 1 FROM spray_walls wall WHERE wall.layout_id = c.layout_id))) AND ${scope.sql}
    )`,
    binds: [...preferred.binds, input.playlistId, viewerId, ...scope.binds],
  };
}

export async function getPlaylistClimbsLocal(
  db: OfflineDatabase,
  input: GetPlaylistClimbsInput,
  viewerId: string,
): Promise<GetPlaylistClimbsQueryResponse | null> {
  return withOwner(db, viewerId, async () => {
    if (!(await canServePlaylistClimbsLocal(db, input, viewerId))) {
      return null;
    }
    return { playlistClimbs: await readMemberClimbsLocal(db, playlistBase(input, viewerId), input, viewerId) };
  });
}

export async function getPlaylistSettersLocal(
  db: OfflineDatabase,
  input: PlaylistSettersInput,
  viewerId: string,
): Promise<GetPlaylistSettersQueryResponse | null> {
  return withOwner(db, viewerId, async () => {
    if (!input.playlistId || !(await canServePlaylistSettersLocal(db, input, viewerId))) {
      return null;
    }
    const base = playlistBase({ ...input, playlistId: input.playlistId }, viewerId);
    return { playlistSetters: await readMemberSettersLocal(db, base, input.search) };
  });
}
