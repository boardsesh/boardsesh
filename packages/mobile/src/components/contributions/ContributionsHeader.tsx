// The standing above the history (plan 3.3): the rung, the points to the next
// one, a progress track, the split by kind and the pending caption. Values use
// the label colour: violet means tappable, and nothing here is.

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';
import type { ContributionHeaderModel } from './contributions-view-model';
import { PointsProgressTrack } from './PointsProgressTrack';

export const ContributionsHeader = memo(function ContributionsHeader({ model }: { model: ContributionHeaderModel }) {
  const { systemColors } = useTheme();
  return (
    <View style={styles.header} testID="contributions-header">
      <Text variant="title1" emphasized color={systemColors.label} accessibilityRole="header">
        {model.title}
      </Text>
      <Text variant="subheadline" tone="secondary">
        {model.progress}
      </Text>
      <PointsProgressTrack fraction={model.progressFraction} />
      <Text variant="footnote" color={systemColors.label}>
        {model.split}
      </Text>
      <Text variant="caption1" tone="secondary">
        {model.pending}
      </Text>
    </View>
  );
});

const styles = StyleSheet.create({
  header: {
    paddingHorizontal: spacing[4],
    paddingTop: spacing[2],
    paddingBottom: spacing[1],
    gap: spacing[2],
  },
});
