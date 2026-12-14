import { useEffect, type ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useTheme } from '../../providers/theme-provider';
import { timingFor } from '../../theme/motion-config';

// The arrival replay's page entrance: a 12pt rise and a fade on the emphasized
// curve. Under Reduce Motion only a 150 ms fade, with no movement.
const RISE = 12;
const REDUCED_FADE_MS = 150;

/** Mount it keyed by the page, so each new page comes in once. */
export function StoryPageReveal({ animate, children }: { animate: boolean; children: ReactNode }) {
  const { motion } = useTheme();
  const progress = useSharedValue(0);
  useEffect(() => {
    progress.value = withTiming(1, animate ? timingFor(motion.emphasized) : { duration: REDUCED_FADE_MS });
  }, [animate, motion.emphasized, progress]);
  const style = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ translateY: animate ? (1 - progress.value) * RISE : 0 }],
  }));
  return <Animated.View style={[styles.fill, style]}>{children}</Animated.View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
});
