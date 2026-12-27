import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../../providers/theme-provider';
import { spacing } from '../../../theme/tokens';
import { Card } from '../../Card';
import { Icon } from '../../Icon';
import { NavigationChevron } from '../../NavigationChevron';
import { Text } from '../../Text';

/** One quiet row for a session with no workout: tap it to add the first block. */
export function AddWorkoutPrompt({ onPress }: { onPress: () => void }) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  // Card gives the tap its own haptic.
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={t('mobile.session.addWorkoutPromptTitle')}
      accessibilityHint={t('mobile.session.addWorkoutPromptSubtitle')}
    >
      <View style={styles.promptRow} testID="workout-add-prompt">
        <Icon name="add" size={22} color={systemColors.accent} />
        <View style={styles.promptText}>
          <Text variant="body" color={systemColors.accent} style={styles.promptTitle}>
            {t('mobile.session.addWorkoutPromptTitle')}
          </Text>
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {t('mobile.session.addWorkoutPromptSubtitle')}
          </Text>
        </View>
        <NavigationChevron size={18} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  promptRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  promptText: {
    flex: 1,
    gap: 2,
  },
  promptTitle: {
    fontWeight: '600',
  },
});
