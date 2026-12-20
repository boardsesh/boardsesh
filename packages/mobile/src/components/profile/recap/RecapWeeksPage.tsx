import type { RecapPage } from '@boardsesh/profile-stats';
import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import { springs } from '../../../theme/animations';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, storyPageStyles, useStorySlot } from '../../story-player/StoryPageLayout';
import { barShare } from '../bar-scale';
import { weeksPageText, type RecapFormat } from './recap-page-text';

type PageOf<Kind extends RecapPage['kind']> = Extract<RecapPage, { kind: Kind }>;
type WeekBar = ReturnType<typeof weeksPageText>['weeks'][number];

const BAR_MAX = 240;
const BAR_MIN = 48;
const BAR_MIN_SHARE = 0.04;
/** Each bar starts growing this long after the one before it. */
const BAR_STAGGER_MS = 50;
// The count above a bar and the date under it, at the default text size; they grow with it.
const LABEL_ROOM = 76;

/** The busiest week in the accent, a week with sends in the fill, an empty week as a quiet stub. */
function barColor(sends: number, busiest: boolean): string {
  if (busiest) {
    return storyColors.accent;
  }
  return sends > 0 ? storyColors.fill : storyColors.quiet;
}

/** One week: its count, its bar, its first day. A week still to come is a faint outline marked "not yet". */
const WeekColumn = memo(function WeekColumn({
  week,
  share,
  busiest,
  barHeight,
  index,
  animate,
}: {
  week: WeekBar;
  share: number;
  busiest: boolean;
  barHeight: number;
  index: number;
  animate: boolean;
}) {
  const grow = useSharedValue(animate ? 0 : 1);
  useEffect(() => {
    grow.value = animate ? withDelay(index * BAR_STAGGER_MS, withSpring(1, springs.gentle)) : 1;
  }, [animate, index, grow]);
  const growStyle = useAnimatedStyle(() => ({ transform: [{ scaleY: grow.value }] }));
  return (
    <View style={styles.week}>
      <Text
        variant={week.upcoming ? 'footnote' : 'title3'}
        emphasized={!week.upcoming}
        numeric={!week.upcoming}
        color={week.upcoming ? storyColors.tertiaryLabel : storyColors.label}
        numberOfLines={2}
        style={styles.count}
      >
        {week.count}
      </Text>
      <View style={[styles.barSlot, { height: barHeight }]}>
        {week.upcoming ? (
          <View style={[styles.bar, styles.upcoming, { height: barHeight }]} />
        ) : (
          <Animated.View
            style={[
              styles.bar,
              styles.growFromBottom,
              {
                height: Math.max(4, share * barHeight),
                backgroundColor: barColor(week.sends, busiest),
              },
              growStyle,
            ]}
          />
        )}
      </View>
      <Text variant="footnote" color={storyColors.secondaryLabel} numberOfLines={2} style={styles.date}>
        {week.label}
      </Text>
    </View>
  );
});

/** Volume: every week of the month as a bar across the page, the busiest day under them. */
export const RecapWeeksPage = memo(function RecapWeeksPage({
  page,
  format,
  animate,
}: {
  page: PageOf<'weeks'>;
  format: RecapFormat;
  animate: boolean;
}) {
  const text = weeksPageText(page, format);
  const [slot, onLayout] = useStorySlot();
  const most = text.weeks.reduce((max, week) => Math.max(max, week.upcoming ? 0 : week.sends), 0);
  const barHeight = Math.max(BAR_MIN, Math.min(BAR_MAX, slot.height - LABEL_ROOM));
  return (
    <StoryPageLayout
      heading={
        <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
          {text.eyebrow}
        </Text>
      }
      caption={
        text.busiest ? (
          <Text variant="title3" color={storyColors.label}>
            {text.busiest}
          </Text>
        ) : null
      }
    >
      <View style={storyPageStyles.slot} onLayout={onLayout}>
        {slot.height > 0 ? (
          <View style={styles.weeks}>
            {text.weeks.map((week, index) => (
              <WeekColumn
                key={week.key}
                week={week}
                share={barShare(week.sends, most, BAR_MIN_SHARE)}
                busiest={!week.upcoming && week.sends > 0 && week.sends === most}
                barHeight={barHeight}
                index={index}
                animate={animate}
              />
            ))}
          </View>
        ) : null}
      </View>
    </StoryPageLayout>
  );
});

const styles = StyleSheet.create({
  weeks: { flexDirection: 'row', alignItems: 'flex-end', alignSelf: 'stretch', gap: spacing[2] },
  week: { flex: 1, alignItems: 'center', gap: spacing[2] },
  count: { textAlign: 'center' },
  barSlot: { alignSelf: 'stretch', justifyContent: 'flex-end' },
  bar: { alignSelf: 'stretch', borderRadius: borderRadius.md, borderCurve: 'continuous' },
  growFromBottom: { transformOrigin: 'bottom' },
  upcoming: { borderWidth: 1.5, borderStyle: 'dashed', borderColor: storyColors.quiet },
  date: { textAlign: 'center' },
});
