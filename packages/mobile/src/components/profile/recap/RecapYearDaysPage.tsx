import type { YearRecapDays, YearRecapPage } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getCachedDateTimeFormat } from '../../../lib/intl-formatter-cache';
import { spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import { StoryPageLayout, storyPageStyles, useStorySlot } from '../../story-player/StoryPageLayout';
import { firstWeekdayOfLanguage, monthWeeks } from '../calendar-grid';
import { monthStartUtc } from '../scope-label';
import type { RecapFormat } from './recap-page-text';
import { yearDaysPageText } from './year-recap-page-text';

type YearPageOf<Kind extends YearRecapPage['kind']> = Extract<YearRecapPage, { kind: Kind }>;

// The year as twelve small month calendars, as the monthly recap draws one: a climbed day is a
// filled dot, a rest day an empty ring, a day still to come a faint point, so the shape says it
// and not only the colour. The arrangement (3 × 4, 4 × 3, 2 × 6, 6 × 2) is the one that gives
// the largest dots in the room the words leave, so it holds from the default text size to XXXL.
// A 53-week grid was tried first: on a 393 pt phone it is a thin column of 7 pt dots with no month
// names to find a day by, and at XXXL a strip of 6 pt dots. The months read at both sizes.

const CELL_MAX = 18;
const CELL_MIN = 5;
const DOT_GAP_SHARE = 0.25;
const MONTH_GAP_ACROSS = spacing[4];
const MONTH_GAP_DOWN = spacing[3];
// The month's name over its grid, at the default size; it grows with the text, a little.
const LABEL_LINE = 16;
const LABEL_SCALE_CAP = 1.4;
const ARRANGEMENTS = [
  { columns: 3, rows: 4 },
  { columns: 4, rows: 3 },
  { columns: 2, rows: 6 },
  { columns: 6, rows: 2 },
] as const;

export type YearCalendarLayout = { columns: number; rows: number; cell: number; gap: number };

/** The arrangement and dot size that fill `width` × `height` best; null when the dots would be too small. */
export function yearCalendarLayout(width: number, height: number, labelHeight: number): YearCalendarLayout | null {
  let best: YearCalendarLayout | null = null;
  for (const { columns, rows } of ARRANGEMENTS) {
    const monthWidth = (width - (columns - 1) * MONTH_GAP_ACROSS) / columns;
    const monthHeight = (height - (rows - 1) * MONTH_GAP_DOWN) / rows - labelHeight;
    const across = monthWidth / (7 + 6 * DOT_GAP_SHARE);
    const down = monthHeight / (6 + 5 * DOT_GAP_SHARE);
    const cell = Math.floor(Math.min(CELL_MAX, across, down));
    if (cell >= CELL_MIN && (best === null || cell > best.cell)) {
      best = { columns, rows, cell, gap: Math.max(1, Math.round(cell * DOT_GAP_SHARE)) };
    }
  }
  return best;
}

function dotLook(climbed: boolean, ahead: boolean) {
  if (climbed) {
    return styles.climbed;
  }
  return ahead ? styles.ahead : styles.rest;
}

const MiniMonth = memo(function MiniMonth({
  month,
  label,
  climbed,
  today,
  firstWeekday,
  layout,
  labelHeight,
}: {
  month: string;
  label: string;
  climbed: ReadonlySet<string>;
  today: string | null;
  firstWeekday: number;
  layout: YearCalendarLayout;
  labelHeight: number;
}) {
  const [year, monthNumber] = month.split('-').map(Number);
  const weeks = monthWeeks(year, monthNumber - 1, firstWeekday);
  const { cell, gap } = layout;
  const shape = { width: cell, height: cell, borderRadius: cell / 2 };
  // Six rows always, so the months line up across a row of the arrangement.
  const gridHeight = 6 * cell + 5 * gap;
  return (
    <View>
      <View style={{ height: labelHeight, justifyContent: 'flex-end' }}>
        <Text
          variant="caption1"
          emphasized
          numberOfLines={1}
          maxFontSizeMultiplier={LABEL_SCALE_CAP}
          color={storyColors.secondaryLabel}
        >
          {label}
        </Text>
      </View>
      <View style={{ height: gridHeight, gap, marginTop: spacing[1] }}>
        {weeks.map((week) => (
          <View key={week[0].key} style={[styles.row, { gap }]}>
            {week.map(({ key, day }) => {
              if (day === null) {
                return <View key={key} style={shape} />;
              }
              const date = `${month}-${String(day).padStart(2, '0')}`;
              const ahead = today !== null && date > today;
              return <View key={key} style={[shape, dotLook(climbed.has(date), ahead)]} />;
            })}
          </View>
        ))}
      </View>
    </View>
  );
});

function YearCalendar({
  days,
  language,
  width,
  height,
}: {
  days: YearRecapDays;
  language: string;
  width: number;
  height: number;
}) {
  const labelHeight = Math.ceil(LABEL_LINE * LABEL_SCALE_CAP);
  const layout = yearCalendarLayout(width, height, labelHeight + spacing[1]);
  if (!layout) {
    return null;
  }
  const firstWeekday = firstWeekdayOfLanguage(language);
  const climbed = new Set(days.climbedDates);
  const yearKey = String(days.year).padStart(4, '0');
  const monthName = getCachedDateTimeFormat(language, { month: 'short', timeZone: 'UTC' });
  const months = Array.from({ length: 12 }, (_, index) => `${yearKey}-${String(index + 1).padStart(2, '0')}`);
  const rows = Array.from({ length: layout.rows }, (_, row) =>
    months.slice(row * layout.columns, (row + 1) * layout.columns),
  );
  return (
    <View style={{ gap: MONTH_GAP_DOWN }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {rows.map((row) => (
        <View key={row[0]} style={[styles.row, { gap: MONTH_GAP_ACROSS }]}>
          {row.map((month) => (
            <MiniMonth
              key={month}
              month={month}
              label={monthName.format(monthStartUtc(month))}
              climbed={climbed}
              today={days.today}
              firstWeekday={firstWeekday}
              layout={layout}
              labelHeight={labelHeight}
            />
          ))}
        </View>
      ))}
    </View>
  );
}

/** Consistency: the days, the sessions, the year as twelve calendars, and the weeks climbed. */
export const RecapYearDaysPage = memo(function RecapYearDaysPage({
  page,
  format,
}: {
  page: YearPageOf<'yearDays'>;
  format: RecapFormat;
}) {
  const text = yearDaysPageText(page, format);
  const [slot, onLayout] = useStorySlot();
  return (
    <StoryPageLayout
      heading={
        <>
          <Text variant="title1" emphasized color={storyColors.label} accessibilityRole="header">
            {text.headline}
          </Text>
          <Text variant="title3" color={storyColors.secondaryLabel}>
            {text.sessions}
          </Text>
        </>
      }
      caption={
        <Text variant="title3" color={storyColors.label}>
          {text.weeks}
        </Text>
      }
    >
      <View style={storyPageStyles.slot} onLayout={onLayout}>
        {slot.width > 0 ? (
          <YearCalendar days={page.days} language={format.language} width={slot.width} height={slot.height} />
        ) : null}
      </View>
    </StoryPageLayout>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  climbed: { backgroundColor: storyColors.fill },
  rest: { borderWidth: 1, borderColor: storyColors.quiet },
  ahead: { backgroundColor: storyColors.quiet, transform: [{ scale: 0.4 }] },
});
