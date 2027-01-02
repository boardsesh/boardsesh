import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { HomeCustomizeButton } from './HomeCustomizeButton';
export function HomeHeaderView({
  arrival,
  notices,
  sections,
  onCustomize,
  heading,
  isPlaced = true,
}: {
  /** The card for a climber at another gym: first, as the board in the bar above it is the wrong one. */
  arrival?: ReactNode;
  notices?: ReactNode;
  sections?: ReactNode;
  onCustomize: () => void;
  heading?: string;
  /** False until the sections are in: what is under them would only be pushed down. */
  isPlaced?: boolean;
}) {
  return (
    <View style={styles.header}>
      {arrival}
      {notices}
      {sections}
      {isPlaced ? <HomeCustomizeButton onPress={onCustomize} /> : null}
      {isPlaced && heading ? (
        <Text variant="title2" emphasized accessibilityRole="header" style={styles.feedHeading}>
          {heading}
        </Text>
      ) : null}
    </View>
  );
}
const styles = StyleSheet.create({
  header: { paddingTop: spacing[2] },
  feedHeading: { paddingHorizontal: spacing[4], paddingBottom: spacing[2] },
});
