import {
  getBoardCapabilities,
  getLayoutById,
  getMoonBoardGeometryByLayoutId,
  MOONBOARD_SIZE,
  parseClimbFrameHoldIds,
} from '@boardsesh/board-config';
import { HOLD_STATE_MAP, STATE_TO_PRIMARY_CODE } from '@boardsesh/board-constants/hold-states';
import type { HoldsFilter } from '@boardsesh/shared-schema';
import { isBoardDownloadedLocally } from '../../db/queries/board-download-status';
import { getClimbLocal } from '../../db/queries/get-climb-local';
import { buildJoinAndWhere } from '../../db/queries/search-climbs-local';
import { isCurrentWall, localCatalogue, type LitHoldTarget } from './lit-targets';
import type { ClimbItem } from './which-climb-list';

export { listLitHoldTargets, mirrorLitHolds, type LitHoldTarget } from './lit-targets';

export type LitHoldMatch = Extract<ClimbItem, { kind: 'climb' }> & {
  exact: boolean;
  /** Placements on this climb that the climber didn't mark in the video. */
  missingIds: number[];
};

const MAX_MATCHES = 5;

function positionsFor(target: LitHoldTarget): ReadonlySet<number> {
  const { boardName, layoutId, sizeId } = target.board.config;
  if (boardName !== 'moonboard') {
    return new Set(target.rows === null ? target.geometry.holdTargets.map(({ id }) => id) : []);
  }
  if (
    !target.rows ||
    sizeId !== MOONBOARD_SIZE.id ||
    !getLayoutById(layoutId) ||
    target.rows !== getMoonBoardGeometryByLayoutId(layoutId).numRows
  ) {
    return new Set();
  }
  return target.allowedIds;
}

type Candidate = { uuid: string; frames: string; placements: number | null; setAngle: number | null };

/** A local hold search, with the closest five chosen before fetching full climb rows. */
export async function searchLitHolds(target: LitHoldTarget, holdIds: readonly number[]): Promise<LitHoldMatch[]> {
  const { board } = target;
  const { boardName, layoutId, sizeId, angle } = board.config;
  const allowed = positionsFor(target);
  const selected = new Set(holdIds);
  if (selected.size < 3 || [...selected].some((id) => !Number.isSafeInteger(id) || !allowed.has(id))) {
    return [];
  }
  const catalogue = await localCatalogue(target.generation);
  if (
    !catalogue ||
    !(await isBoardDownloadedLocally(catalogue.db, { boardType: boardName, layoutId, sizeId })) ||
    !(await isCurrentWall(catalogue, target)) ||
    !catalogue.isCurrent()
  ) {
    return [];
  }
  const { db, viewerId } = catalogue;
  // Bound the number of LIKE expressions on a dense wall. The aggregate
  // below still requires every selected position, including picks past eight.
  const holdsFilter: HoldsFilter = {};
  for (const id of [...selected].slice(0, 8)) {
    holdsFilter[id] = { ANY: 'include' };
  }
  const angleBound = getBoardCapabilities(boardName).angleBoundClimbs;
  const { joinSql, joinBinds, whereSql, whereBinds } = buildJoinAndWhere(
    { ...board.config, boulders: true, holdsFilter, crossAngleStats: angleBound },
    viewerId,
  );

  // MoonBoard also has live-only roles. On other boards keep every product's
  // valid roles, e.g. both Original and Homewall use the Kilter catalogue.
  const roles =
    boardName === 'moonboard' ? Object.values(STATE_TO_PRIMARY_CODE.moonboard) : Object.keys(HOLD_STATE_MAP[boardName]);
  // Split each candidate into placement/role pairs before the LIMIT. Compare
  // both halves as complete strings so sparse IDs (including Woods 0), unknown
  // roles and malformed frames cannot turn into a plausible exact match.
  const candidates = await db.getAllAsync<Candidate>(
    `SELECT c.uuid, c.frames, c.angle AS setAngle, (
       SELECT count(DISTINCT CAST(token.value AS INTEGER))
       FROM json_each('[' || replace(json_quote(substr(c.frames, 2)), 'p', '","') || ']') AS token
       HAVING min(substr(token.value, 1, instr(token.value, 'r') - 1) IN (SELECT value FROM json_each(?)))
          AND min(substr(token.value, instr(token.value, 'r')) IN (SELECT value FROM json_each(?)))
          AND count(DISTINCT CAST(token.value AS INTEGER))
              FILTER (WHERE CAST(token.value AS INTEGER) IN (SELECT value FROM json_each(?))) = ?
     ) AS placements
     FROM board_climbs c
     ${joinSql}
     WHERE ${whereSql} AND substr(c.frames, 1, 1) = 'p'
     ORDER BY placements ASC NULLS LAST, s.ascensionist_count DESC, c.uuid DESC
     LIMIT ?`,
    [
      JSON.stringify([...allowed].map(String)),
      JSON.stringify(roles.map((role) => `r${role}`)),
      JSON.stringify([...selected]),
      selected.size,
      ...joinBinds,
      ...whereBinds,
      MAX_MATCHES,
    ],
  );
  const matches: LitHoldMatch[] = [];
  for (const { uuid, frames, placements, setAngle } of candidates) {
    if (!catalogue.isCurrent()) {
      return [];
    }
    if (placements === null) {
      continue;
    }
    // A Woods climb can only be climbed at its set angle. A spray wall also
    // has one fixed angle, even if its board card fell out of the saved list.
    const matchAngle = angleBound || boardName === 'spray' ? (setAngle ?? angle) : angle;
    const climb = await getClimbLocal(db, { boardName, layoutId, angle: matchAngle, climbUuid: uuid, viewerId });
    // A sync may change the climb between the ranking and detail reads.
    if (!climb || climb.frames !== frames || climb.is_draft || climb.is_hidden) {
      continue;
    }
    const positions = new Set(parseClimbFrameHoldIds(frames));
    const missingIds = [...positions].filter((id) => !selected.has(id));
    matches.push({
      kind: 'climb',
      key: `climb:${board.key}:${uuid}`,
      board: matchAngle === angle ? board : { ...board, config: { ...board.config, angle: matchAngle } },
      climb,
      exact: missingIds.length === 0,
      missingIds,
    });
  }
  return (await isCurrentWall(catalogue, target)) && catalogue.isCurrent() ? matches : [];
}
