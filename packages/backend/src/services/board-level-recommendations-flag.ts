import { createSystemServerFlag } from './system-server-flag';

export const BOARD_LEVEL_RECOMMENDATIONS_FLAG = 'board-level-recommendations';

const boardLevelFlag = createSystemServerFlag({
  flagKey: BOARD_LEVEL_RECOMMENDATIONS_FLAG,
  logLabel: 'BoardLevelRecommendations',
  outageConsequence: 'recommendations use the existing grade band until it answers',
});

/** Resolve before opening a recommendation transaction; no network while it holds a connection. */
export const warmBoardLevelRecommendationsFlag = (): Promise<boolean> => boardLevelFlag.isEnabled();

/** Transaction-safe read of the answer warmed by the entry-point resolver. */
export const boardLevelRecommendationsEnabled = (): boolean => boardLevelFlag.enabledNow();
