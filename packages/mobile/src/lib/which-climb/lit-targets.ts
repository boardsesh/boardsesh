import {
  boardLayoutName,
  boardSupportsMirroring,
  getBoardSetsForLayoutAndSize,
  getBoardSizesForLayoutId,
  getMoonBoardGeometryByLayoutId,
  MOONBOARD_CELL_SETS,
  normaliseSetIds,
  parseSetIds,
  setupSizeLabel,
  SPRAY_SET_IDS,
  toBoardName,
} from '@boardsesh/board-config';
import { isBoardConfigVisible, type BoardVisibilityConfig } from '@boardsesh/board-config/visibility';
import {
  assertLocalUserDataOwner,
  offlineBoardKey,
  parseOfflineBoardKey,
  type OfflineBoardScope,
} from '@boardsesh/offline-sync';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { UserBoard } from '@boardsesh/shared-schema';
import { getDatabaseHandle } from '../../db';
import { isBoardDownloadedLocally } from '../../db/queries/board-download-status';
import { getSprayWallLocal } from '../../db/queries/get-spray-wall-local';
import { captureAuthCredentialGeneration, isAuthCredentialGenerationCurrent } from '../auth-store';
import { getBoardRenderData } from '../board-details';
import { getMirrorHoldIds } from '../board-render/display-frames';
import { defaultAngle } from '../boards/default-angle';
import { getCreateBoardHolds, type CreateBoardHolds } from '../create-board-holds';
import { getSprayWall, sprayWallRemovalGeneration, sprayWallSessionGeneration } from '../spray/spray-wall-registry';
import { TENSION_ORIGINAL_LAYOUT_ID } from './light-guide';
import type { SearchedBoard } from './searched-boards';

type PublishedWall = { uuid: string; version: number };
export type LitHoldTarget = { board: SearchedBoard; label: string; generation: number } & (
  | {
      rows: 12 | 18;
      geometry: CreateBoardHolds;
      lattice: CreateBoardHolds['holdTargets'];
      allowedIds: ReadonlySet<number>;
    }
  | { rows: null; geometry: CreateBoardHolds; wall?: PublishedWall }
);

export async function localCatalogue(generation = captureAuthCredentialGeneration()) {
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
  return isCurrent() ? { db, viewerId, generation, isCurrent } : null;
}

type Catalogue = NonNullable<Awaited<ReturnType<typeof localCatalogue>>>;

// A live withdrawal or a new wall version can precede the next sync.
// Never show the former map while its SQLite row is still on disk.
function wallAvailable(layoutId: number, uuid: string, version: number) {
  const registered = getSprayWall(layoutId);
  return registered
    ? registered.wallUuid === uuid && registered.version <= version
    : sprayWallRemovalGeneration(layoutId) === sprayWallSessionGeneration();
}

async function sprayTarget(
  catalogue: Catalogue,
  scope: OfflineBoardScope,
  card: UserBoard | undefined,
): Promise<LitHoldTarget | null> {
  const { layoutId, sizeId } = scope;
  // Rendering can ask the network for a wall. Read the owner-stamped,
  // published map in canonical coordinates directly, without a photo.
  const wall = await getSprayWallLocal(catalogue.db, layoutId, catalogue.viewerId);
  if (
    !wall?.version ||
    !Number.isSafeInteger(wall.version) ||
    wall.version < 1 ||
    !wall.referenceWidth ||
    wall.referenceWidth <= 0 ||
    !wall.referenceHeight ||
    wall.referenceHeight <= 0 ||
    layoutId !== sizeId ||
    (card && card.uuid !== wall.boardUuid) ||
    !wallAvailable(layoutId, wall.boardUuid, wall.version)
  ) {
    return null;
  }
  const holdTargets = wall.holds
    .filter(({ id, r }) => Number.isSafeInteger(id) && id > 0 && r > 0)
    .map(({ id, cx, cy, r }) => ({ id, cx, cy, r }));
  if (holdTargets.length < 3) {
    return null;
  }
  const label = getLayoutDisplayName('spray', layoutId, wall.name);
  return {
    board: {
      key: offlineBoardKey(scope),
      name: label,
      config: {
        boardName: 'spray',
        layoutId,
        sizeId,
        angle: card?.angle ?? defaultAngle('spray'),
        setIds: SPRAY_SET_IDS.join(','),
      },
    },
    label,
    generation: catalogue.generation,
    rows: null,
    wall: { uuid: wall.boardUuid, version: wall.version },
    geometry: {
      family: 'spray',
      boardWidth: wall.referenceWidth,
      boardHeight: wall.referenceHeight,
      edgeLeft: 0,
      edgeRight: wall.referenceWidth,
      edgeBottom: 0,
      edgeTop: wall.referenceHeight,
      holdTargets,
    },
  };
}

export async function isCurrentWall(catalogue: Catalogue, target: LitHoldTarget): Promise<boolean> {
  const { boardName, layoutId } = target.board.config;
  if (boardName !== 'spray') {
    return true;
  }
  const wall = await getSprayWallLocal(catalogue.db, layoutId, catalogue.viewerId);
  return (
    !!wall &&
    target.rows === null &&
    target.wall?.uuid === wall.boardUuid &&
    target.wall.version === wall.version &&
    wallAvailable(layoutId, wall.boardUuid, wall.version)
  );
}

type Visible = (config: BoardVisibilityConfig) => boolean;

function catalogueTargets(
  scope: OfflineBoardScope,
  cards: UserBoard[],
  generation: number,
  isVisible: Visible,
): LitHoldTarget[] {
  const { layoutId, sizeId } = scope;
  const boardName = toBoardName(scope.boardType);
  if (!boardName || boardName === 'spray') {
    return [];
  }
  const size = getBoardSizesForLayoutId(boardName, layoutId).find((item) => item.id === sizeId);
  const sets = getBoardSetsForLayoutAndSize(boardName, layoutId, sizeId);
  if (!size || !sets.length) {
    return [];
  }
  // Use the setup name "Original" here. Profile charts call it "Classic".
  const layout =
    boardName === 'tension' && layoutId === TENSION_ORIGINAL_LAYOUT_ID
      ? boardLayoutName(boardName, layoutId)
      : getLayoutDisplayName(boardName, layoutId);
  const label = boardName === 'moonboard' ? layout : `${layout} · ${setupSizeLabel(size)}`;
  const targets: LitHoldTarget[] = [];
  const seen = new Set<string>();
  // A download includes all sets, even when two gyms have different kits
  // installed. Keep those setups distinct so alignment uses the filmed holds.
  // If the saved card fell out of the 20 remembered boards, offer the full kit.
  for (const card of cards.length ? cards : [undefined]) {
    const key = offlineBoardKey(scope);
    const installed = card ? new Set(parseSetIds(card.setIds)) : null;
    const kit = sets.filter(({ id }) => !installed || installed.has(id));
    const setIds = normaliseSetIds(kit.map(({ id }) => id).join(','));
    const config = { boardName, layoutId, sizeId, setIds, angle: card?.angle ?? defaultAngle(boardName) };
    if (!setIds || seen.has(setIds) || !isVisible(config)) {
      continue;
    }
    seen.add(setIds);
    const board = { key: targets.length ? `${key}:${setIds}` : key, name: card?.name ?? label, config };
    const geometry = getCreateBoardHolds({ ...config, setIds: parseSetIds(setIds) });
    if (!geometry || geometry.holdTargets.length < 3) {
      continue;
    }
    if (boardName === 'moonboard') {
      const { numRows: rows } = getMoonBoardGeometryByLayoutId(layoutId);
      // A grid cell can be empty (e.g. A1 on the 2020 Mini) or belong to a
      // missing hold set. Older climbs may have NULL required_set_ids.
      const allowedIds = new Set(
        Object.entries(MOONBOARD_CELL_SETS[layoutId] ?? {})
          .filter(([, setId]) => !installed || installed.has(setId))
          .map(([id]) => Number(id)),
      );
      const holdTargets = geometry.holdTargets.filter(({ id }) => allowedIds.has(id));
      if ((rows === 12 || rows === 18) && holdTargets.length >= 3) {
        targets.push({
          board,
          label,
          rows,
          allowedIds,
          generation,
          lattice: geometry.holdTargets,
          geometry: { ...geometry, holdTargets },
        });
      }
    } else {
      targets.push({ board, label, rows: null, geometry, generation });
    }
  }
  if (targets.length > 1) {
    for (const target of targets) {
      target.label = `${label} · ${target.board.name}`;
    }
  }
  return targets;
}

/** Offer each complete, visible download, starting on the current board. */
export async function listLitHoldTargets(
  active: UserBoard | null = null,
  isVisible: Visible = isBoardConfigVisible,
): Promise<LitHoldTarget[]> {
  const catalogue = await localCatalogue();
  if (!catalogue) {
    return [];
  }
  const { getOfflineBoards } = await import('../../settings/offline-boards');
  const { getSetting } = await import('../../settings/hooks');
  const others = getOfflineBoards().filter((card) => !active?.uuid || active.uuid !== card.uuid);
  const cards = [...(active ? [active] : []), ...others].filter((card) => isVisible(card));
  const keys = new Set(getSetting('syncEnabledBoards'));
  const targets: LitHoldTarget[] = [];
  for (const key of keys) {
    const scope = parseOfflineBoardKey(key);
    if (!scope || !toBoardName(scope.boardType) || !isVisible(scope) || !catalogue.isCurrent()) {
      continue;
    }
    if (!(await isBoardDownloadedLocally(catalogue.db, scope))) {
      continue;
    }
    const saved = cards.filter((card) => offlineBoardKey(card) === key);
    if (scope.boardType === 'spray') {
      const target = await sprayTarget(catalogue, scope, saved[0]);
      if (target) {
        targets.push(target);
      }
    } else {
      targets.push(...catalogueTargets(scope, saved, catalogue.generation, isVisible));
    }
  }
  if (active) {
    const index = targets.findIndex(({ board }) => board.key === offlineBoardKey(active));
    if (index > 0) {
      targets.unshift(...targets.splice(index, 1));
    }
  }
  return catalogue.isCurrent() ? targets : [];
}

/** Use only reciprocal pairs present on this board, including centre holds. */
export function litMirrorMap(target: LitHoldTarget): ReadonlyMap<number, number> | null {
  const { config } = target.board;
  if (target.rows !== null || !boardSupportsMirroring(config.boardName, config.layoutId)) {
    return null;
  }
  const render = getBoardRenderData({ ...config, setIds: parseSetIds(config.setIds) });
  if (!render) {
    return null;
  }
  const mirror = getMirrorHoldIds(render);
  const occupied = new Set(target.geometry.holdTargets.map(({ id }) => id));
  const pairs = new Map<number, number>();
  for (const id of occupied) {
    const partner = mirror.get(id);
    if (partner !== undefined && occupied.has(partner) && mirror.get(partner) === id) {
      pairs.set(id, partner);
    }
  }
  return pairs;
}

export function mirrorLitHolds(target: LitHoldTarget, ids: readonly number[]): number[] | null {
  const mirror = litMirrorMap(target);
  if (!mirror) {
    return null;
  }
  const reversed: number[] = [];
  for (const id of ids) {
    const partner = mirror.get(id);
    if (partner === undefined) {
      return null;
    }
    reversed.push(partner);
  }
  return reversed;
}
