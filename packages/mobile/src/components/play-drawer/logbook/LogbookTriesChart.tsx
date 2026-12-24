import { memo } from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useTranslation } from 'react-i18next';
import type { LogbookEntry } from '@boardsesh/board-react';
import { buildTimelineChart, type ClimbTimeline, type TimelineChartColumn } from '@boardsesh/profile-stats';
import { readableTextColor } from '../../grade/grade-chip-colors';
import { Icon } from '../../Icon';
import { Text } from '../../Text';
import { useTheme } from '../../../providers/theme-provider';
import { textFontScale } from '../../../theme/dynamic-type';
import { borderRadius, spacing } from '../../../theme/tokens';

const DOT = 12;
const TICK = 18;
const LEGEND_DOT = 8;
const MARK_GAP = 3;
/** One day's width at the default text size: room for "45°" under a single day. */
const PITCH = 25;
const MAX_MARKS = 5;
const MIN_DAYS = 5;
const MAX_DAYS = 14;
/** Past this the marks stop growing; the labels under them still do. */
const MAX_MARK_SCALE = 1.5;

export type TriesChartLayout = { maxDays: number; pitch: number; markScale: number };

/** Each day is as wide as the angle under it, so larger text means fewer days, never a cut label. */
export function triesChartLayout(windowWidth: number, textScale: number): TriesChartLayout {
  const pitch = PITCH * Math.max(1, textScale);
  const fits = Math.floor((windowWidth - 2 * spacing[4]) / pitch);
  return {
    maxDays: Math.min(MAX_DAYS, Math.max(MIN_DAYS, fits)),
    pitch,
    markScale: Math.min(MAX_MARK_SCALE, Math.max(1, textScale)),
  };
}

function Column({ column, layout }: { column: TimelineChartColumn; layout: TriesChartLayout }) {
  const { brandColors, systemColors } = useTheme();
  const dotSize = DOT * layout.markScale;
  const tickSize = TICK * layout.markScale;
  const dotColor = column.hasNote ? systemColors.label : systemColors.tertiaryLabel;
  return (
    <View style={[styles.column, { width: layout.pitch }]}>
      {column.capped ? (
        <Icon name="plus" size={10 * layout.markScale} maxFontSizeMultiplier={1} color={systemColors.secondaryLabel} />
      ) : null}
      {column.sent ? (
        <View style={[styles.tick, { width: tickSize, height: tickSize, backgroundColor: brandColors.success }]}>
          <Icon
            name="check.small"
            size={10 * layout.markScale}
            maxFontSizeMultiplier={1}
            weight="bold"
            color={readableTextColor(brandColors.success)}
          />
        </View>
      ) : null}
      {Array.from({ length: column.dots }, (_, index) => (
        <View key={index} style={[styles.dot, { width: dotSize, height: dotSize, backgroundColor: dotColor }]} />
      ))}
    </View>
  );
}

/**
 * The project in one look: a column per day, a dot per try, a tick for the day
 * it went, and the angle under each stretch of days. One element for a screen
 * reader; the list below says every day in words.
 */
export const LogbookTriesChart = memo(function LogbookTriesChart({
  timeline,
}: {
  timeline: Pick<ClimbTimeline<LogbookEntry>, 'days'>;
}) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const { width, fontScale } = useWindowDimensions();
  const layout = triesChartLayout(width, textFontScale('caption1', fontScale, Platform.OS));
  const chart = buildTimelineChart(timeline, { maxDays: layout.maxDays, maxMarks: MAX_MARKS });
  if (!chart) {
    return null;
  }
  const { shownDays, totalDays, notedDays } = chart;
  const legendDot = LEGEND_DOT * layout.markScale;
  const newestOnly =
    shownDays < totalDays ? t('mobile.logbook.project.chartNewestDays', { shown: shownDays, total: totalDays }) : null;
  const accessibilityLabel = [
    t('mobile.logbook.project.chartA11y'),
    newestOnly,
    notedDays > 0 ? t('mobile.logbook.project.chartNotedDays', { count: notedDays }) : null,
  ]
    .filter((part) => part !== null)
    .join(', ');

  return (
    <View
      testID="logbook-tries-chart"
      accessible
      accessibilityRole="image"
      accessibilityLabel={accessibilityLabel}
      style={styles.chart}
    >
      <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={styles.drawing}>
        <View style={styles.groups}>
          {chart.groups.map((group) => (
            <View key={group.columns[0].dayKey}>
              <View style={styles.columns}>
                {group.columns.map((column) => (
                  <Column key={column.dayKey} column={column} layout={layout} />
                ))}
              </View>
              <View style={[styles.bracket, { backgroundColor: systemColors.tertiaryLabel }]} />
              <Text emphasized variant="caption1" style={styles.angle}>
                {`${group.angle}°`}
              </Text>
            </View>
          ))}
        </View>
        {newestOnly || notedDays > 0 ? (
          <View style={styles.captions}>
            {newestOnly ? (
              <Text variant="caption1" color={systemColors.secondaryLabel}>
                {newestOnly}
              </Text>
            ) : null}
            {notedDays > 0 ? (
              <View style={styles.legend}>
                <View
                  style={[styles.dot, { width: legendDot, height: legendDot, backgroundColor: systemColors.label }]}
                />
                <Text variant="caption1" color={systemColors.secondaryLabel}>
                  {t('mobile.logbook.project.chartLegend')}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  chart: {
    paddingTop: spacing[4],
  },
  drawing: {
    gap: spacing[2],
  },
  groups: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  columns: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
  column: {
    alignItems: 'center',
    gap: MARK_GAP,
  },
  dot: {
    borderRadius: borderRadius.full,
  },
  tick: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: borderRadius.full,
  },
  bracket: {
    height: 1,
    marginTop: spacing[2],
    marginHorizontal: 3,
  },
  angle: {
    marginTop: 2,
    paddingLeft: 3,
  },
  captions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing[3],
    rowGap: spacing[1],
  },
  legend: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[1],
    marginLeft: 'auto',
  },
});
