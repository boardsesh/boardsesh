import { getProductSize } from '@boardsesh/board-constants';
import {
  formatBoardDisplayName,
  formatSizeDimensions,
  getBoardSizesForLayoutId,
  toBoardName,
} from '@boardsesh/board-config';
import { getLayoutDisplayName } from '@boardsesh/profile-stats';
import type { SessionDetail, SessionDetailTick } from '@boardsesh/shared-schema';

type SessionBoards = Pick<SessionDetail, 'boardTypes' | 'gymName' | 'ticks'>;

/** The size every log was drawn on. Null when they differ, or when the layout only comes in one. */
function soleSize(ticks: readonly SessionDetailTick[]): string | null {
  const [first] = ticks;
  const boardName = toBoardName(first.boardType);
  const sizeId = first.renderBoard?.sizeId;
  if (
    !boardName ||
    first.layoutId == null ||
    sizeId === undefined ||
    ticks.some(({ renderBoard }) => renderBoard?.sizeId !== sizeId) ||
    getBoardSizesForLayoutId(boardName, first.layoutId).length < 2
  ) {
    return null;
  }
  const size = getProductSize(boardName, sizeId);
  const name = size && formatSizeDimensions(size);
  // "12×12 with kickboard" goes by its numbers.
  return name?.match(/^[\d.]+×[\d.]+/)?.[0] ?? name;
}

/**
 * The boards of a session: "Kilter 12×12", or "Kilter Original · Tension 2 Mirror" on more than one. The size is only
 * there when the server named the gym. Without a board that it knows, the size that a climb is drawn on is a guess.
 */
export function sessionBoardsLabel({ boardTypes, gymName, ticks }: SessionBoards): string {
  const names = new Set(
    boardTypes.flatMap((boardType) => {
      const logs = ticks.filter((tick) => tick.boardType === boardType);
      return logs.length > 0
        ? logs.map(({ layoutId }) => getLayoutDisplayName(boardType, layoutId))
        : [formatBoardDisplayName(boardType)];
    }),
  );
  const [only] = names;
  const size = gymName && names.size === 1 && ticks.length > 0 ? soleSize(ticks) : null;
  // "Original" is a brand's first layout, which the size says well enough.
  return size ? `${only.replace(/ Original$/, '')} ${size}` : [...names].join(' · ');
}
