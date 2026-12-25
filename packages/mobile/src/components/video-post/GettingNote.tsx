import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { ActivityIndicator } from '../ActivityIndicator';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

/** What the phone is doing with the video, and why that can take a while. */
export function GettingNote({ line, why }: { line: string; why: string }) {
  return (
    <View style={styles.note} accessible accessibilityLiveRegion="polite" testID="getting-video">
      <ActivityIndicator size="large" />
      <Text variant="headline" style={styles.words}>
        {line}
      </Text>
      <Text variant="subheadline" color={storyColors.secondaryLabel} style={styles.words}>
        {why}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  note: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[2], padding: spacing[4] },
  words: { textAlign: 'center' },
});
