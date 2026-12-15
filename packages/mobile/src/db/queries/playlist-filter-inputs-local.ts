import { resolveBetaVideoFilter, type ClimbSearchInput } from '@boardsesh/shared-schema';
import type { GetPlaylistClimbsInput } from '@boardsesh/graphql/operations/playlists';

export type ActiveBoard = { boardName: string; layoutId?: number; sizeId?: number; setIds?: string; angle?: number };

// One input split for playlist rows, local support checks and active-board scope.
function activeBoardOf(input: GetPlaylistClimbsInput): ActiveBoard | null {
  const boardName = input.boardName ?? input.activeBoardName;
  if (!boardName) {
    return null;
  }
  return input.boardName
    ? { boardName, layoutId: input.layoutId, sizeId: input.sizeId, setIds: input.setIds, angle: input.angle }
    : {
        boardName,
        layoutId: input.activeLayoutId,
        sizeId: input.activeSizeId,
        setIds: input.activeSetIds,
        angle: input.activeAngle,
      };
}

export function playlistFilterInputs(input: GetPlaylistClimbsInput) {
  const board = activeBoardOf(input);
  const completeBoard = board?.layoutId != null && board.angle != null ? board : null;
  const {
    hideAttempted,
    hideCompleted,
    showOnlyAttempted,
    showOnlyCompleted,
    minUserRating,
    onlyRatedByMe,
    onlyFavorited,
    onlyFollowedAuthors,
    onlyWithBetaVideos,
    betaVideoFilter,
    onlyTallClimbs,
    onlyWideClimbs,
    holdsFilter,
    zoneBox,
    onlyActiveBoard,
    sortBy: _sortBy,
    sortOrder: _sortOrder,
    sortSeed: _sortSeed,
    ...allRows
  } = input.view ?? {};
  const base: ClimbSearchInput = {
    boardName: completeBoard?.boardName ?? 'kilter',
    layoutId: completeBoard?.layoutId ?? 0,
    sizeId: completeBoard?.sizeId ?? 0,
    setIds: completeBoard?.setIds ?? '',
    angle: completeBoard?.angle ?? 0,
  };
  const personalGrades =
    !!completeBoard &&
    !!allRows.useMyGrades &&
    (!!allRows.minGrade || !!allRows.maxGrade || input.view?.sortBy === 'difficulty');
  const globalInput: ClimbSearchInput = { ...base, ...allRows, useMyGrades: personalGrades };
  const betaMode = resolveBetaVideoFilter({ betaVideoFilter, onlyWithBetaVideos });
  const activeInput: ClimbSearchInput = {
    ...base,
    hideAttempted,
    hideCompleted,
    showOnlyAttempted,
    showOnlyCompleted,
    minUserRating,
    onlyRatedByMe,
    onlyFavorited,
    onlyFollowedAuthors,
    betaVideoFilter: betaMode === 'any' ? undefined : betaMode,
    onlyTallClimbs,
    onlyWideClimbs,
    holdsFilter,
    zoneBox,
  };
  const activeFilter = Object.entries(activeInput).some(
    ([key, field]) =>
      !(key in base) && (field !== null && typeof field === 'object' ? Object.keys(field).length > 0 : !!field),
  );
  return {
    board: completeBoard,
    globalInput,
    activeInput,
    personalGrades,
    needsActiveBoard: !!onlyActiveBoard || activeFilter,
  };
}
