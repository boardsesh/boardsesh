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
  /** Closes the player, and then goes somewhere else. The video player's way out of the climb. */
  leaveClimb?: (push: () => void) => void;
};

/** What the full logbook asks of the player: the composer over its own list, and the same prompt event. */
export type FullLogbookActions = Pick<LogbookCardActions, 'onWriteNote' | 'onNotePromptSeen'>;

export type LogbookNoteTarget = {
  entry: LogbookEntry;
  climb: Climb;
  /** The board and angle `climb` was shown at when the composer opened: what its grade belongs to. */
  boardName: BoardName;
  angle: number;
  /** Where the log was tapped. The composer is presented from there. */
  surface: LogbookNoteSurface;
};

/**
 * The note composer's open state, pinned to the log it was opened on, plus the
 * callbacks into the player for the two places that open it: the card, and the
 * full logbook. One target for both, so only one composer can ever be open.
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
  leaveClimb,
}: {
  displayedClimb: Climb | null | undefined;
  /** The board and angle the climb is drawn at. */
  boardConfig: { boardName: string; angle: number };
  /** On a landscape iPad the card sits in the side panel, not in the player's column. */
  hasSidePanel: boolean;
  onLogTry: () => void;
} & Pick<LogbookCardActions, 'leaveClimb' | 'onOpenThread'>): {
  target: LogbookNoteTarget | null;
  close: () => void;
  cardActions: LogbookCardActions;
  fullLogbookActions: FullLogbookActions;
} {
  const { angle } = boardConfig;
  const boardName = boardConfig.boardName as BoardName;
  const cardSurface: LogbookNoteSurface = hasSidePanel ? 'side_panel' : 'player_card';
  const displayedClimbUuid = displayedClimb?.uuid ?? null;
  // Dropped with the account, like the player's other composers' targets.
  const [opened, setOpened] = usePrivacyScopedState<LogbookNoteTarget>(null);

  // Adjust state when a prop changes, so no render can show the composer open
  // over another climb.
  if (opened !== null && opened.climb.uuid !== displayedClimbUuid) {
    setOpened(null);
  }

  // One prompt event per climb open, card and full logbook together: folding the
  // card, scrolling away or a refetch never counts again, coming back to the
  // climb later does. Reset while rendering, so it is ready before the card
  // below can report.
  const seen = useRef<{ climbUuid: string | null; reported: boolean }>({ climbUuid: null, reported: false });
  if (seen.current.climbUuid !== displayedClimbUuid) {
    seen.current = { climbUuid: displayedClimbUuid, reported: false };
  }

  // Read when a log is tapped, so the actions keep their identity while the
  // player moves on: the closed full logbook stays mounted, and must not redraw
  // its rows for every climb.
  const shown = useRef({ climb: displayedClimb, boardName, angle });
  shown.current = { climb: displayedClimb, boardName, angle };
  const openFrom = useCallback(
    (entry: LogbookEntry, surface: LogbookNoteSurface) => {
      const { climb, ...boardShown } = shown.current;
      if (climb && entry.climb_uuid === climb.uuid) {
        setOpened({ entry, climb, ...boardShown, surface });
      }
    },
    [setOpened],
  );
  const reportSeenOn = useCallback((entry: LogbookEntry, surface: LogbookNoteSurface) => {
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
  }, []);
  const close = useCallback(() => setOpened(null), [setOpened]);
  // New for every climb, on purpose. The card's body can lag a climb behind, and
  // a prompt it reports then is turned away: a new identity makes it report again.
  const cardActions = useMemo<LogbookCardActions>(
    () => ({
      onWriteNote: (entry) => openFrom(entry, cardSurface),
      onNotePromptSeen: (entry) => reportSeenOn(entry, cardSurface),
      onLogTry,
      onOpenThread,
      leaveClimb,
    }),
    [openFrom, reportSeenOn, cardSurface, onLogTry, onOpenThread, leaveClimb, displayedClimbUuid],
  );
  const fullLogbookActions = useMemo<FullLogbookActions>(
    () => ({
      onWriteNote: (entry) => openFrom(entry, 'full_logbook'),
      onNotePromptSeen: (entry) => reportSeenOn(entry, 'full_logbook'),
    }),
    [openFrom, reportSeenOn],
  );

  return {
    target: opened?.climb.uuid === displayedClimbUuid ? opened : null,
    close,
    cardActions,
    fullLogbookActions,
  };
}
