import { memo } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { FirstConnectCard } from '../onboarding/FirstConnectCard';
import { OnboardingTipBanner } from '../onboarding/OnboardingTipBanner';
import { SprayWallArchivedBanner } from '../spray-wall/SprayWallArchivedBanner';
import { spacing } from '../../theme/tokens';

export type ClimbsListHeaderCardsProps = {
  /** The bound board, or none while it resolves or when nothing is bound. */
  board: UserBoard | null | undefined;
  /** `useClimbsOnboarding`: the board reaches its lights over Bluetooth. */
  connectCardBoardHasLights: boolean;
  showRevealTip: boolean;
  onOpenBoardDetail: () => void;
  onDismissRevealTip: () => void;
  showQuickActionsTip: boolean;
  onDismissQuickActionsTip: () => void;
};

/**
 * The cards above the climb list, top to bottom: the first-connect card, the
 * archived spray wall banner, then the one-shot tips. `useClimbsOnboarding`
 * decides which tips are due, so at most one prompt shows at a time.
 */
export const ClimbsListHeaderCards = memo(function ClimbsListHeaderCards({
  board,
  connectCardBoardHasLights,
  showRevealTip,
  onOpenBoardDetail,
  onDismissRevealTip,
  showQuickActionsTip,
  onDismissQuickActionsTip,
}: ClimbsListHeaderCardsProps) {
  const { t: tCommon } = useTranslation('common');
  const connectCardBoardName = (board?.name ?? '').trim() || null;
  return (
    <>
      <FirstConnectCard
        boardName={connectCardBoardName}
        boardHasLights={connectCardBoardHasLights}
        style={styles.card}
      />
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
          onDismiss={onDismissRevealTip}
          style={styles.card}
        />
      ) : null}
      {showQuickActionsTip ? (
        <OnboardingTipBanner
          text={tCommon('mobile.onboarding.quickActionsTip')}
          icon="more.actions"
          dismissLabel={tCommon('actions.close')}
          onDismiss={onDismissQuickActionsTip}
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
