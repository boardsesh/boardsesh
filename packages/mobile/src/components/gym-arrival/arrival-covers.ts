import type { UserBoard } from '@boardsesh/shared-schema';
import { gymBoardCovers, type GymBoardCover } from '../board-discovery/gym-board-covers';

/**
 * The boards of a finding as the picker's row of a gym's boards reads them, in the order they came. The climber is on
 * none of them.
 */
export const arrivalCovers = (
  boards: readonly UserBoard[],
  rememberedAngles: Readonly<Record<string, number>> | null,
): GymBoardCover[] =>
  gymBoardCovers({
    gymUuid: '',
    leadUuids: [],
    activeBoard: null,
    ownBoards: [],
    gymBoards: boards,
    rememberedAngles,
  });
