import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

/** Over the stage until there is something to watch. */
export function CompareNotice({ failed, loading }: { failed: boolean; loading: string }) {
  const { t } = useTranslation('video');
  return (
    <View style={styles.notice}>
      {failed ? (
        <Text variant="body" color={storyColors.label} style={styles.text} accessibilityRole="alert">
          {t('compare.failed')}
        </Text>
      ) : (
        <ActivityIndicator color={storyColors.label} accessibilityLabel={loading} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', padding: spacing[8] },
  text: { textAlign: 'center' },
});
