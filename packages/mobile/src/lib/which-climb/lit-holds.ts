import type { LightSignal } from '@boardsesh/active-holds';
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
import { litHoldCandidates, type LitCandidate } from '../../db/queries/lit-hold-candidates';
import { buildJoinAndWhere } from '../../db/queries/search-climbs-local';
import { isCurrentWall, localCatalogue, type LitHoldTarget } from './lit-targets';
import type { ClimbItem } from './which-climb-list';

export { listLitHoldTargets, mirrorLitHolds, type LitHoldTarget } from './lit-targets';

export type LitHoldMatch = Extract<ClimbItem, { kind: 'climb' }> & {
  exact: boolean;
  /** Placements on this climb that the climber didn't mark in the video. */
  missingIds: number[];
  /** Model picks that this suggestion leaves out. */
  skippedIds: number[];
};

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

/** A local hold search, with the closest five chosen before fetching full climb rows. */
export async function searchLitHolds(
  target: LitHoldTarget,
  holdIds: readonly number[],
  signals?: readonly LightSignal[],
): Promise<LitHoldMatch[]> {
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
  // Only an untouched scan can relax its picks. Taps and board-map
  // searches keep the exact filter, including picks beyond the first eight.
  const canRank =
    signals &&
    signals.length >= 3 &&
    new Set(signals.map(({ holdId }) => holdId)).size === signals.length &&
    signals.slice(0, 3).every(({ holdId, score }) => selected.has(holdId) && score >= 0.05) &&
    signals.every(({ holdId, score }) => allowed.has(holdId) && score > 0 && score <= 1);
  const evidence = canRank ? signals : undefined;
  const holdsFilter: HoldsFilter = {};
  if (!evidence) {
    for (const id of [...selected].slice(0, 8)) {
      holdsFilter[id] = { ANY: 'include' };
    }
  }
  const angleBound = getBoardCapabilities(boardName).angleBoundClimbs;
  const filters = buildJoinAndWhere(
    { ...board.config, boulders: true, holdsFilter, crossAngleStats: angleBound },
    viewerId,
  );

  // MoonBoard also has live-only roles. On other boards keep every product's
  // valid roles, e.g. both Original and Homewall use the Kilter catalogue.
  const roles =
    boardName === 'moonboard' ? Object.values(STATE_TO_PRIMARY_CODE.moonboard) : Object.keys(HOLD_STATE_MAP[boardName]);
  const { sql, params } = litHoldCandidates(
    filters,
    selected,
    allowed,
    roles.map(String),
    { boardName, angleBound },
    evidence,
  );
  const candidates = await db.getAllAsync<LitCandidate>(sql, params);
  const matches: LitHoldMatch[] = [];
  for (const { uuid, frames, setAngle } of candidates) {
    if (!catalogue.isCurrent()) {
      return [];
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
    const skippedIds = [...selected].filter((id) => !positions.has(id));
    matches.push({
      kind: 'climb',
      key: `climb:${board.key}:${uuid}`,
      board: matchAngle === angle ? board : { ...board, config: { ...board.config, angle: matchAngle } },
      climb,
      exact: missingIds.length === 0 && skippedIds.length === 0,
      skippedIds,
      missingIds,
    });
  }
  return (await isCurrentWall(catalogue, target)) && catalogue.isCurrent() ? matches : [];
}
