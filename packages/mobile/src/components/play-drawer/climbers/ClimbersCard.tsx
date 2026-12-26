// The player's Climbers card: everybody who logged this climb, newest notes
// first. It always opens on everybody. Most climbers follow nobody, so a list
// that led with the people you follow would open empty; following somebody, or
// sharing sends with them, is a mark on their row instead.
//
// What may be shown (spray-wall privacy above all) is decided by the server on
// every request. Nothing here is stored on the phone or read offline.
import { memo, useCallback } from 'react';
import { ClimberLogSocial } from './ClimberLogSocial';
import { ClimbersBlocked } from './ClimbersBlocked';
import { ClimbersCardView } from './ClimbersCardView';
import { ClimbersSkeleton } from './ClimbersSkeleton';
import type { ClimberEntry, ClimberLog } from './climber-log-model';
import { useClimbersCard } from './use-climbers-card';
import { useClimberVideos } from './use-climber-videos';
import type { ClimbersCardActions } from './use-climbers-sheets';
import { useLogWords } from './use-log-words';

type ClimbersCardProps = {
  climbUuid: string;
  boardName: string;
  /** The angle the board is set to. */
  angle: number;
  /** The climb's grade at that angle, or null when it is not one the app can read. */
  climbGradeId: number | null;
  isAuthenticated: boolean;
  viewerHasLogged: boolean;
  /**
   * The drawer's open animation is done and the climber has stayed on this
   * climb for a moment (`useClimbSettled`). Nothing here asks the server before
   * it, so a fast swipe through a queue sends no request per climb passed.
   */
  settled: boolean;
  actions?: ClimbersCardActions;
};

const noop = () => {};

export const ClimbersCard = memo(function ClimbersCard({
  climbUuid,
  boardName,
  angle,
  climbGradeId,
  isAuthenticated,
  viewerHasLogged,
  settled,
  actions,
}: ClimbersCardProps) {
  const card = useClimbersCard({ climbUuid, boardName, isAuthenticated, viewerHasLogged, settled });
  const words = useLogWords(boardName, angle, climbGradeId);
  const onOpenThread = actions?.onOpenThread;
  const onOpenProfile = actions?.onOpenProfile;
  const onSignIn = isAuthenticated ? undefined : actions?.onSignIn;

  const openThread = useCallback(
    (log: ClimberLog) => onOpenThread?.(log, 'card', climbUuid),
    [onOpenThread, climbUuid],
  );
  const pressEntry = useCallback(
    (entry: ClimberEntry) => {
      if (entry.social) {
        openThread(entry.log);
      } else {
        onOpenProfile?.(entry.log.userId);
      }
    },
    [openThread, onOpenProfile],
  );
  const { renderVideos } = useClimberVideos({
    boardName,
    climbUuid,
    enabled: settled,
    leaveClimb: actions?.leaveClimb,
  });
  const renderSocial = useCallback(
    (entry: ClimberEntry) => <ClimberLogSocial log={entry.log} onOpenThread={openThread} onSignIn={onSignIn} />,
    [openThread, onSignIn],
  );

  switch (card.status) {
    case 'blocked':
      return <ClimbersBlocked reason={card.reason} onRetry={card.retry} />;
    case 'loading':
      return <ClimbersSkeleton />;
    case 'unavailable':
      return null;
    default:
      return (
        <ClimbersCardView
          plan={card.plan}
          count={card.count}
          words={words}
          onPressEntry={pressEntry}
          renderSocial={renderSocial}
          renderVideos={renderVideos}
          onSeeAll={actions?.onSeeAll ?? noop}
        />
      );
  }
});
