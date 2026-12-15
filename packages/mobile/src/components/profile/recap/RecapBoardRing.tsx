import type { YearBoardRingSegment } from '@boardsesh/profile-stats';
import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedProps,
  useSharedValue,
  withTiming,
  type SharedValue,
} from 'react-native-reanimated';
import Svg, { Circle } from 'react-native-svg';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { STORY_COUNT_UP_MS } from '../../story-player/use-story-count-up';

// The year's boards as a ring, drawn from the shared geometry (`buildYearBoardRing`): the top
// board in the accent from 12 o'clock, the next ones stepping down through the neutral tones, and
// "Other" the quietest, each segment parted from the next by a gap, so no board is told apart by
// colour alone; the legend beside it names every segment in the same order. The top board's share
// sits in the middle. A picture only: VoiceOver reads the page's sentence instead.

const AnimatedCircle = Animated.createAnimatedComponent(Circle);

/** The ring's width as a share of its diameter. */
const STROKE_SHARE = 0.13;
/** The share in the middle, as a share of the hole it sits in. */
const CENTRE_FONT_SHARE = 0.3;

// The top board in the accent, the next two stepping down through the story's neutral tones, and
// the last segment ("Other", or the one board left over) in the quiet track tone. Checked on the
// ground (#15101E) in OKLab: neighbours at least 15 apart for full colour vision and 14.6 under
// protanopia. The quiet tone is 1.7:1 on the ground, so every segment is also named in the legend.
const RANK_COLORS = [storyColors.accent, storyColors.secondaryLabel, storyColors.tertiaryLabel] as const;

/** The colour of a segment and of its legend swatch. */
export function boardRingColor(segment: Pick<YearBoardRingSegment, 'kind' | 'rank'>): string {
  if (segment.kind === 'other' || segment.rank >= RANK_COLORS.length) {
    return storyColors.quiet;
  }
  return RANK_COLORS[segment.rank];
}

const RingSegment = memo(function RingSegment({
  segment,
  size,
  progress,
}: {
  segment: YearBoardRingSegment;
  size: number;
  progress: SharedValue<number>;
}) {
  const stroke = size * STROKE_SHARE;
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const length = segment.sweep * circumference;
  const { start, sweep } = segment;
  // The sweep reaches a segment once it passes its start and has drawn it whole by its end.
  const arcProps = useAnimatedProps(() => {
    const drawn = Math.min(1, Math.max(0, (progress.value - start) / sweep));
    return { strokeDashoffset: length * (1 - drawn) };
  });
  const centre = size / 2;
  return (
    <AnimatedCircle
      cx={centre}
      cy={centre}
      r={radius}
      stroke={boardRingColor(segment)}
      strokeWidth={stroke}
      strokeDasharray={`${length} ${circumference}`}
      fill="none"
      // From 12 o'clock, clockwise, to where this segment starts.
      transform={`rotate(${start * 360 - 90} ${centre} ${centre})`}
      animatedProps={arcProps}
    />
  );
});

export type RecapBoardRingProps = {
  ring: readonly YearBoardRingSegment[];
  size: number;
  /** The top board's share, already formatted: "75%". */
  centre: string;
  /** Sweep in once on arrival; off (Reduce Motion, a screen reader, a capture) it is drawn at once. */
  animate: boolean;
};

export const RecapBoardRing = memo(function RecapBoardRing({ ring, size, centre, animate }: RecapBoardRingProps) {
  const progress = useSharedValue(animate ? 0 : 1);
  useEffect(() => {
    progress.value = animate ? withTiming(1, { duration: STORY_COUNT_UP_MS, easing: Easing.out(Easing.cubic) }) : 1;
  }, [animate, progress]);
  const hole = size * (1 - STROKE_SHARE * 2);
  const fontSize = Math.round(hole * CENTRE_FONT_SHARE);
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="recap-board-ring"
    >
      <Svg width={size} height={size}>
        {ring.map((segment) => (
          <RingSegment key={segment.key} segment={segment} size={size} progress={progress} />
        ))}
      </Svg>
      <View style={styles.centre} pointerEvents="none">
        {/* Sized by the ring, not by the text size: the legend carries the same share at any size. */}
        <Text
          maxFontSizeMultiplier={1}
          emphasized
          numeric
          color={storyColors.label}
          style={{ fontSize, lineHeight: Math.round(fontSize * 1.15) }}
        >
          {centre}
        </Text>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  centre: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});
