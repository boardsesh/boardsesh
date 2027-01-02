import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../providers/theme-provider';
import { borderRadius, spacing } from '../../../theme/tokens';
import { ART_SLOTS } from '../../art-slot';
import { Card } from '../../Card';
import { CardActionRow, type CardAction } from '../../CardActionRow';
import { Text } from '../../Text';

// Keep the SwiftUI label inside its card as it scrolls under the iOS header.
const IN_HEADER = { ignoreContainerSafeArea: true } as const;

/** In the place of Climb and Session when there is no board to climb on: the way to one, or another try. */
export function HomeBoardPromptCard({
  hasFailed,
  onFindBoard,
  onRetry,
}: {
  /** The stored board could not be read. */
  hasFailed: boolean;
  onFindBoard: () => void;
  onRetry: () => void;
}) {
  const { t } = useTranslation('feed');
  const { t: tClimbs } = useTranslation('climbs');
  const { t: tCommon } = useTranslation('common');
  const { systemColors } = useTheme();
  const primary: CardAction = hasFailed
    ? { title: tCommon('actions.retry'), onPress: onRetry, variant: 'outlined', testID: 'home-board-retry' }
    : { title: t('mobile.home.boardCard.findTitle'), onPress: onFindBoard, testID: 'home-board-find' };
  return (
    <Card>
      {/* The button under it says "Find your board", so a screen reader hears it once. */}
      <View
        style={styles.row}
        accessible
        accessibilityLabel={hasFailed ? undefined : t('mobile.home.boardCard.findBody')}
      >
        <View style={[styles.emptySlot, { borderColor: systemColors.tertiaryLabel }]} />
        <View style={styles.text}>
          <Text variant="title3" emphasized color={systemColors.label}>
            {hasFailed ? tClimbs('mobile.emptyState.boardRestoreFailed.title') : t('mobile.home.boardCard.findTitle')}
          </Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {hasFailed
              ? tClimbs('mobile.emptyState.boardRestoreFailed.description')
              : t('mobile.home.boardCard.findBody')}
          </Text>
        </View>
      </View>
      <CardActionRow align="fill" primary={{ size: 'large', ...IN_HEADER, ...primary }} style={styles.actions} />
    </Card>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[4],
  },
  emptySlot: {
    ...ART_SLOTS.large,
    flexShrink: 0,
    borderRadius: borderRadius.md,
    borderWidth: 2,
    borderStyle: 'dashed',
  },
  text: {
    flex: 1,
    minWidth: 0,
    gap: spacing[1],
  },
  actions: {
    marginTop: spacing[4],
  },
});
