/** The board a recommendation list was opened for (`smartPlaylistHref`'s third argument). */
export type SmartRecommendationBoard = { boardUuid?: string; sizeId?: number; angle?: number };

const NO_BOARD: SmartRecommendationBoard = {};

const wholeNumber = (raw: unknown): number | undefined => {
  const value = typeof raw === 'string' && raw !== '' ? Number(raw) : NaN;
  return Number.isInteger(value) ? value : undefined;
};

/** Read off the route. A list opened without a board, by a deep link or from Discover, gets none. */
export function parseSmartRecommendationBoard(params: {
  boardUuid?: unknown;
  sizeId?: unknown;
  angle?: unknown;
}): SmartRecommendationBoard {
  if (typeof params.boardUuid !== 'string' || params.boardUuid === '') {
    return NO_BOARD;
  }
  return { boardUuid: params.boardUuid, sizeId: wholeNumber(params.sizeId), angle: wholeNumber(params.angle) };
}
