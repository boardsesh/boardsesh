// Server-side relevance follows the reader. Never mount the list or its
// video queries while signed out.
import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { CardActionRow } from '../../CardActionRow';
import { Text } from '../../Text';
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

export const ClimbersCard = memo(function ClimbersCard(props: ClimbersCardProps) {
  const { t } = useTranslation('session');
  if (!props.isAuthenticated) {
    const title = t('mobile.climberLogs.signIn');
    return props.actions ? (
      <CardActionRow
        align="start"
        primary={{ title, variant: 'tonal', size: 'small', onPress: props.actions.onSignIn }}
      />
    ) : (
      <Text variant="subheadline">{title}</Text>
    );
  }
  return <SignedInClimbersCard {...props} />;
});

function SignedInClimbersCard({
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
    (entry: ClimberEntry) => <ClimberLogSocial log={entry.log} onOpenThread={openThread} />,
    [openThread],
  );

  switch (card.status) {
    case 'blocked':
      return <ClimbersBlocked reason={card.reason} onRetry={card.retry} retryAfterSeconds={card.retryAfterSeconds} />;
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
}
