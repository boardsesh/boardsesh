import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { memo } from 'react';
import { Platform, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { BenchmarkGradeItem } from '../../../lib/profile-benchmarks/benchmark-model';
import { useTheme } from '../../../providers/theme-provider';
import { textFontScale } from '../../../theme/dynamic-type';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Icon } from '../../Icon';
import { PressableSurface } from '../../PressableSurface';
import { Text } from '../../Text';
import { heroStatsStack } from '../hero-layout';
import { useProfileFormat } from '../use-profile-format';
import { useSharedColumnWidth } from '../use-shared-column-width';

export type BenchmarkGradeListProps = {
  /** Easiest first. */
  rows: readonly BenchmarkGradeItem[];
  /**
   * Opens a grade's benchmarks still to send. Given only on the climber's own Profile, and a
   * complete grade stays a plain row: there is nothing left to send there.
   */
  onSelectRow?: (row: BenchmarkGradeItem) => void;
};

const BAR_HEIGHT = 10;
// "V10" fits in 40pt at the default size. The column grows to the widest label, never cuts a grade.
const GRADE_COLUMN_MIN = 40;
// "23/31" at the default size; it grows the same way.
const COUNT_COLUMN_MIN = 44;
const CHECK_SIZE = 18;
// Icon's own cap: the check stops growing at 1.5 times, as every Icon does by default.
const CHECK_MAX_SCALE = 1.5;

/**
 * Done out of total per grade: the grade in its own column that grows to the widest label, a bar of
 * the share done, the count as numbers, and a check on a grade that is complete. The bar's colour is
 * the grade's and only repeats what the count says; the check says "complete" without it. At large
 * text sizes the bar drops under the grade and count. With `onSelectRow`, an unfinished grade is a
 * button that opens its unsent benchmarks.
 */
export const BenchmarkGradeList = memo(function BenchmarkGradeList({ rows, onSelectRow }: BenchmarkGradeListProps) {
  const { t } = useProfileFormat();
  const { systemColors } = useTheme();
  const { fontScale } = useWindowDimensions();
  const stacked = heroStatsStack(fontScale);
  const labelColumn = useSharedColumnWidth(rows, GRADE_COLUMN_MIN);
  const countColumn = useSharedColumnWidth(rows, COUNT_COLUMN_MIN);
  // The check grows with the count beside it, so its slot does too: an empty slot on an unfinished
  // grade keeps every count lined up, and a grown check never runs into its count.
  const checkWidth = CHECK_SIZE * Math.min(textFontScale('subheadline', fontScale, Platform.OS), CHECK_MAX_SCALE);
  return (
    <View style={styles.list}>
      {rows.map((row) => {
        const fill = getGradeColor(row.label) ?? DEFAULT_GRADE_COLOR;
        const counts = { grade: row.label, done: row.done, total: row.total };
        const label = row.complete
          ? t('mobile.profileSummary.benchmarks.rowA11yComplete', counts)
          : t('mobile.profileSummary.benchmarks.rowA11y', counts);
        const grade = (
          <View style={[styles.grade, stacked ? null : { minWidth: labelColumn.width }]}>
            <Text variant="subheadline" emphasized onLayout={(event) => labelColumn.onLayout(row.label, event)}>
              {row.label}
            </Text>
          </View>
        );
        const track = (
          <View
            style={[
              styles.track,
              stacked ? styles.trackStacked : styles.trackInline,
              { backgroundColor: systemColors.tertiaryFill },
            ]}
          >
            <View
              style={[
                styles.fill,
                { width: `${row.total > 0 ? (row.done / row.total) * 100 : 0}%`, backgroundColor: fill },
              ]}
            />
          </View>
        );
        const count = (
          <View style={[styles.countColumn, stacked ? null : { minWidth: countColumn.width }]}>
            <View style={styles.counts} onLayout={(event) => countColumn.onLayout(row.label, event)}>
              <Text variant="subheadline" tone="secondary" numeric>
                {t('mobile.profileSummary.benchmarks.fraction', { done: row.done, total: row.total })}
              </Text>
              <View style={[styles.check, { width: checkWidth }]}>
                {row.complete ? (
                  <Icon name="tick.fill" size={CHECK_SIZE} color={systemColors.label} textVariant="subheadline" />
                ) : null}
              </View>
            </View>
          </View>
        );
        const content = stacked ? (
          <>
            <View style={styles.headRow}>
              {grade}
              {count}
            </View>
            {track}
          </>
        ) : (
          <>
            {grade}
            {track}
            {count}
          </>
        );
        const rowStyle = stacked ? styles.stackedRow : styles.row;
        const testID = `profile-benchmark-row-${row.difficulty}`;
        if (onSelectRow && !row.complete) {
          return (
            <PressableSurface
              key={row.difficulty}
              feedback="opacity"
              style={rowStyle}
              onPress={() => onSelectRow(row)}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityHint={t('mobile.profileSummary.benchmarks.rowHint')}
              testID={testID}
            >
              {content}
            </PressableSurface>
          );
        }
        return (
          <View key={row.difficulty} style={rowStyle} accessible accessibilityLabel={label} testID={testID}>
            {content}
          </View>
        );
      })}
    </View>
  );
});

const styles = StyleSheet.create({
  list: { marginTop: spacing[4], gap: spacing[1] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 28 },
  stackedRow: { gap: spacing[1], paddingVertical: spacing[1] },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  grade: { flexShrink: 0, alignItems: 'flex-start' },
  track: { height: BAR_HEIGHT, borderRadius: borderRadius.sm, overflow: 'hidden' },
  trackInline: { flex: 1 },
  trackStacked: { alignSelf: 'stretch' },
  fill: { height: BAR_HEIGHT },
  countColumn: { flexDirection: 'row', justifyContent: 'flex-end', flexShrink: 0 },
  counts: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  check: { alignItems: 'center' },
});
