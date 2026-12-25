// The wall button's rows in the player's action bar: the full-width one beside
// a MiniPlayer, and ⏮ [wall button] ⏭ in a timed workout block. The bar hands
// the button's props over as they are, so each row runs the same press, hold
// and swipe handlers as the second row's button.
import type { ComponentProps, ReactNode } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ActionButton, SIZES, drawerActionBarStyles } from '../drawer-action-bar/DrawerActionBar';
import { spacing } from '../../theme/tokens';
import { WallControlButton } from './WallControlButton';

/** What every wall button in the bar shares: its model, its look and its handlers. */
export type WallButtonProps = Omit<ComponentProps<typeof WallControlButton>, 'compact' | 'spansRow'>;

type WallRowProps = {
  /** No second row under it, so it takes that row's bottom padding. */
  alone: boolean;
  onLayout?: (event: LayoutChangeEvent) => void;
};

/**
 * Beside a MiniPlayer that has ⏮ ⏭, the climber's buttons and ✓ (#7000, tablets
 * and the open Duo) the first row is the wall button at full width, or the
 * busy-wall question's pair in its place (#7017).
 */
export function PlayDrawerWallRow({ alone, onLayout, children }: WallRowProps & { children: ReactNode }) {
  return (
    <View
      style={[drawerActionBarStyles.rowPrimary, styles.rowWallControl, alone && styles.alone]}
      testID="play-drawer-action-bar-wall-row"
      onLayout={onLayout}
    >
      {children}
    </View>
  );
}

/**
 * A timed block with the wall button chosen (#7000): ⏮ [wall button] ⏭. Fell /
 * Sent below log each go, and Log and the climber's buttons wait in ⋯. The ⏮ ⏭
 * slots hold their width and height even when switched off, so the button stays
 * centred and the board keeps its size.
 */
export function PlayDrawerWorkoutWallRow({
  alone,
  onLayout,
  wallButton,
  showPreviousNext,
  canSwipePrevious,
  canSwipeNext,
  onPrevClick,
  onNextClick,
}: WallRowProps & {
  wallButton: WallButtonProps;
  showPreviousNext: boolean;
  canSwipePrevious: boolean;
  canSwipeNext: boolean;
  onPrevClick: () => void;
  onNextClick: () => void;
}) {
  const { t } = useTranslation('session');
  return (
    <View
      style={[drawerActionBarStyles.rowPrimary, alone && styles.alone]}
      testID="play-drawer-action-bar-workout-row"
      onLayout={onLayout}
    >
      <View style={styles.compactSlot}>
        {showPreviousNext ? (
          <ActionButton
            size="lg"
            iconName="skip.previous"
            testID="play-drawer-previous"
            onPress={onPrevClick}
            disabled={!canSwipePrevious}
            accessibilityLabel={t('playView.actionBar.previousAria')}
          />
        ) : null}
      </View>
      <View style={styles.compactCenter}>
        <WallControlButton {...wallButton} compact />
      </View>
      <View style={styles.compactSlot}>
        {showPreviousNext ? (
          <ActionButton
            size="lg"
            iconName="skip.next"
            testID="play-drawer-next"
            onPress={onNextClick}
            disabled={!canSwipeNext}
            accessibilityLabel={t('playView.actionBar.nextAria')}
          />
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // The first row closes the bar on its own, so it takes the second row's bottom padding.
  alone: {
    paddingBottom: spacing[3],
  },
  // As tall as the icon row it replaces, so nothing jumps between a phone-sized
  // pane and a tablet's. The gap is the second row's, for the Climb later bookmark.
  rowWallControl: {
    gap: spacing[2],
    minHeight: SIZES.lg.dim + spacing[3],
  },
  // ⏮ and ⏭ beside the workout's wall button: the big buttons' own size, held
  // even when switched off, so the row keeps its height and the button its centre.
  compactSlot: {
    width: SIZES.lg.dim,
    height: SIZES.lg.dim,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // ~239pt on a 375pt phone: 343pt of row less two 48pt buttons and 4pt either side.
  compactCenter: {
    flex: 1,
    flexDirection: 'row',
    marginHorizontal: spacing[1],
  },
});
