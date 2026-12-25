import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  interpolate,
  ReduceMotion,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useReduceMotion } from '../../hooks/use-reduce-motion';
import { Icon } from '../Icon';
import { storyColors } from '../story-player/story-palette';

/** From the first bit of it to the last. */
export const BURST_MS = 700;
const SIZE = 96;

export type BurstPlace = { x: number; y: number };

type LikeBurstProps = {
  /** The middle of the heart, on the page. Another object starts it over. */
  at: BurstPlace;
  /** Stops there, from 0 to 1. For a story. */
  still?: number;
};

/** The heart where a double tap was. It pops up and fades, all of it on the UI thread. */
export function LikeBurst({ at, still }: LikeBurstProps) {
  const reduceMotion = useReduceMotion();
  const progress = useSharedValue(still ?? 0);
  useEffect(() => {
    if (still === undefined) {
      progress.value = 0;
      // Linear, because the steps below have the shape of it. Never cut short: with Reduce Motion that would go
      // straight to the end, where there is no heart any more. The style takes the motion out instead.
      const timing = { duration: BURST_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never };
      progress.value = withTiming(1, timing);
    }
  }, [at, still, progress]);
  const heart = useAnimatedStyle(
    () => ({
      opacity: interpolate(progress.value, [0, 0.12, 0.6, 1], [0, 1, 1, 0]),
      // Without motion it only comes up and fades.
      transform: [
        { scale: reduceMotion ? 1 : interpolate(progress.value, [0, 0.2, 0.35, 0.6, 1], [0.4, 1.2, 1, 1, 1.1]) },
      ],
    }),
    [reduceMotion],
  );
  return (
    <View
      style={styles.over}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="like-burst"
    >
      <Animated.View style={[styles.heart, { left: at.x - SIZE / 2, top: at.y - SIZE / 2 }, heart]}>
        <Icon name="favorite.fill" size={SIZE * 0.8} color={storyColors.error} maxFontSizeMultiplier={1} />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  over: { ...StyleSheet.absoluteFill, pointerEvents: 'none' },
  heart: {
    position: 'absolute',
    width: SIZE,
    height: SIZE,
    alignItems: 'center',
    justifyContent: 'center',
    // Red on a red wall needs something behind it.
    shadowColor: '#000',
    shadowOpacity: 0.5,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 0 },
  },
});
