// The standing above the history (plan 3.3): the rung, the points to the next
// one, a progress track, the split by kind and the pending caption. Values use
// the label colour: violet means tappable, and nothing here is.

import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import type { ContributionHeaderModel } from './contributions-view-model';

const TRACK_HEIGHT = 6;

export const ContributionsHeader = memo(function ContributionsHeader({ model }: { model: ContributionHeaderModel }) {
  const { systemColors } = useTheme();
  const trackStyle = useMemo(() => [styles.track, { backgroundColor: systemColors.fill }], [systemColors.fill]);
  const fillStyle = useMemo(
    () => [
      styles.fill,
      { width: `${Math.round(model.progressFraction * 100)}%` as const, backgroundColor: systemColors.label },
    ],
    [model.progressFraction, systemColors.label],
  );
  return (
    <View style={styles.header} testID="contributions-header">
      <Text variant="title1" emphasized color={systemColors.label} accessibilityRole="header">
        {model.title}
      </Text>
      <Text variant="subheadline" tone="secondary">
        {model.progress}
      </Text>
      {/* The line above says the same in words, so the track is decoration. */}
      <View style={trackStyle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <View style={fillStyle} />
      </View>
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
  track: {
    height: TRACK_HEIGHT,
    borderRadius: borderRadius.full,
    overflow: 'hidden',
    marginVertical: spacing[1],
  },
  fill: {
    height: TRACK_HEIGHT,
    borderRadius: borderRadius.full,
  },
});
