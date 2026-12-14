import { memo } from 'react';
import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { storyColors } from './story-palette';
import { StoryTopBar } from './StoryTopBar';

/**
 * A story with nothing to play yet: the same frame and close as the player, so there is always
 * a way out, with a spinner while it loads or a line saying why there is nothing.
 */
export const StoryStatusView = memo(function StoryStatusView({
  closeLabel,
  onClose,
  message,
}: {
  closeLabel: string;
  onClose: () => void;
  /** Null while loading. */
  message: string | null;
}) {
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.root} accessibilityViewIsModal onAccessibilityEscape={onClose}>
      <View style={{ paddingTop: insets.top }}>
        <StoryTopBar closeLabel={closeLabel} onClose={onClose} trailing={null} />
      </View>
      <View style={styles.body}>
        {message === null ? (
          <ActivityIndicator color={storyColors.label} />
        ) : (
          <Text variant="title3" color={storyColors.label}>
            {message}
          </Text>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: storyColors.ground },
  body: { paddingHorizontal: spacing[4], paddingTop: spacing[16], alignItems: 'center' },
});
