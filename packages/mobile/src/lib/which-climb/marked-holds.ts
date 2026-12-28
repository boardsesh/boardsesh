import { boardSupportsMirroring } from '@boardsesh/board-config';
import { parseFramesToHoldRows } from '@boardsesh/board-constants/hold-states';
import type { HoldsFilter } from '@boardsesh/shared-schema';
import { getBoardRenderData } from '../board-details';
import { getMirrorHoldIds } from '../board-render/display-frames';
import { parseSetIdsParam } from '../create-board-holds';
import type { SearchedBoard } from './searched-boards';

/** The holds that are lit in the video, and the board they are on. */
export type MarkedHolds = { board: SearchedBoard; holds: HoldsFilter };

/** The marks as they would be on a climb that was up the other way round. Null when that makes no difference. */
function mirrored({ config }: SearchedBoard, holds: HoldsFilter): HoldsFilter | null {
  const { boardName, layoutId, sizeId } = config;
  const geometry = boardSupportsMirroring(boardName, layoutId)
    ? getBoardRenderData({ boardName, layoutId, sizeId, setIds: parseSetIdsParam(config.setIds) })
    : null;
  if (!geometry) {
    return null;
  }
  const others = getMirrorHoldIds(geometry);
  const swapped = Object.entries(holds).map(([id, entry]) => [String(others.get(Number(id)) ?? id), entry] as const);
  return swapped.every(([id]) => id in holds) ? null : Object.fromEntries(swapped);
}

/**
 * Where climbs with these holds are looked up: on that board, and where a climb can be up mirrored a second time for
 * those. A climb is always saved the one way round, so the marks are turned around instead.
 */
export function boardsWithHolds({ board, holds }: MarkedHolds): SearchedBoard[] {
  const turned = mirrored(board, holds);
  return [
    { ...board, holds },
    ...(turned ? [{ ...board, key: `${board.key}:mirrored`, holds: turned, isMirror: true as const }] : []),
  ];
}

/** Whether a climb has all of the marks, by the same rules as the search on the server. */
export function hasMarkedHolds(frames: string | null | undefined, { config, holds = {} }: SearchedBoard): boolean {
  const roles = new Map(
    parseFramesToHoldRows(config.boardName, frames).map(({ holdId, holdState }) => [String(holdId), holdState]),
  );
  return (
    roles.size > 0 &&
    Object.entries(holds).every(([id, entry]) =>
      Object.entries(entry).every(([type, mode]) => {
        const isLit = type === 'ANY' ? roles.has(id) : roles.get(id) === type;
        return isLit === (mode === 'include');
      }),
    )
  );
}
