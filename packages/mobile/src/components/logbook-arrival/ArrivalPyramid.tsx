import { memo, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import Animated, { useAnimatedStyle, useSharedValue, withDelay, withSpring } from 'react-native-reanimated';
import type { PyramidBar } from '../../lib/logbook-import/arrival-grades';
import type { ArrivalPyramidPage } from '../../lib/logbook-import/arrival-replay-model';
import { useTheme } from '../../providers/theme-provider';
import { springs } from '../../theme/animations';
import { spacing } from '../../theme/tokens';
import { Text } from '../Text';

const BAR_HEIGHT = 36;
/** Each bar starts growing this long after the one above it. */
const BAR_STAGGER_MS = 40;
/** The grade column fits "V10–V12" whole: a V-grade is never cut. */
const GRADE_COLUMN = 76;

const PyramidRow = memo(function PyramidRow({
  bar,
  share,
  index,
  animate,
}: {
  bar: PyramidBar;
  /** This bar's length as a share of the longest, 0 to 1. */
  share: number;
  index: number;
  animate: boolean;
}) {
  const { systemColors } = useTheme();
  const grow = useSharedValue(animate ? 0 : 1);
  useEffect(() => {
    grow.value = animate ? withDelay(index * BAR_STAGGER_MS, withSpring(1, springs.gentle)) : 1;
  }, [animate, index, grow]);
  const barStyle = useAnimatedStyle(() => ({ transform: [{ scaleX: grow.value }] }));
  return (
    <View style={styles.row} accessible accessibilityLabel={`${bar.label}: ${bar.count}`}>
      <Text variant="headline" numeric style={styles.gradeColumn}>
        {bar.label}
      </Text>
      <View style={styles.track}>
        <Animated.View
          style={[
            styles.bar,
            { width: `${Math.max(share, 0.04) * 100}%`, backgroundColor: bar.color ?? systemColors.tertiaryLabel },
            barStyle,
          ]}
        />
      </View>
      <Text variant="subheadline" numeric color={systemColors.secondaryLabel} style={styles.countColumn}>
        {bar.count}
      </Text>
    </View>
  );
});

/** Page 3: sends by grade, hardest on top, at most eight bars. */
export const PyramidPage = memo(function PyramidPage({
  page,
  animate,
}: {
  page: ArrivalPyramidPage;
  animate: boolean;
}) {
  const { t } = useTranslation('you');
  const { systemColors } = useTheme();
  const longest = Math.max(1, ...page.bars.map((bar) => bar.count));
  const [easier, harder] = page.peak;
  // The Profile's Grades card says the same thing, in the same words.
  const note =
    easier && harder
      ? t('mobile.profileSummary.grades.headlineTwo', { first: easier, second: harder })
      : t('mobile.profileSummary.grades.headlineOne', { grade: easier ?? '' });
  return (
    <View>
      <Text variant="title1" style={styles.title}>
        {t('mobile.logbookArrival.replay.pyramidTitle')}
      </Text>
      <Text variant="body" color={systemColors.secondaryLabel}>
        {t('mobile.logbookArrival.replay.pyramidSubtitle', { count: page.total })}
      </Text>
      <View style={styles.bars}>
        {page.bars.map((bar, index) => (
          <PyramidRow key={bar.label} bar={bar} share={bar.count / longest} index={index} animate={animate} />
        ))}
      </View>
      {easier ? (
        <Text variant="callout" color={systemColors.secondaryLabel} style={styles.note}>
          {note}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  title: { marginTop: spacing[5] },
  bars: { marginTop: spacing[6], gap: spacing[4] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  gradeColumn: { minWidth: GRADE_COLUMN },
  track: { flex: 1, height: BAR_HEIGHT, justifyContent: 'center' },
  bar: { height: BAR_HEIGHT, borderRadius: 10, borderCurve: 'continuous', transformOrigin: 'left' },
  countColumn: { minWidth: 32, textAlign: 'right' },
  note: { marginTop: spacing[6] },
});
