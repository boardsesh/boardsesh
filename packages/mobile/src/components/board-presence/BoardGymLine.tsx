import { memo, useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { MIN_TOUCH_TARGET } from '../../theme/touch-target';
import { spacing } from '../../theme/tokens';
import { useListedBoardGym } from '../gym-page/use-listed-board-gym';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { useBoardSheetGymLink } from './board-sheet-gym-link';

/**
 * "At {gym}" under the board's name in the wall panel, for every board with a
 * gym to open, one board there or ten. In the board sheet it links to the gym's
 * page. The wall column has no `BoardSheetGymLinkContext`, so it is plain text
 * there: that column also runs on a gym's own wall display, which a passer-by
 * must not be able to walk off to another page.
 */
export const BoardGymLine = memo(function BoardGymLine({ board }: { board: UserBoard | null | undefined }) {
  const { t } = useTranslation('boards');
  const openGymPage = useBoardSheetGymLink();
  const gym = useListedBoardGym(board);
  const gymUuid = gym?.gymUuid ?? null;
  const handlePress = useCallback(() => {
    if (gymUuid) {
      openGymPage?.(gymUuid);
    }
  }, [gymUuid, openGymPage]);
  if (!gym) {
    return null;
  }
  const label = t('mobile.boardDetail.atGym', { gym: gym.gymName });
  if (!openGymPage) {
    return (
      <Text variant="subheadline" tone="secondary" numberOfLines={2} style={styles.plain}>
        {label}
      </Text>
    );
  }
  return (
    <PressableSurface
      onPress={handlePress}
      feedback="opacity"
      accessibilityRole="link"
      accessibilityLabel={label}
      accessibilityHint={t('mobile.gyms.seeGym')}
      style={styles.link}
      testID="board-sheet-gym-link"
    >
      <Text variant="subheadline" tone="secondary" numberOfLines={2} style={styles.label}>
        {label}
      </Text>
      <NavigationChevron size={12} />
    </PressableSurface>
  );
});

const styles = StyleSheet.create({
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: spacing[1],
    minHeight: MIN_TOUCH_TARGET,
  },
  label: { flexShrink: 1, textAlign: 'center' },
  plain: { textAlign: 'center' },
});
