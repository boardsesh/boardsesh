import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { spacing } from '../../theme/tokens';
import { storyColors } from '../story-player/story-palette';
import { Text } from '../Text';
import { CompareTopBar, type CompareTopBarProps } from './CompareTopBar';

/** Compare while there is nothing to play: the bar, and what to say or do in the middle. */
export function ComparePage({ children, ...bar }: CompareTopBarProps & { children?: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.page, { paddingTop: insets.top }]}>
      <CompareTopBar {...bar} />
      <View style={styles.middle}>{children}</View>
    </View>
  );
}

export function ComparePageText({ children, alert }: { children: string; alert?: boolean }) {
  return (
    <Text variant="body" color={storyColors.label} style={styles.text} accessibilityRole={alert ? 'alert' : undefined}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  page: { flex: 1, backgroundColor: storyColors.ground },
  middle: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing[4], padding: spacing[8] },
  text: { textAlign: 'center' },
});
