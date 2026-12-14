// The Logbook screen opened with a route scope (a board, a month) keeps one
// control row: the scope's own capsules show in the capsule row for this visit,
// pinned or not, instead of as removable tokens in a second row under it. Board
// shows for a board scope, When for a date scope. Derived for the screen only:
// the climber's saved pins (`logbookPinnedChipsStore`) are never written.

import { isLogbookDateFilterActive, type LogbookFilterState } from '@boardsesh/logbook';
import type { LogbookPinnableChipKind } from '../../lib/logbook-pinnable-chips';

/** The kinds a route scope names: Board for a board, When for a date window that narrows. */
function scopeKinds(preset: Partial<LogbookFilterState>): LogbookPinnableChipKind[] {
  const kinds: LogbookPinnableChipKind[] = [];
  const { dateWindow, fromDate = '', toDate = '' } = preset;
  if (dateWindow && isLogbookDateFilterActive({ dateWindow, fromDate, toDate })) {
    kinds.push('date');
  }
  if (preset.boardType) {
    kinds.push('board');
  }
  return kinds;
}

/**
 * The climber's pins plus the scope's kinds they lack. Unchanged (the same
 * array) without a scope or when every kind is already pinned. The row draws
 * in catalog order, so an added kind takes its usual place.
 */
export function logbookPinsWithScope(
  pinned: readonly LogbookPinnableChipKind[],
  preset: Partial<LogbookFilterState> | null,
): readonly LogbookPinnableChipKind[] {
  if (!preset) {
    return pinned;
  }
  const missing = scopeKinds(preset).filter((kind) => !pinned.includes(kind));
  return missing.length > 0 ? [...pinned, ...missing] : pinned;
}
