// The thin track under a rung line (#8409): how far the climber is from this
// rung's floor to the next. The line above it says the same in words, so the
// track is decoration and hidden from screen readers. Label colour, not the
// accent: violet means tappable, and the track is not.

import { memo, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTheme } from '../../providers/theme-provider';
import { borderRadius, spacing } from '../../theme/tokens';

const TRACK_HEIGHT = 6;
const TRACK_MARGIN = spacing[1];

/** The space the track takes in a column: its height and the margin above and below. */
export const POINTS_PROGRESS_TRACK_BLOCK_HEIGHT = TRACK_HEIGHT + TRACK_MARGIN * 2;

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
    marginVertical: TRACK_MARGIN,
  },
  fill: {
    height: TRACK_HEIGHT,
    borderRadius: borderRadius.full,
  },
});
