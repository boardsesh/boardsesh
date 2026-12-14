import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { memo, useCallback, useState } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { barShare } from './bar-scale';
import { heroStatsStack } from './hero-layout';
import type { GradeBar } from './modal-grades';
import { useProfileFormat } from './use-profile-format';

export type GradePyramidProps = {
  /** One bar per grade label, hardest first (`useGradeBars`). */
  bars: readonly GradeBar[];
  /**
   * The Grades screen: split each bar into sends (solid) and flashes (outlined), print the flash
   * count and stack a row's columns at large text. The Profile card leaves it off.
   */
  showFlashes?: boolean;
};

const BAR_HEIGHT = 14;
const OUTLINE = 2;
// The rarest grade still shows a bar, not a dot.
const BAR_MIN_SHARE = 0.08;
// "V10" fits in 40pt at the default size. The column grows to the widest label, never cuts a grade.
const GRADE_COLUMN_MIN = 40;
const COUNT_COLUMN_MIN = 28;

/**
 * Sends per grade, a centred bar per grade. The grade is real text in its own column that grows to
 * the widest label, so it is never cut. Colour only ever repeats what the label and the count say.
 */
export const GradePyramid = memo(function GradePyramid({ bars, showFlashes = false }: GradePyramidProps) {
  const { t, count } = useProfileFormat();
  // Read on every render: a hook behind `showFlashes &&` changes the hook order when the prop flips.
  const { fontScale } = useWindowDimensions();
  const stacked = showFlashes && heroStatsStack(fontScale);
  const labelColumn = useSharedWidth(bars, GRADE_COLUMN_MIN);
  // The counts get one column too: a row that also prints its flashes must not get a shorter track.
  const countColumn = useSharedWidth(bars, COUNT_COLUMN_MIN);
  const maxSends = bars.reduce((max, bar) => Math.max(max, bar.sends), 0);
  return (
    <View style={styles.chart}>
      {bars.map((row) => {
        const fill = getGradeColor(row.label) ?? DEFAULT_GRADE_COLOR;
        const flashes = showFlashes ? row.flashes : 0;
        const share = barShare(row.sends, maxSends, BAR_MIN_SHARE);
        const label =
          flashes > 0
            ? t('mobile.profileSummary.grades.rowA11yFlashes', {
                grade: row.label,
                sends: count('sends', row.sends),
                flashes: count('flashes', flashes),
              })
            : t('mobile.profileSummary.grades.rowA11y', { grade: row.label, count: row.sends });
        const gradeText = (
          <View style={[styles.grade, stacked ? null : { minWidth: labelColumn.width }]}>
            <Text variant="subheadline" emphasized onLayout={(event) => labelColumn.onLayout(row.label, event)}>
              {row.label}
            </Text>
          </View>
        );
        const track = (
          <View style={styles.track}>
            <View style={[styles.bar, { width: `${share * 100}%` }]}>
              <View style={{ flex: Math.max(row.sends - flashes, 0), backgroundColor: fill }} />
              {flashes > 0 ? <View style={[styles.flash, { flex: flashes, borderColor: fill }]} /> : null}
            </View>
          </View>
        );
        const counts = (
          <View style={[styles.countColumn, stacked ? null : { minWidth: countColumn.width }]}>
            <View style={styles.counts} onLayout={(event) => countColumn.onLayout(row.label, event)}>
              <Text variant="subheadline" tone="secondary" numeric style={styles.count}>
                {row.sends}
              </Text>
              {flashes > 0 ? (
                <View style={styles.flashCount}>
                  <View style={[styles.flashKey, { borderColor: fill }]} />
                  <Text variant="subheadline" tone="secondary" numeric>
                    {flashes}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
        );
        return (
          <View key={row.label} style={stacked ? styles.stackedRow : styles.row} accessible accessibilityLabel={label}>
            {stacked ? (
              <>
                <View style={styles.headRow}>
                  {gradeText}
                  {counts}
                </View>
                {track}
              </>
            ) : (
              <>
                {gradeText}
                {track}
                {counts}
              </>
            )}
          </View>
        );
      })}
    </View>
  );
});

/**
 * One width for a column across every row, the widest cell's, so every bar gets the same track and
 * the bars share one centre line at every text size and grade format. Each cell reports its own
 * natural width (measure content without the min width applied); the column takes the largest.
 */
function useSharedWidth(bars: readonly { label: string }[], min: number) {
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});
  const onLayout = useCallback((label: string, event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width);
    setWidths((current) => (current[label] === width ? current : { ...current, [label]: width }));
  }, []);
  const width = bars.reduce((widest, bar) => Math.max(widest, widths[bar.label] ?? 0), min);
  return { width, onLayout };
}

const styles = StyleSheet.create({
  chart: { marginTop: spacing[4], gap: spacing[1] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 24 },
  stackedRow: { gap: spacing[1], paddingVertical: spacing[1] },
  headRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  grade: { flexShrink: 0, alignItems: 'flex-start' },
  track: { flex: 1, alignItems: 'center', alignSelf: 'stretch', justifyContent: 'center' },
  bar: { height: BAR_HEIGHT, borderRadius: borderRadius.sm, flexDirection: 'row', overflow: 'hidden' },
  flash: { borderWidth: OUTLINE, borderRadius: borderRadius.sm },
  countColumn: { flexDirection: 'row', justifyContent: 'flex-end', flexShrink: 0 },
  counts: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  count: { minWidth: COUNT_COLUMN_MIN, textAlign: 'right' },
  flashCount: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  flashKey: { width: 10, height: 10, borderWidth: OUTLINE, borderRadius: 2 },
});
