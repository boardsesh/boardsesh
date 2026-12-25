// Reading one page of a list of climbs from SQLite: a playlist, or Climb later.
// The list brings its members as a CTE; the filters, sorts, counts and rows are
// the same for both, and follow the server's `PlaylistViewSource`.

import { canServeLocalUserData, getLocalUserId, type OfflineDatabase, type SqlValue } from '@boardsesh/offline-sync';
import { isSizeScopedBoard } from '@boardsesh/board-config';
import { PLAYLIST_SORT_DEFAULT_ORDER } from '@boardsesh/climb-filters';
import type { ClimbSearchInput } from '@boardsesh/shared-schema';
import type {
  GetPlaylistClimbsInput,
  GetPlaylistClimbsQueryResponse,
  GetPlaylistSettersQueryResponse,
} from '@boardsesh/graphql/operations/playlists';
import {
  buildJoinAndWhere,
  isOfflineSearchSupported,
  mapRowToClimb,
  MY_GRADE_SUBQUERY,
  parseSetIds,
  RANDOM_ORDER_EXPR,
  sortColumnSql,
  type LocalClimbRow,
} from './search-climbs-local';
import { canReadFollowedAuthors, followedAuthorsLocalCondition } from './followed-authors-local';

export type SqlFragment = { sql: string; binds: SqlValue[] };

/** What a page is asked for: a playlist's input, without which playlist. */
export type MemberListInput = Omit<GetPlaylistClimbsInput, 'playlistId'>;

type ActiveBoard = { boardName: string; layoutId?: number; sizeId?: number; setIds?: string; angle?: number };
/** A declined gate is null, never a made-up empty playlist/library. */
export async function withOwner<Response>(
  db: OfflineDatabase,
  viewerId: string,
  read: () => Promise<Response | null>,
): Promise<Response | null> {
  if (!(await canServeLocalUserData(db, viewerId)) || (await getLocalUserId(db)) !== viewerId) {
    return null;
  }
  const response = await read();
  return (await canServeLocalUserData(db, viewerId)) && (await getLocalUserId(db)) === viewerId ? response : null;
}

function activeBoardOf(input: MemberListInput): ActiveBoard | null {
  const boardName = input.boardName ?? input.activeBoardName;
  if (!boardName) {
    return null;
  }
  return input.boardName
    ? { boardName, layoutId: input.layoutId, sizeId: input.sizeId, setIds: input.setIds, angle: input.angle }
    : {
        boardName,
        layoutId: input.activeLayoutId,
        sizeId: input.activeSizeId,
        setIds: input.activeSetIds,
        angle: input.activeAngle,
      };
}

export function filterInputs(input: MemberListInput) {
  const board = activeBoardOf(input);
  const completeBoard = board?.layoutId != null && board.angle != null ? board : null;
  const {
    hideAttempted,
    hideCompleted,
    showOnlyAttempted,
    showOnlyCompleted,
    minUserRating,
    onlyRatedByMe,
    onlyFavorited,
    onlyFollowedAuthors,
    onlyWithBetaVideos,
    onlyTallClimbs,
    onlyWideClimbs,
    holdsFilter,
    zoneBox,
    onlyActiveBoard,
    sortBy: _sortBy,
    sortOrder: _sortOrder,
    sortSeed: _sortSeed,
    ...allRows
  } = input.view ?? {};
  const base: ClimbSearchInput = {
    boardName: completeBoard?.boardName ?? 'kilter',
    layoutId: completeBoard?.layoutId ?? 0,
    sizeId: completeBoard?.sizeId ?? 0,
    setIds: completeBoard?.setIds ?? '',
    angle: completeBoard?.angle ?? 0,
  };
  const personalGrades =
    !!completeBoard &&
    !!allRows.useMyGrades &&
    (!!allRows.minGrade || !!allRows.maxGrade || input.view?.sortBy === 'difficulty');
  const globalInput: ClimbSearchInput = { ...base, ...allRows, useMyGrades: personalGrades };
  const activeInput: ClimbSearchInput = {
    ...base,
    hideAttempted,
    hideCompleted,
    showOnlyAttempted,
    showOnlyCompleted,
    minUserRating,
    onlyRatedByMe,
    onlyFavorited,
    onlyFollowedAuthors,
    onlyWithBetaVideos,
    onlyTallClimbs,
    onlyWideClimbs,
    holdsFilter,
    zoneBox,
  };
  const activeFilter = Object.entries(activeInput).some(
    ([key, field]) =>
      !(key in base) && (field !== null && typeof field === 'object' ? Object.keys(field).length > 0 : !!field),
  );
  return {
    board: completeBoard,
    globalInput,
    activeInput,
    personalGrades,
    needsActiveBoard: !!onlyActiveBoard || activeFilter,
  };
}

/** Playlist geometry deliberately accepts NULL required sets, unlike catalogue search. */
export function boardScope(board: ActiveBoard): SqlFragment {
  const clauses = ['c.board_type = ?'];
  const binds: SqlValue[] = [board.boardName];
  if (board.layoutId != null) {
    clauses.push('c.layout_id = ?');
    binds.push(board.layoutId);
  }
  if (board.sizeId != null && isSizeScopedBoard(board.boardName)) {
    clauses.push('EXISTS (SELECT 1 FROM json_each(c.compatible_size_ids) WHERE value = ?)');
    binds.push(board.sizeId);
  }
  const setIds = parseSetIds(board.setIds);
  if (setIds.length) {
    clauses.push(
      `(c.required_set_ids IS NULL OR NOT EXISTS (SELECT 1 FROM json_each(c.required_set_ids) WHERE value NOT IN (${setIds.map(() => '?').join(', ')})))`,
    );
    binds.push(...setIds);
  }
  return { sql: clauses.join(' AND '), binds };
}

/** Why the phone cannot answer this view, or null when it can. */
export async function unsupportedFilterReason(
  db: OfflineDatabase,
  input: MemberListInput,
): Promise<'filter_unsupported' | 'user_data_unavailable' | null> {
  const filters = filterInputs(input);
  if (filters.board && !isOfflineSearchSupported(filters.activeInput)) {
    return 'filter_unsupported';
  }
  if (filters.board && filters.activeInput.onlyFollowedAuthors && !(await canReadFollowedAuthors(db))) {
    return 'user_data_unavailable';
  }
  return null;
}

const MEMBER_STATS_JOIN = `LEFT JOIN board_climb_stats s
  ON s.climb_uuid = c.uuid AND s.board_type = c.board_type AND s.angle = COALESCE(
    (SELECT c.preferred_angle WHERE EXISTS (SELECT 1 FROM board_climb_stats preferred
      WHERE preferred.board_type = c.board_type AND preferred.climb_uuid = c.uuid AND preferred.angle = c.preferred_angle)),
    (SELECT fallback.angle FROM board_climb_stats fallback WHERE fallback.board_type = c.board_type AND fallback.climb_uuid = c.uuid
      ORDER BY fallback.ascensionist_count DESC NULLS LAST, fallback.angle ASC LIMIT 1))`;

type MemberClimbRow = LocalClimbRow & { board_type: string; layout_id: number; preferred_angle: number | null };

/**
 * One page of a list. `base` is a `WITH playlist_members AS (...)` whose rows are
 * `board_climbs` rows with `position`, `playlist_added_at` and `preferred_angle`:
 * the angle to read each climb's grade and stats at.
 */
export async function readMemberClimbsLocal(
  db: OfflineDatabase,
  base: SqlFragment,
  input: MemberListInput,
  viewerId: string,
): Promise<GetPlaylistClimbsQueryResponse['playlistClimbs']> {
  const filters = filterInputs(input);
  const allRows = buildJoinAndWhere(filters.globalInput, viewerId, undefined, 'playlist');
  const followed =
    filters.board && filters.activeInput.onlyFollowedAuthors ? await followedAuthorsLocalCondition(db) : undefined;
  const active = buildJoinAndWhere(filters.activeInput, viewerId, followed, 'playlist');
  const conditions: string[] = [];
  const filterBinds: SqlValue[] = [...allRows.whereBinds];
  if (allRows.whereSql) {
    conditions.push(allRows.whereSql);
  }
  if (filters.needsActiveBoard) {
    if (!filters.board) {
      conditions.push('0 = 1');
    } else {
      const scope = boardScope(filters.board);
      conditions.push(scope.sql);
      filterBinds.push(...scope.binds);
      if (active.whereSql) {
        conditions.push(active.whereSql);
        filterBinds.push(...active.whereBinds);
      }
    }
  }
  const whereSql = conditions.length ? conditions.join(' AND ') : '1 = 1';
  const sortBy = input.view?.sortBy ?? 'position';
  // The server hands resolved angles to hydration only when the view reads
  // stats/grades. A name-only view still uses plain hydration's grade angle.
  const resolvesViewAngles =
    !!input.view &&
    (sortBy === 'difficulty' ||
      sortBy === 'quality' ||
      sortBy === 'ascents' ||
      !!input.view.minAscents ||
      !!input.view.minRating ||
      !!input.view.onlyBenchmarks ||
      !!input.view.projectsOnly ||
      !!input.view.minGrade ||
      !!input.view.maxGrade ||
      Number.isFinite(parseFloat(input.view.gradeAccuracy ?? '')));
  const joinSql = `FROM playlist_members c ${MEMBER_STATS_JOIN}
    LEFT JOIN board_climb_grades g ON g.climb_uuid = c.uuid AND g.board_type = c.board_type
      AND g.angle = ${resolvesViewAngles ? 'COALESCE(s.angle, c.preferred_angle)' : 's.angle'}`;
  const count = await db.getFirstAsync<{ total: number }>(
    `${base.sql} SELECT COUNT(*) AS total ${joinSql} WHERE ${whereSql}`,
    [...base.binds, ...filterBinds],
  );
  const page = input.page ?? 0;
  const pageSize = input.pageSize ?? 20;
  const unfiltered =
    conditions.length && page === 0
      ? await db.getFirstAsync<{ total: number }>(
          `${base.sql} SELECT COUNT(*) AS total FROM playlist_members c`,
          base.binds,
        )
      : null;
  const direction = (input.view?.sortOrder ?? PLAYLIST_SORT_DEFAULT_ORDER[sortBy]) === 'desc' ? 'DESC' : 'ASC';
  const ownOrder = (order: string) => `c.position ${order}, c.playlist_added_at ${order}, c.uuid ${order}`;
  let orderSql: string;
  const orderBinds: SqlValue[] = [];
  if (sortBy === 'position') {
    orderSql = ownOrder(direction);
  } else if (sortBy === 'added') {
    orderSql = `c.playlist_added_at ${direction}, c.uuid ${direction}`;
  } else if (sortBy === 'random') {
    const seed = Number(input.view?.sortSeed);
    orderSql = `${RANDOM_ORDER_EXPR} ASC, c.uuid ASC`;
    orderBinds.push(input.view?.sortSeed && Number.isFinite(seed) ? Math.trunc(seed) : 1);
  } else {
    orderSql = `${sortColumnSql(sortBy, false, filters.globalInput.gradeSource, filters.personalGrades)} ${direction}, ${ownOrder('ASC')}`;
  }
  const gradeBinds: SqlValue[] = filters.personalGrades
    ? [filters.globalInput.boardName, filters.globalInput.angle, viewerId]
    : [];
  const rows = await db.getAllAsync<MemberClimbRow>(
    `${base.sql} SELECT c.*, s.ascensionist_count, s.display_difficulty, s.difficulty_average, s.quality_average,
      s.benchmark_difficulty, s.angle AS stats_angle, COALESCE(g.universal_grade, g.local_grade) AS boardsesh_difficulty,
      g.confidence AS boardsesh_confidence, 0 AS user_ascents, 0 AS user_attempts,
      ${filters.personalGrades ? MY_GRADE_SUBQUERY : 'NULL'} AS my_difficulty
     ${joinSql} WHERE ${whereSql} ORDER BY ${orderSql} LIMIT ? OFFSET ?`,
    [...base.binds, ...gradeBinds, ...filterBinds, ...orderBinds, pageSize + 1, page * pageSize],
  );
  return {
    climbs: rows.slice(0, pageSize).map((row) => {
      const climb = mapRowToClimb(
        row,
        row.board_type,
        row.layout_id,
        (input.boardName ? input.angle : undefined) ?? row.stats_angle ?? row.preferred_angle ?? 40,
        filters.personalGrades,
      );
      return { ...climb, description: climb.description ?? '' };
    }),
    totalCount: Number(count?.total ?? 0),
    unfilteredCount: unfiltered ? Number(unfiltered.total) : null,
    hasMore: rows.length > pageSize,
  };
}

/** Who set the climbs of a list, most climbs first. */
export async function readMemberSettersLocal(
  db: OfflineDatabase,
  base: SqlFragment,
  search: string | undefined,
): Promise<GetPlaylistSettersQueryResponse['playlistSetters']> {
  const matching = search ? ` AND c.setter_username LIKE ? ESCAPE '\\'` : '';
  return db.getAllAsync<{ username: string; climbCount: number }>(
    `${base.sql} SELECT c.setter_username AS username, COUNT(*) AS climbCount FROM playlist_members c
     WHERE c.setter_username IS NOT NULL AND c.setter_username <> ''${matching}
     GROUP BY c.setter_username ORDER BY climbCount DESC, c.setter_username ASC LIMIT 200`,
    [...base.binds, ...(search ? [`${search.replace(/[\\%_]/g, '\\$&')}%`] : [])],
  );
}
