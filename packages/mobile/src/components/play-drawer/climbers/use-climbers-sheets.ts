import { useCallback, useMemo } from 'react';
import type { Climb } from '@boardsesh/shared-schema';
import { climbLogThreadOpened, type ClimbLogThreadSurface } from '@boardsesh/analytics';
import { usePrivacyScopedState } from '../../../hooks/use-privacy-scoped-state';
import { track } from '../../../lib/analytics';
import { noteOf, type ClimberLog } from './climber-log-model';

/** What the Climbers card asks of the player around it. One object, so it travels as one prop. */
export type ClimbersCardActions = {
  onSeeAll: () => void;
  /**
   * `drawnClimbUuid` is the climb the row was drawn for. The log's own uuid can be
   * another one: a climb merged into this one keeps the uuid its logs were saved under.
   */
  onOpenThread: (log: ClimberLog, surface: ClimbLogThreadSurface, drawnClimbUuid: string) => void;
  onOpenProfile: (userId: string) => void;
  onSignIn: () => void;
  /** Closes the player, and then goes somewhere else. For the videos below the card. */
  leaveClimb: (push: () => void) => void;
};

export type LogThreadTarget = {
  log: ClimberLog;
  climb: Climb;
  /** The board and angle `climb` was shown at when the thread opened: what its grade belongs to. */
  boardName: string;
  angle: number;
};

export function trackThreadOpened(log: ClimberLog, surface: ClimbLogThreadSurface): void {
  const event = climbLogThreadOpened({ surface, hasNote: noteOf(log) !== null });
  track(event.name, event.properties);
}

/**
 * The player's two sheets about other climbers: the Everyone list, and one log's
 * thread. Both are pinned to the climb they were opened on. The displayed climb
 * can change by a route the player does not own (a party peer advancing the
 * queue), and a sheet left behind would come back untapped when the climber
 * landed on that climb again, so both are forgotten then.
 */
export function useClimbersSheets({
  displayedClimb,
  boardConfig,
  onOpenProfile,
  onSignIn,
  leaveClimb,
}: {
  displayedClimb: Climb | null | undefined;
  /** The board and angle the climb is drawn at. */
  boardConfig: { boardName: string; angle: number };
  onOpenProfile: (userId: string) => void;
  onSignIn: () => void;
  leaveClimb: (push: () => void) => void;
}) {
  const { boardName, angle } = boardConfig;
  const displayedClimbUuid = displayedClimb?.uuid ?? null;
  const [everyoneClimbUuid, setEveryoneClimbUuid] = usePrivacyScopedState<string>(null);
  // Dropped with the account, like the player's other sheets' targets.
  const [thread, setThread] = usePrivacyScopedState<LogThreadTarget>(null);

  // Adjusted while rendering, so no render can show either over another climb.
  if (everyoneClimbUuid !== null && everyoneClimbUuid !== displayedClimbUuid) {
    setEveryoneClimbUuid(null);
  }
  if (thread !== null && thread.climb.uuid !== displayedClimbUuid) {
    setThread(null);
  }

  const onSeeAll = useCallback(
    () => setEveryoneClimbUuid(displayedClimbUuid),
    [displayedClimbUuid, setEveryoneClimbUuid],
  );
  const closeEveryone = useCallback(() => setEveryoneClimbUuid(null), [setEveryoneClimbUuid]);
  const onOpenThread = useCallback(
    (log: ClimberLog, surface: ClimbLogThreadSurface, drawnClimbUuid: string) => {
      if (displayedClimb && drawnClimbUuid === displayedClimb.uuid) {
        setThread({ log, climb: displayedClimb, boardName, angle });
        trackThreadOpened(log, surface);
      }
    },
    [displayedClimb, boardName, angle, setThread],
  );
  const openOwnThread = useCallback(
    (log: ClimberLog, drawnClimbUuid: string) => onOpenThread(log, 'own_log', drawnClimbUuid),
    [onOpenThread],
  );
  const ownLogActions = useMemo(() => ({ onOpenThread: openOwnThread, leaveClimb }), [openOwnThread, leaveClimb]);
  const closeThread = useCallback(() => setThread(null), [setThread]);
  const cardActions = useMemo<ClimbersCardActions>(
    () => ({ onSeeAll, onOpenThread, onOpenProfile, onSignIn, leaveClimb }),
    [onSeeAll, onOpenThread, onOpenProfile, onSignIn, leaveClimb],
  );
  const openThread = thread?.climb.uuid === displayedClimbUuid ? thread : null;
  const everyoneOpen = everyoneClimbUuid !== null && everyoneClimbUuid === displayedClimbUuid;

  return {
    everyoneOpen,
    closeEveryone,
    thread: openThread,
    closeThread,
    /** The same for the viewer's own log on the Logbook card: its likes and replies, and its videos. */
    ownLogActions,
    cardActions,
    /** Something here is open: the player must not be swapped for the pane now. */
    hasOpenSheet: everyoneOpen || openThread !== null,
  };
}

export type ClimbersSheets = ReturnType<typeof useClimbersSheets>;
