import type { SwitcherBoard, SwitcherBoards } from './home-switcher-boards';

/** One row of the sheet's list. */
export type SwitcherItem =
  | { type: 'heading'; key: 'gymHeading'; title: string }
  | { type: 'heading'; key: 'ownHeading'; title: 'own' | 'other' }
  | { type: 'covers'; key: 'covers'; boards: SwitcherBoard[]; isLoading: boolean }
  | { type: 'board'; key: string; board: SwitcherBoard }
  | { type: 'skeleton'; key: string }
  /** They have more boards than are listed. */
  | { type: 'more'; key: 'more' }
  | { type: 'note'; key: 'note' };

const SKELETONS: readonly SwitcherItem[] = [
  { type: 'skeleton', key: 'skeleton-1' },
  { type: 'skeleton', key: 'skeleton-2' },
];

const boardItem = (board: SwitcherBoard): SwitcherItem => ({ type: 'board', key: board.board.uuid, board });

/** `isStacked` lists the gym's boards as rows: at large text a cover is too narrow for a name. */
export function homeSwitcherItems({
  boards: { gym, own },
  isLoadingOwn,
  hasMore,
  hasNote,
  isStacked,
}: {
  boards: SwitcherBoards;
  isLoadingOwn: boolean;
  hasMore: boolean;
  hasNote: boolean;
  isStacked: boolean;
}): SwitcherItem[] {
  const items: SwitcherItem[] = [];
  if (gym) {
    if (gym.name) {
      items.push({ type: 'heading', key: 'gymHeading', title: gym.name });
    }
    if (isStacked) {
      items.push(...gym.boards.map(boardItem), ...(gym.isLoading ? SKELETONS.slice(0, 1) : []));
    } else {
      items.push({ type: 'covers', key: 'covers', boards: gym.boards, isLoading: gym.isLoading });
    }
  }
  if (own.length > 0 || isLoadingOwn) {
    items.push({ type: 'heading', key: 'ownHeading', title: gym ? 'other' : 'own' });
  }
  items.push(...own.map(boardItem), ...(isLoadingOwn ? SKELETONS : []));
  if (hasMore) {
    items.push({ type: 'more', key: 'more' });
  }
  if (hasNote) {
    items.push({ type: 'note', key: 'note' });
  }
  return items;
}
