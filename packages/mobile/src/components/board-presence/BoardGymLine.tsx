import { memo, useCallback } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { UserBoard } from '@boardsesh/shared-schema';
import { MIN_TOUCH_TARGET } from '../../theme/touch-target';
import { spacing } from '../../theme/tokens';
import { boardGymLink } from '../gym-page/board-gym-link';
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
  const gym = boardGymLink(board);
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
      <Text variant="subheadline" tone="secondary" numberOfLines={1} style={styles.plain}>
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
      <Text variant="subheadline" tone="secondary" numberOfLines={1} style={styles.label}>
        {label}
      </Text>
      <NavigationChevron size={12} />
    </PressableSurface>
  );
});

/** The header's 44pt side buttons and their gaps, which the target stays clear of. */
const SIDE_CLEARANCE = 44 + spacing[2];

const styles = StyleSheet.create({
  // A full target that costs the header about 20pt: it leans up under the title
  // (not tappable) and down into the header's own bottom padding.
  link: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'center',
    gap: spacing[1],
    minHeight: MIN_TOUCH_TARGET,
    marginTop: -spacing[4],
    marginBottom: -spacing[2],
    marginHorizontal: SIDE_CLEARANCE,
  },
  label: { flexShrink: 1 },
  plain: {
    textAlign: 'center',
    marginHorizontal: SIDE_CLEARANCE,
  },
});
