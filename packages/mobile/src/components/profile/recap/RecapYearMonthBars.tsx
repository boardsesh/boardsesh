import { memo, useEffect } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import { springs } from '../../../theme/animations';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { barShare } from '../bar-scale';
import type { yearMonthMarks } from './year-recap-page-text';

// The year's twelve months as bars, for the "Month by month" page and the closing card. A month
// still to come is a low dashed outline, never a zero; the run of them carries one "Not yet" in
// the room above the outlines when it is wide enough to say so, so no line runs through the words.
// The bars are a picture: VoiceOver reads the page's sentence instead.

type MonthMark = ReturnType<typeof yearMonthMarks>[number];

const BAR_MIN_SHARE = 0.04;
const BAR_STAGGER_MS = 40;
const COLUMN_GAP = spacing[1];
// The count over a bar and the letter under it are chart labels: they grow a little, then stop,
// so twelve of them still fit across a phone.
const COUNT_SCALE_CAP = 1.3;
const LETTER_SCALE_CAP = 1.5;
const COUNT_LINE = 16;
const LETTER_LINE = 14;
// Narrower than this and a three-digit count would not fit over its bar.
const COUNT_MIN_COLUMN = 22;
// "Not yet" needs about this much room; a single month to come shows its outline alone.
const NOT_YET_MIN_WIDTH = 52;
// A month to come is an outline this share of the bar height: there, but quieter than any month
// that happened.
const UPCOMING_SHARE = 0.2;
const UPCOMING_MIN_HEIGHT = 16;

function upcomingHeight(barHeight: number): number {
  return Math.min(barHeight, Math.max(UPCOMING_MIN_HEIGHT, Math.round(barHeight * UPCOMING_SHARE)));
}

/** The busiest month in the accent, a month with sends in the fill, an empty one as a quiet stub. */
function barColor(sends: number, busiest: boolean): string {
  if (busiest) {
    return storyColors.accent;
  }
  return sends > 0 ? storyColors.fill : storyColors.quiet;
}

const MonthColumn = memo(function MonthColumn({
  mark,
  share,
  busiest,
  barHeight,
  countHeight,
  letterHeight,
  showCount,
  index,
  animate,
}: {
  mark: MonthMark;
  share: number;
  busiest: boolean;
  barHeight: number;
  countHeight: number;
  letterHeight: number;
  showCount: boolean;
  index: number;
  animate: boolean;
}) {
  const grow = useSharedValue(animate ? 0 : 1);
  useEffect(() => {
    grow.value = animate ? withDelay(index * BAR_STAGGER_MS, withSpring(1, springs.gentle)) : 1;
  }, [animate, index, grow]);
  const growStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: grow.value }] }));
  return (
    <View style={styles.column}>
      {countHeight > 0 ? (
        <View style={{ height: countHeight, justifyContent: 'flex-end' }}>
          {/* No "0" over an empty month: a quiet year should not read as a row of zeros. */}
          {showCount && !mark.upcoming && mark.sends > 0 ? (
            <Text
              variant="caption1"
              emphasized
              numeric
              numberOfLines={1}
              maxFontSizeMultiplier={COUNT_SCALE_CAP}
              color={storyColors.label}
              style={styles.centred}
            >
              {mark.count}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={[styles.barSlot, { height: barHeight }]}>
        {mark.upcoming ? (
          <View style={[styles.bar, styles.upcoming, { height: upcomingHeight(barHeight) }]} />
        ) : (
          <Animated.View
            style={[
              styles.bar,
              styles.growFromBottom,
              { height: Math.max(3, share * barHeight), backgroundColor: barColor(mark.sends, busiest) },
              growStyle,
            ]}
          />
        )}
      </View>
      <View style={{ height: letterHeight, justifyContent: 'flex-end' }}>
        <Text
          variant="caption2"
          numberOfLines={1}
          maxFontSizeMultiplier={LETTER_SCALE_CAP}
          color={mark.upcoming ? storyColors.tertiaryLabel : storyColors.secondaryLabel}
          style={styles.centred}
        >
          {mark.letter}
        </Text>
      </View>
    </View>
  );
});

export type RecapYearMonthBarsProps = {
  months: readonly MonthMark[];
  width: number;
  height: number;
  /** Counts over the bars; off in the closing card, where the card's own numbers lead. */
  counts: boolean;
  /** "Not yet", over the months still to come. */
  notYet: string;
  animate: boolean;
};

export const RecapYearMonthBars = memo(function RecapYearMonthBars({
  months,
  width,
  height,
  counts,
  notYet,
  animate,
}: RecapYearMonthBarsProps) {
  const { fontScale } = useWindowDimensions();
  const column = (width - COLUMN_GAP * (months.length - 1)) / months.length;
  const showCount = counts && column >= COUNT_MIN_COLUMN;
  const countHeight = showCount ? Math.ceil(COUNT_LINE * Math.min(fontScale, COUNT_SCALE_CAP)) + spacing[1] : 0;
  const letterHeight = Math.ceil(LETTER_LINE * Math.min(fontScale, LETTER_SCALE_CAP)) + spacing[1];
  const barHeight = Math.floor(height - countHeight - letterHeight - spacing[1] * 2);
  if (column <= 0 || barHeight < 24) {
    return null;
  }
  const most = months.reduce((max, mark) => Math.max(max, mark.upcoming ? 0 : mark.sends), 0);
  const firstUpcoming = months.findIndex((mark) => mark.upcoming);
  const upcomingCount = firstUpcoming === -1 ? 0 : months.length - firstUpcoming;
  const upcomingWidth = upcomingCount * column + (upcomingCount - 1) * COLUMN_GAP;
  return (
    <View style={{ width }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.row}>
        {months.map((mark, index) => (
          <MonthColumn
            key={mark.key}
            mark={mark}
            share={barShare(mark.sends, most, BAR_MIN_SHARE)}
            busiest={!mark.upcoming && mark.sends > 0 && mark.sends === most}
            barHeight={barHeight}
            countHeight={countHeight}
            letterHeight={letterHeight}
            showCount={showCount}
            index={index}
            animate={animate}
          />
        ))}
      </View>
      {upcomingCount > 0 && upcomingWidth >= NOT_YET_MIN_WIDTH ? (
        <View
          pointerEvents="none"
          style={[
            styles.notYet,
            {
              left: firstUpcoming * (column + COLUMN_GAP),
              width: upcomingWidth,
              top: countHeight + spacing[1],
              height: barHeight - upcomingHeight(barHeight) - spacing[2],
            },
          ]}
        >
          <Text
            variant="footnote"
            numberOfLines={2}
            maxFontSizeMultiplier={COUNT_SCALE_CAP}
            color={storyColors.tertiaryLabel}
            style={styles.centred}
          >
            {notYet}
          </Text>
        </View>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'flex-end', gap: COLUMN_GAP },
  column: { flex: 1, alignItems: 'stretch', gap: spacing[1] },
  centred: { textAlign: 'center' },
  barSlot: { justifyContent: 'flex-end' },
  bar: { alignSelf: 'stretch', borderRadius: borderRadius.sm, borderCurve: 'continuous' },
  growFromBottom: { transformOrigin: 'bottom' },
  upcoming: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: storyColors.quiet },
  notYet: { position: 'absolute', alignItems: 'center', justifyContent: 'flex-end', paddingHorizontal: spacing[1] },
});
