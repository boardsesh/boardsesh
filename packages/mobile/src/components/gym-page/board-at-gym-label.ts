import { boardConfigLabel, stripGymNamePrefix } from '@boardsesh/board-config';
import type { UserBoard } from '@boardsesh/shared-schema';
import { formatActiveBoardLabel } from '../../lib/boards/active-board-label';
import type { BoardGymLink } from './board-gym-link';

export type PlaceBoard = Pick<
  UserBoard,
  'name' | 'boardType' | 'sizeName' | 'layoutName' | 'layoutId' | 'sizeId' | 'gymName' | 'angle'
>;

/** When the gym has its own label, keep the limited title space for the board and optional angle. */
export function boardAtGymLabel(
  board: PlaceBoard,
  gym: BoardGymLink | null,
  options: { includeAngle: boolean; sprayKindLabel?: string },
): string | null {
  // The board may still have the gym's old name as a prefix after a rename.
  const original = board.name?.trim() ?? '';
  const withoutOldGym = gym ? stripGymNamePrefix(original, board.gymName) : original;
  const ownName = gym && withoutOldGym === original ? stripGymNamePrefix(original, gym.gymName) : withoutOldGym;
  // A board named exactly like its gym would read "The Pump · The Pump": say what the board is instead.
  const lowerName = ownName.toLowerCase();
  const repeatsGym =
    gym !== null && (lowerName === gym.gymName.toLowerCase() || lowerName === board.gymName?.trim().toLowerCase());
  const name = repeatsGym ? null : ownName;
  // Board reads usually return null size and layout names. The local catalogue knows both.
  const sizeName = name ? null : board.sizeName || boardConfigLabel(board);
  return formatActiveBoardLabel({ ...board, name, sizeName }, options);
}
