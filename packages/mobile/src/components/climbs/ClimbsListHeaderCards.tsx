import { memo, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import type { ClimbsOnboarding } from '../../hooks/climbs/use-climbs-onboarding';
import { firstConnectCardPresentation } from '../../lib/onboarding/first-connect-card-presentation';
import { useAuth } from '../../providers/auth-provider';
import { FirstConnectCard } from '../onboarding/FirstConnectCard';
import { OnboardingTipBanner } from '../onboarding/OnboardingTipBanner';
import { SprayWallArchivedBanner } from '../spray-wall/SprayWallArchivedBanner';
import { spacing } from '../../theme/tokens';
import { ClimbsArrivalCard } from '../gym-arrival/ClimbsArrivalCard';
import { ClimbsClimbLaterShelf } from './ClimbsClimbLaterShelf';
import { ClimbsGymPicksShelf } from './ClimbsGymPicksShelf';

export type ClimbsListHeaderCardsProps = {
  /** The bound board, or none while it resolves or when nothing is bound. */
  board: UserBoard | null | undefined;
  /** Which cues are due, from `useClimbsOnboarding`. */
  onboarding: ClimbsOnboarding;
  /** The reveal tip's tap: opens the board's "now on the wall" sheet. */
  onOpenBoardDetail: () => void;
};

/**
 * The cards above the climb list, top to bottom: the gym arrival card, when they
 * are at another gym than this list's board, then the Climb later shelf and the
 * gym's "New here?" shelf, or else the first-connect card, the archived spray
 * wall banner, then the one-shot tips. `useClimbsOnboarding` decides which tips
 * are due. Both shelves may show; while either does, the card and tips wait.
 */
export const ClimbsListHeaderCards = memo(function ClimbsListHeaderCards({
  board,
  onboarding,
  onOpenBoardDetail,
}: ClimbsListHeaderCardsProps) {
  const { climbLater, gymPicks, connectCardBoardHasLights, showRevealTip, showQuickActionsTip } = onboarding;
  const { t: tCommon } = useTranslation('common');
  const { isAuthenticated } = useAuth();
  const connectCardBoardName = (board?.name ?? '').trim() || null;
  const climbLaterShelf =
    climbLater.fitting && climbLater.userId && board ? (
      <ClimbsClimbLaterShelf
        board={board}
        fitting={climbLater.fitting}
        userId={climbLater.userId}
        awaitingSight={climbLater.awaitingSight}
        onSeen={climbLater.onSeen}
        onHide={climbLater.onHide}
      />
    ) : null;
  // The gym's shelf, or the first-connect card. Not the card while either shelf
  // may still turn up: it would be mounted (and counted) only to make way.
  let leadCard: ReactNode = null;
  if (gymPicks.visible) {
    leadCard = (
      <ClimbsGymPicksShelf
        picks={gymPicks.picks}
        gymName={gymPicks.gymName}
        onOpenGym={gymPicks.onOpenGym}
        onOpenPick={gymPicks.onOpenPick}
        onDismiss={gymPicks.onDismiss}
      />
    );
  } else if (!gymPicks.pending && !climbLater.pending && !climbLater.visible) {
    leadCard = (
      <FirstConnectCard
        boardName={connectCardBoardName}
        boardHasLights={connectCardBoardHasLights}
        presentation={firstConnectCardPresentation({ isAuthenticated, gymUuid: board?.gymUuid })}
        style={styles.card}
      />
    );
  }
  return (
    <>
      <ClimbsArrivalCard isListAtTop={onboarding.isListAtTop} />
      {climbLaterShelf}
      {leadCard}
      <SprayWallArchivedBanner
        boardName={board?.boardType ?? ''}
        layoutId={board ? board.layoutId : null}
        style={styles.card}
      />
      {showRevealTip ? (
        <OnboardingTipBanner
          text={tCommon('mobile.onboarding.boardRevealTip')}
          icon="history"
          dismissLabel={tCommon('actions.close')}
          onPress={onOpenBoardDetail}
          onDismiss={onboarding.dismissRevealTip}
          style={styles.card}
        />
      ) : null}
      {showQuickActionsTip ? (
        <OnboardingTipBanner
          text={tCommon('mobile.onboarding.quickActionsTip')}
          icon="more.actions"
          dismissLabel={tCommon('actions.close')}
          onDismiss={onboarding.dismissQuickActionsTip}
          style={styles.card}
        />
      ) : null}
    </>
  );
});

const styles = StyleSheet.create({
  card: {
    marginHorizontal: spacing[4],
    marginTop: spacing[2],
    marginBottom: spacing[2],
  },
});
