import { DEFAULT_GRADE_COLOR, getGradeColor } from '@boardsesh/board-constants/grade-colors';
import { gradeDotStripOf, type GradePyramidRow } from '@boardsesh/profile-stats';
import { memo, useCallback, useMemo, useState } from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { borderRadius, spacing } from '../../theme/tokens';
import { Text } from '../Text';
import { GradeDotPlot } from '../you/GradeDotStrip';
import { barShare } from './bar-scale';
import { mergeGradeRows, modalGrades, type GradeBar } from './modal-grades';
import { ProfileCard } from './ProfileCard';
import { useProfileFormat } from './use-profile-format';

export type GradePyramidCardProps = {
  /** The scope's rows, hardest first, as `ProfileSummary.gradePyramid`. */
  rows: readonly GradePyramidRow[];
  /** Another climber's profile: third-person headline, named. */
  perspective: 'self' | 'other';
  /** The climber's first name, for the third-person headline. */
  name?: string;
  onSeeAll?: () => void;
};

const BAR_HEIGHT = 14;
// The rarest grade still shows a bar, not a dot.
const BAR_MIN_SHARE = 0.08;
// "V10" fits in 40pt at the default size. The column grows to the widest label, never cuts a grade.
const GRADE_COLUMN_MIN = 40;
const COUNT_COLUMN_MIN = 28;

/**
 * Sends per grade for the scope, a centred bar per grade, or under 12 sends Progress's dot strip
 * (one dot per send), which says more than a chart of mostly empty track. The headline says where
 * the volume sits (the one or two grades with the most sends), not where the ceiling is; the
 * hardest grade is in the sub-line as a fact about the scope.
 */
export const GradePyramidCard = memo(function GradePyramidCard({
  rows,
  perspective,
  name,
  onSeeAll,
}: GradePyramidCardProps) {
  const { t, grade } = useProfileFormat();
  const bars = useMemo(() => mergeGradeRows(rows, (row) => grade(row) ?? ''), [rows, grade]);
  const modal = useMemo(() => modalGrades(bars), [bars]);
  // The bars run hardest first; the strip reads easiest first, as on Progress.
  const strip = useMemo(
    () => gradeDotStripOf([...bars].reverse().map((bar) => ({ grade: bar.label, count: bar.sends }))),
    [bars],
  );
  if (!modal) {
    return null;
  }
  const [first, second] = modal.rows;
  const gradeNames = { first: first.label, second: second ? second.label : '' };
  const headline = (() => {
    if (perspective === 'other') {
      return second
        ? t('mobile.profileSummary.grades.headlineOtherTwo', { ...gradeNames, name })
        : t('mobile.profileSummary.grades.headlineOtherOne', { grade: gradeNames.first, name });
    }
    return second
      ? t('mobile.profileSummary.grades.headlineTwo', gradeNames)
      : t('mobile.profileSummary.grades.headlineOne', { grade: gradeNames.first });
  })();
  const counts = modal.rows
    .map((row) => t('mobile.profileSummary.grades.at', { count: row.sends, grade: row.label }))
    .join(', ');
  const hardestIsModal = modal.rows.includes(modal.hardest);
  const subline = hardestIsModal
    ? t('mobile.profileSummary.grades.sublineFlat', { counts })
    : t('mobile.profileSummary.grades.subline', { counts, hardest: modal.hardest.label });

  return (
    <ProfileCard
      title={t('mobile.profileSummary.grades.title')}
      action={onSeeAll ? { label: t('mobile.profileSummary.seeAll'), onPress: onSeeAll } : undefined}
      headline={headline}
      subline={subline}
      summaryAccessibilityLabel={`${headline}. ${subline}`}
    >
      {strip ? (
        <View
          testID="profile-grade-dots"
          accessible
          accessibilityRole="image"
          accessibilityLabel={strip.columns
            .map((column) => t('mobile.profileSummary.grades.rowA11y', { grade: column.grade, count: column.count }))
            .join(', ')}
        >
          <GradeDotPlot columns={strip.columns} />
        </View>
      ) : (
        <GradeBars bars={bars} />
      )}
    </ProfileCard>
  );
});

/** A centred bar per grade, hardest first, its count at the trailing edge. */
function GradeBars({ bars }: { bars: readonly GradeBar[] }) {
  const { t } = useProfileFormat();
  const maxSends = bars.reduce((max, bar) => Math.max(max, bar.sends), 0);
  const { columnWidth, onLabelLayout } = useSharedColumnWidth(bars);
  return (
    <View style={styles.chart}>
      {bars.map((row) => {
        const gradeLabel = row.label;
        const fill = getGradeColor(gradeLabel) ?? DEFAULT_GRADE_COLOR;
        return (
          <View
            key={row.label}
            style={styles.row}
            accessible
            accessibilityLabel={t('mobile.profileSummary.grades.rowA11y', { grade: gradeLabel, count: row.sends })}
          >
            <View style={[styles.grade, { minWidth: columnWidth }]}>
              <Text variant="subheadline" emphasized onLayout={(event) => onLabelLayout(gradeLabel, event)}>
                {gradeLabel}
              </Text>
            </View>
            <View style={styles.track}>
              <View
                style={[
                  styles.bar,
                  { width: `${barShare(row.sends, maxSends, BAR_MIN_SHARE) * 100}%`, backgroundColor: fill },
                ]}
              />
            </View>
            <Text variant="subheadline" tone="secondary" numeric style={styles.count}>
              {row.sends}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

/**
 * One width for every row's grade label, the widest label's, so the bars share one centre line at
 * every text size and grade format. Each label reports its own width; the column takes the largest.
 */
function useSharedColumnWidth(bars: readonly { label: string }[]) {
  const [widths, setWidths] = useState<Readonly<Record<string, number>>>({});
  const onLabelLayout = useCallback((label: string, event: LayoutChangeEvent) => {
    const width = Math.ceil(event.nativeEvent.layout.width);
    setWidths((current) => (current[label] === width ? current : { ...current, [label]: width }));
  }, []);
  const columnWidth = bars.reduce((widest, bar) => Math.max(widest, widths[bar.label] ?? 0), GRADE_COLUMN_MIN);
  return { columnWidth, onLabelLayout };
}

const styles = StyleSheet.create({
  chart: { marginTop: spacing[4], gap: spacing[1] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 24 },
  grade: { flexShrink: 0, alignItems: 'flex-start' },
  track: { flex: 1, alignItems: 'center' },
  bar: { height: BAR_HEIGHT, borderRadius: borderRadius.sm },
  count: { minWidth: COUNT_COLUMN_MIN, flexShrink: 0, textAlign: 'right' },
});
