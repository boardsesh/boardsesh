// @boardsesh/board-presence-react — renderer-agnostic React for board presence.
//
// A `useReducer` wrapper around the pure `@boardsesh/board-presence` reducer
// plus a thin context provider. Pure React only: hooks / context, no react-dom,
// no next, no MUI (web); no react-native host components, no Expo APIs (mobile).
// All platform I/O (GraphQL subscription, fetches, mutations) is injected via
// `BoardPresenceClient`. `react` is a peerDependency.

export { useBoardPresence, isBoardReadDenied } from './use-board-presence';
export type {
  BoardPresenceActions,
  BoardPresenceCatchUpInfo,
  BoardPresenceCatchUpReason,
  BoardPresenceCurrentState,
  BoardPresenceFeedState,
  BoardPresenceReportResult,
  UseBoardPresenceResult,
} from './use-board-presence';

export {
  BoardPresenceProvider,
  useBoardPresenceActions,
  useBoardPresenceClearedClimbUuid,
  useBoardPresenceClient,
  useBoardPresenceCurrent,
  useBoardPresenceFeed,
  useBoardPresenceLayers,
  useBoardPresenceHasClimb,
  useBoardPresenceWallClimb,
  BoardPresenceActionsContext,
  BoardPresenceClearedClimbContext,
  BoardPresenceClientContext,
  BoardPresenceCurrentContext,
  BoardPresenceFeedContext,
  BoardPresenceLayersContext,
  BoardPresenceHasClimbContext,
  BoardPresenceWallClimbContext,
} from './board-presence-provider';
export type { BoardPresenceClientValue } from './board-presence-provider';

export { boardHistoryCursor } from './types';
export type { BoardHistoryCursor, BoardPresenceClient } from './types';

export { createBoardPresenceClient } from './create-board-presence-client';
export type {
  BoardPresenceOperation,
  BoardPresenceSink,
  BoardPresenceTransport,
  FullBoardPresenceClient,
  SerialResolveArgs,
} from './create-board-presence-client';

export { boardHistoryEntryKey, useBoardHistoryPagination } from './use-board-history-pagination';
export {
  BOARD_HISTORY_WINDOW_MS,
  boardHistoryExpiresAt,
  isSupportedBoardClimb,
  mergeBoardHistory,
} from '@boardsesh/board-presence';
export type { BoardHistoryPageLoadedInfo, BoardHistoryPagination } from './use-board-history-pagination';

export { useBoardClimbRecentSenders } from './use-board-climb-recent-senders';
export type { BoardClimbRecentSendersOptions, BoardClimbRecentSendersState } from './use-board-climb-recent-senders';

export { useBoardConnectionHolder } from './use-board-connection-holder';
export type {
  BoardConnectionHolderClient,
  BoardConnectionHolderOptions,
  BoardConnectionHolderState,
} from './use-board-connection-holder';
