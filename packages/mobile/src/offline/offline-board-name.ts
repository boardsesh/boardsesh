import type { UserBoard } from '@boardsesh/shared-schema';
import { offlineBoardKeyForBoard } from '@boardsesh/offline-sync';

const BOARD_NAMES: Record<string, string> = { kilter: 'Kilter', tension: 'Tension', moonboard: 'MoonBoard' };

/** What a download is called: the climber's board, or else its brand. Null for a board nobody can name. */
export function offlineBoardName(scopeKey: string, boards: readonly UserBoard[]): string | null {
  return (
    boards.find((board) => offlineBoardKeyForBoard(board) === scopeKey)?.name ??
    BOARD_NAMES[scopeKey.split(':')[0]] ??
    null
  );
}
