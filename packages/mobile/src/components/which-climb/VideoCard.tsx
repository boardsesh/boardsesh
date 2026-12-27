import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { PostHogMaskView } from 'posthog-react-native';
import { borderRadius, spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';

type VideoCardProps = {
  /** Its picture. Session replay never sees it. */
  still: ReactNode;
  title: string;
  line: string;
  /** Both, the way they are said. */
  accessibilityLabel?: string;
};

/** The video that needs a climb, so they can see which one it is. */
export function VideoCard({ still, title, line, accessibilityLabel }: VideoCardProps) {
  return (
    <View style={styles.card} accessible accessibilityLabel={accessibilityLabel}>
      <PostHogMaskView style={styles.still}>{still}</PostHogMaskView>
      <View style={styles.words}>
        <Text variant="headline">{title}</Text>
        <Text variant="subheadline" color={storyColors.secondaryLabel}>
          {line}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], paddingHorizontal: spacing[4] },
  still: {
    width: 60,
    height: 80,
    borderRadius: borderRadius.md,
    overflow: 'hidden',
    backgroundColor: storyColors.quiet,
  },
  words: { flex: 1, minWidth: 0, gap: spacing[1] },
});
