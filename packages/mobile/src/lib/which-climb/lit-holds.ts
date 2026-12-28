import {
  getDefaultRenderBoard,
  getLayoutById,
  getMoonBoardGeometryByLayoutId,
  MOONBOARD_GRID,
  MOONBOARD_LAYOUTS,
  MOONBOARD_SIZE,
  parseClimbFrameHoldIds,
} from '@boardsesh/board-config';
import { assertLocalUserDataOwner, offlineBoardKey } from '@boardsesh/offline-sync';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { HoldsFilter, UserBoard } from '@boardsesh/shared-schema';
import { getDatabaseHandle } from '../../db';
import { isBoardDownloadedLocally } from '../../db/queries/board-download-status';
import { getClimbLocal } from '../../db/queries/get-climb-local';
import { buildJoinAndWhere } from '../../db/queries/search-climbs-local';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { searchedBoards, type SearchedBoard } from './searched-boards';
import type { ClimbItem } from './which-climb-list';

export type LitHoldTarget = { board: SearchedBoard; rows: 12 | 18; label: string };
export type LitHoldMatch = Extract<ClimbItem, { kind: 'climb' }> & {
  exact: boolean;
  /** Placements on this climb that the climber didn't mark in the video. */
  missingIds: number[];
};

const MAX_MATCHES = 5;

async function localCatalogue() {
  const generation = captureAuthCredentialGeneration();
  const db = getDatabaseHandle();
  if (!db) {
    return null;
  }
  const isCurrent = () => isAuthCredentialGenerationCurrent(generation) && getDatabaseHandle() === db;
  const { readLocalUserId } = await import('../local-user-id');
  const viewerId = await readLocalUserId();
  // The climb detail includes the climber's ticks. A previous account's
  // downloads may still be on disk while sign-out is clearing them.
  if (!viewerId || (await assertLocalUserDataOwner(db, viewerId)) === 'mismatch') {
    return null;
  }
  return isCurrent() ? { db, viewerId, isCurrent } : null;
}

/** Offer each downloaded layout once, with the active board first. */
export async function listLitHoldTargets(active: UserBoard | null = null): Promise<LitHoldTarget[]> {
  const catalogue = await localCatalogue();
  if (!catalogue) {
    return [];
  }
  const { getOfflineBoards } = await import('../../settings/offline-boards');
  const boards = searchedBoards(active, getOfflineBoards(), true);
  const targets: LitHoldTarget[] = [];
  for (const { id: layoutId } of Object.values(MOONBOARD_LAYOUTS)) {
    const scope = { boardType: 'moonboard', layoutId, sizeId: MOONBOARD_SIZE.id };
    const { numRows: rows } = getMoonBoardGeometryByLayoutId(layoutId);
    if ((rows !== 12 && rows !== 18) || !(await isBoardDownloadedLocally(catalogue.db, scope))) {
      continue;
    }
    const label = getLayoutDisplayName('moonboard', layoutId);
    const key = offlineBoardKey(scope);
    let board = boards.find((candidate) => candidate.key === key);
    if (!board) {
      // The phone keeps only 20 named board cards. A complete catalogue
      // still works without one. The picker asks for the angle separately.
      const render = getDefaultRenderBoard('moonboard', layoutId);
      if (!render) {
        continue;
      }
      board = {
        key,
        name: label,
        config: { boardName: 'moonboard', layoutId, sizeId: render.sizeId, setIds: render.setIds.join(','), angle: 40 },
      };
    }
    const target: LitHoldTarget = { board, rows, label };
    if (active?.boardType === 'moonboard' && active.layoutId === layoutId) {
      targets.unshift(target);
    } else {
      targets.push(target);
    }
  }
  return catalogue.isCurrent() ? targets : [];
}

/** A local hold search, with the closest five chosen before fetching full climb rows. */
export async function searchLitHolds(target: LitHoldTarget, holdIds: readonly number[]): Promise<LitHoldMatch[]> {
  const { board, rows } = target;
  const { boardName, layoutId, sizeId, angle } = board.config;
  if (
    boardName !== 'moonboard' ||
    sizeId !== MOONBOARD_SIZE.id ||
    !getLayoutById(layoutId) ||
    rows !== getMoonBoardGeometryByLayoutId(layoutId).numRows
  ) {
    return [];
  }
  const lastId = rows * MOONBOARD_GRID.numColumns;
  const selected = new Set<number>();
  for (const id of holdIds) {
    if (!Number.isInteger(id) || id < 1 || id > lastId) {
      return [];
    }
    selected.add(id);
  }
  if (selected.size < 3) {
    return [];
  }
  const holdsFilter: HoldsFilter = {};
  for (const id of selected) {
    holdsFilter[id] = { ANY: 'include' };
  }
  const catalogue = await localCatalogue();
  if (
    !catalogue ||
    !(await isBoardDownloadedLocally(catalogue.db, { boardType: boardName, layoutId, sizeId })) ||
    !catalogue.isCurrent()
  ) {
    return [];
  }
  const { db, viewerId } = catalogue;
  const { joinSql, joinBinds, whereSql, whereBinds } = buildJoinAndWhere(
    { ...board.config, boulders: true, holdsFilter },
    viewerId,
  );

  // Every selected position is required by the usual ANY filter. Among those
  // climbs the fewest distinct positions wins, even if a popular superset
  // would fill the first page. Split p7r42p9r43 into ["7r42","9r43"].
  // Count one climb at a time so SQLite doesn't have to group the entire
  // catalogue of holds. Casting each token reads its numeric prefix. The
  // full token and range checks give damaged frames a NULL count.
  const candidates = await db.getAllAsync<{ uuid: string; frames: string; placements: number | null }>(
    `SELECT c.uuid, c.frames, (
       SELECT count(DISTINCT CAST(token.value AS INTEGER))
       FROM json_each('[' || replace(json_quote(substr(c.frames, 2)), 'p', '","') || ']') AS token
       HAVING min(CAST(token.value AS INTEGER)) >= 1 AND max(CAST(token.value AS INTEGER)) <= ?
          AND min(token.value GLOB (CAST(token.value AS INTEGER) || 'r4[234]'))
     ) AS placements
     FROM board_climbs c
     ${joinSql}
     WHERE ${whereSql} AND substr(c.frames, 1, 1) = 'p'
     ORDER BY placements ASC NULLS LAST, s.ascensionist_count DESC, c.uuid DESC
     LIMIT ?`,
    [lastId, ...joinBinds, ...whereBinds, MAX_MATCHES],
  );
  const matches: LitHoldMatch[] = [];
  for (const { uuid, frames, placements } of candidates) {
    if (!catalogue.isCurrent()) {
      return [];
    }
    if (placements === null) {
      continue;
    }
    const climb = await getClimbLocal(db, { boardName, layoutId, angle, climbUuid: uuid, viewerId });
    // A sync may change the climb between the ranking and detail reads.
    if (!climb || climb.frames !== frames || climb.is_draft || climb.is_hidden) {
      continue;
    }
    const positions = new Set(parseClimbFrameHoldIds(frames));
    const missingIds = [...positions].filter((id) => !selected.has(id));
    matches.push({
      kind: 'climb',
      key: `climb:${board.key}:${uuid}`,
      board,
      climb,
      exact: missingIds.length === 0,
      missingIds,
    });
  }
  return catalogue.isCurrent() ? matches : [];
}
