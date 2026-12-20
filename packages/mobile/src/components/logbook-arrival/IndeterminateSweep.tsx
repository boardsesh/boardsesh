import { memo, useCallback, useEffect, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';
import { useTheme } from '../../providers/theme-provider';

const SWEEP_MS = 1400;
/** The moving segment's share of the track. */
const SEGMENT = 0.3;

/**
 * A 2pt bar for a copy whose length nobody knows: a segment sweeps across the
 * track on the UI thread. Reduce Motion (or `animate` off, for a capture)
 * holds the segment still in the middle.
 */
export const IndeterminateSweep = memo(function IndeterminateSweep({
  animate,
  accessibilityLabel,
}: {
  animate: boolean;
  accessibilityLabel: string;
}) {
  const { systemColors, brandColors } = useTheme();
  const [trackWidth, setTrackWidth] = useState(0);
  const progress = useSharedValue(0.5);
  const onLayout = useCallback(({ nativeEvent }: LayoutChangeEvent) => {
    setTrackWidth((previous) => (previous === nativeEvent.layout.width ? previous : nativeEvent.layout.width));
  }, []);
  useEffect(() => {
    if (!animate || trackWidth <= 0) {
      cancelAnimation(progress);
      progress.value = 0.5;
      return undefined;
    }
    progress.value = 0;
    progress.value = withRepeat(withTiming(1, { duration: SWEEP_MS, easing: Easing.inOut(Easing.quad) }), -1, false);
    return () => cancelAnimation(progress);
  }, [animate, trackWidth, progress]);
  const segmentStyle = useAnimatedStyle(() => {
    const segmentWidth = trackWidth * SEGMENT;
    // From just off the leading edge to just off the trailing one.
    const travel = trackWidth + segmentWidth;
    return { width: segmentWidth, transform: [{ translateX: progress.value * travel - segmentWidth }] };
  }, [trackWidth]);
  return (
    <View
      onLayout={onLayout}
      style={[styles.track, { backgroundColor: systemColors.tertiaryFill }]}
      accessibilityRole="progressbar"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ busy: true }}
      testID="logbook-import-sweep"
    >
      <Animated.View style={[styles.segment, { backgroundColor: brandColors.primary }, segmentStyle]} />
    </View>
  );
});

const styles = StyleSheet.create({
  track: { height: 2, borderRadius: 1, overflow: 'hidden' },
  segment: { position: 'absolute', top: 0, bottom: 0, left: 0, borderRadius: 1 },
});
