// The thin track under a rung line (#8409): how far the climber is from this
// rung's floor to the next. The line above it says the same in words, so the
// track is decoration and hidden from screen readers. Label colour, not the
// accent: violet means tappable, and the track is not.

import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';

const TRACK_HEIGHT = 6;
/** The track's height with its margins, for a placeholder that keeps its place. */
export const POINTS_PROGRESS_TRACK_SPACE = TRACK_HEIGHT + spacing[1] * 2;

export const PointsProgressTrack = memo(function PointsProgressTrack({ fraction }: { fraction: number }) {
  const { systemColors } = useTheme();
  const trackStyle = useMemo(() => [styles.track, { backgroundColor: systemColors.fill }], [systemColors.fill]);
  const fillStyle = useMemo(
    () => [styles.fill, { width: `${Math.round(fraction * 100)}%` as const, backgroundColor: systemColors.label }],
    [fraction, systemColors.label],
  );
  return (
    <View style={trackStyle} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={fillStyle} />
    </View>
  );
});

const styles = StyleSheet.create({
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
