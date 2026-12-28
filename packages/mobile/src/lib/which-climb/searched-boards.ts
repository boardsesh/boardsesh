import { getDefaultRenderBoard, toBoardName } from '@boardsesh/board-config';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { BoardName, HoldsFilter, UserBoard } from '@boardsesh/shared-schema';
import type { BoardConfig } from '../../providers/drawer-host-provider';
import { sameWall, sharedBoardConfig } from '../boards/shared-climb';

/** Where a name is looked up: one set of climbs, however many boards the climber has with those climbs on them. */
export type SearchedBoard = {
  key: string;
  name: string;
  config: BoardConfig & { boardName: BoardName };
  /** Only climbs with these holds. */
  holds?: HoldsFilter;
  /** What is found was up mirrored. */
  isMirror?: true;
};

/** Every set of holds that one of these boards has. */
const setsOf = (boards: readonly UserBoard[]) =>
  [...new Set(boards.flatMap(({ setIds }) => setIds.split(',')))]
    .sort((one, other) => Number(one) - Number(other))
    .join(',');

/**
 * Every set of climbs on the climber's boards, the board they are on first.
 *
 * Most people follow a few gyms with the same wall in other sizes. Those share their climbs, so they are one
 * search on the largest size with every set of holds, which finds all of them. A size of the Woods board has
 * climbs of its own. And without a signal only the sizes that were downloaded can be searched. Boards of one
 * such size can still have other sets of holds on them, so that search is over all of theirs.
 */
export function searchedBoards(
  active: UserBoard | null,
  roster: readonly UserBoard[],
  isOffline: boolean,
): SearchedBoard[] {
  const groups = new Map<string, UserBoard[]>();
  const isOwnSize = (boardType: string) => isOffline || boardType === 'woods';
  for (const board of [...(active ? [active] : []), ...roster]) {
    const key = [board.boardType, board.layoutId, ...(isOwnSize(board.boardType) ? [board.sizeId] : [])].join(':');
    groups.set(key, [...(groups.get(key) ?? []), board]);
  }
  return [...groups].flatMap(([key, boards]): SearchedBoard[] => {
    const [first] = boards;
    const boardName = first && toBoardName(first.boardType);
    if (!first || !boardName) {
      return [];
    }
    const own = { ...sharedBoardConfig(first), boardName };
    if (boards.every((board) => sameWall(sharedBoardConfig(board), own))) {
      return [{ key, name: first.name, config: own }];
    }
    const name = getLayoutDisplayName(boardName, first.layoutId);
    if (isOwnSize(boardName)) {
      return [{ key, name, config: { ...own, setIds: setsOf(boards) } }];
    }
    const all = getDefaultRenderBoard(boardName, first.layoutId);
    return [{ key, name, config: all ? { ...own, sizeId: all.sizeId, setIds: all.setIds.join(',') } : own }];
  });
}

/** Each of their boards the way it hangs on the wall, to draw over a video of it. The same wall twice is one. */
export function boardsAsBuilt(roster: readonly UserBoard[]): SearchedBoard[] {
  const built: SearchedBoard[] = [];
  for (const board of roster) {
    const boardName = toBoardName(board.boardType);
    const config = sharedBoardConfig(board);
    if (boardName && !built.some((other) => sameWall(other.config, config))) {
      const { layoutId, sizeId, setIds } = config;
      built.push({
        key: [boardName, layoutId, sizeId, setIds].join(':'),
        name: board.name,
        config: { ...config, boardName },
      });
    }
  }
  return built;
}
