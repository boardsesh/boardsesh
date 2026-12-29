import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { ClimbsGymPicks } from '../../hooks/climbs/use-climbs-gym-picks';
import { spacing } from '../../theme/tokens';
import { GymPicksDismissButton } from '../gym-picks/GymPicksDismissButton';
import { GymPicksShelf } from '../gym-picks/GymPicksShelf';

/**
 * "New here?" heading the Climbs list (epic #8915): the gym's picks on 104pt
 * cards, this board's first, and a ✕ that hides them for this gym everywhere.
 * The caption naming the gym opens the gym's page when the place row above does not.
 */
export const ClimbsGymPicksShelf = memo(function ClimbsGymPicksShelf({
  picks,
  gymName,
  onOpenGym,
  onOpenPick,
  onDismiss,
}: Pick<ClimbsGymPicks, 'picks' | 'gymName' | 'onOpenPick' | 'onDismiss'> & {
  /** The caption links to the gym page when set. */
  onOpenGym?: ClimbsGymPicks['onOpenGym'];
}) {
  const { t } = useTranslation('boards');
  // "Chosen by the {gym} team." links to the gym page only while the place row is turned off.
  const captionAction = useMemo(
    () => (onOpenGym ? { onPress: onOpenGym, accessibilityHint: t('mobile.gyms.seeGym') } : undefined),
    [onOpenGym, t],
  );
  // One element per dismiss handler, so the memoized shelf skips list re-renders.
  const dismissButton = useMemo(
    () => <GymPicksDismissButton onPress={onDismiss} testID="climbs-gym-picks-dismiss" />,
    [onDismiss],
  );
  return (
    <View style={styles.section}>
      <GymPicksShelf
        picks={picks}
        size="small"
        title={t('mobile.gymPicks.title')}
        caption={gymName ? t('mobile.gymPicks.captionClimber', { gym: gymName }) : undefined}
        captionAction={captionAction}
        headerAction={dismissButton}
        onOpenPick={onOpenPick}
        testID="climbs-gym-picks"
      />
    </View>
  );
});

const styles = StyleSheet.create({
  // The shelf brings its own gap below; this lines its title up with the cards' top margin.
  section: { paddingTop: spacing[2] },
});
