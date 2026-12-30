import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { HomeCustomizeButton } from './HomeCustomizeButton';
export function HomeHeaderView({
  notices,
  sections,
  onCustomize,
  heading,
}: {
  notices?: ReactNode;
  sections?: ReactNode;
  onCustomize: () => void;
  heading?: string;
}) {
  return (
    <View style={styles.header}>
      {notices}
      {sections}
      <HomeCustomizeButton onPress={onCustomize} />
      {heading ? (
        <Text variant="title3" accessibilityRole="header" style={styles.feedHeading}>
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
