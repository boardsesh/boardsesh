import { useCallback, useMemo, useRef } from 'react';
import type { BoardName, Climb } from '@boardsesh/shared-schema';
import type { LogbookEntry } from '@boardsesh/board-react';
import { logbookNotePromptSeen, type LogbookNoteSurface } from '@boardsesh/analytics';
import { usePrivacyScopedState } from '../../../hooks/use-privacy-scoped-state';
import { track } from '../../../lib/analytics';
import { nowMs } from '../../../lib/clock';
import type { ClimberLog } from '../climbers/climber-log-model';
import { logStatus, minutesSinceLog } from './logbook-note';

/** What the Logbook card asks of the player around it. One object, so it travels as one prop. */
export type LogbookCardActions = {
  /** Opens the note composer on this log. */
  onWriteNote: (entry: LogbookEntry) => void;
  /** The gap on this log is on screen. Safe to call again: it counts once per climb open. */
  onNotePromptSeen: (entry: LogbookEntry) => void;
  /** Opens the sheet the player's tick button opens. */
  onLogTry: () => void;
  /** Opens the likes and replies on this log. Without it the card shows none. */
  onOpenThread?: (log: ClimberLog, drawnClimbUuid: string) => void;
};

export type LogbookNoteTarget = {
  entry: LogbookEntry;
  climb: Climb;
  /** The board and angle `climb` was shown at when the composer opened: what its grade belongs to. */
  boardName: BoardName;
  angle: number;
};

/**
 * The note composer's open state, pinned to the log it was opened on, plus the
 * card's callbacks into the player.
 *
 * The displayed climb can change by a route the player does not own (a party
 * peer advancing the queue). The composer closes then and forgets the log, for
 * the reasons `useFullLogbookSheet` gives: a target left behind would present
 * the sheet again, untapped, when the climber landed back on that climb.
 */
export function useLogbookNoteSheet({
  displayedClimb,
  boardConfig,
  hasSidePanel,
  onLogTry,
  onOpenThread,
}: {
  displayedClimb: Climb | null | undefined;
  /** The board and angle the climb is drawn at. */
  boardConfig: { boardName: string; angle: number };
  /** On a landscape iPad the card sits in the side panel, not in the player's column. */
  hasSidePanel: boolean;
  onLogTry: () => void;
  onOpenThread?: (log: ClimberLog, drawnClimbUuid: string) => void;
}): {
  target: LogbookNoteTarget | null;
  surface: LogbookNoteSurface;
  close: () => void;
  cardActions: LogbookCardActions;
} {
  const { angle } = boardConfig;
  const boardName = boardConfig.boardName as BoardName;
  const surface: LogbookNoteSurface = hasSidePanel ? 'side_panel' : 'player_card';
  const displayedClimbUuid = displayedClimb?.uuid ?? null;
  // Dropped with the account, like the player's other composers' targets.
  const [opened, setOpened] = usePrivacyScopedState<LogbookNoteTarget>(null);

  // Adjust state when a prop changes, so no render can show the composer open
  // over another climb.
  if (opened !== null && opened.climb.uuid !== displayedClimbUuid) {
    setOpened(null);
  }

  // One prompt event per climb open: folding the card, scrolling away or a
  // refetch never counts again, coming back to the climb later does. Reset
  // while rendering, so it is ready before the card below can report.
  const seen = useRef<{ climbUuid: string | null; reported: boolean }>({ climbUuid: null, reported: false });
  if (seen.current.climbUuid !== displayedClimbUuid) {
    seen.current = { climbUuid: displayedClimbUuid, reported: false };
  }

  const onWriteNote = useCallback(
    (entry: LogbookEntry) => {
      if (displayedClimb && entry.climb_uuid === displayedClimb.uuid) {
        setOpened({ entry, climb: displayedClimb, boardName, angle });
      }
    },
    [displayedClimb, boardName, angle, setOpened],
  );
  const onNotePromptSeen = useCallback(
    (entry: LogbookEntry) => {
      if (seen.current.reported || entry.climb_uuid !== seen.current.climbUuid) {
        return;
      }
      seen.current.reported = true;
      const event = logbookNotePromptSeen({
        surface,
        result: logStatus(entry),
        minutesSinceLog: minutesSinceLog(entry, nowMs()),
      });
      track(event.name, event.properties);
    },
    [surface],
  );
  const close = useCallback(() => setOpened(null), [setOpened]);
  const cardActions = useMemo(
    () => ({ onWriteNote, onNotePromptSeen, onLogTry, onOpenThread }),
    [onWriteNote, onNotePromptSeen, onLogTry, onOpenThread],
  );

  return { target: opened?.climb.uuid === displayedClimbUuid ? opened : null, surface, close, cardActions };
}
