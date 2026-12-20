import type { RecapMonthDays } from '@boardsesh/profile-stats';
import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getCachedDateTimeFormat } from '../../../lib/intl-formatter-cache';
import { Text } from '../../Text';
import { storyColors } from '../../story-player/story-palette';
import {
  dayNumbersInMonth,
  firstWeekdayOfLanguage,
  monthWeeks,
  todayNumberInMonth,
  weekdayOrder,
} from '../calendar-grid';

// The month as a calendar, as the share image draws it: a climbed day is a filled
// disc, a rest day an empty ring, and a day still to come has neither, so the
// shape says it and not only the colour. Sized from the room it is given.

const CELL_MAX = 44;
// Under this a day number no longer fits its disc: the calendar keeps the discs alone.
const NUMBERED_CELL_MIN = 24;
// Day numbers sit inside fixed discs: they grow a little, then the disc would clip them.
const DAY_FONT_SCALE_CAP = 1.2;
const WEEKDAY_ROW = 20;

/** "M", "T", "W": the narrow weekday names, from a known Sunday (7 January 2024). */
function narrowWeekday(weekday: number, language: string): string {
  return getCachedDateTimeFormat(language, { weekday: 'narrow', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2024, 0, 7 + weekday)),
  );
}

/** The side of one day's disc and the gap between discs, to fit `width` × `height`. */
export function recapCalendarCell(width: number, height: number, rows: number): { cell: number; gap: number } {
  const across = (width / (7 + 6 * 0.2)) | 0;
  const down = ((height - WEEKDAY_ROW) / (rows + rows * 0.2)) | 0;
  const cell = Math.max(0, Math.min(CELL_MAX, across, down));
  return { cell, gap: Math.max(2, Math.round(cell * 0.2)) };
}

/** The calendar's height at `width` when nothing limits it: the card reserves this much. */
export function recapCalendarHeight(days: RecapMonthDays, language: string, width: number): number {
  const [year, monthNumber] = days.month.split('-').map(Number);
  const rows = monthWeeks(year, monthNumber - 1, firstWeekdayOfLanguage(language)).length;
  const { cell, gap } = recapCalendarCell(width, Number.MAX_SAFE_INTEGER, rows);
  return WEEKDAY_ROW + rows * (cell + gap);
}

/**
 * Filled when climbed, a ring for a rest day. A day still to come shows its number alone, or a
 * faint dot once the discs are too small for numbers, so the month never looks cut short.
 */
function dayLook(climbed: boolean, ahead: boolean, numbered: boolean) {
  if (climbed) {
    return styles.climbed;
  }
  if (!ahead) {
    return styles.rest;
  }
  return numbered ? null : styles.aheadDot;
}

export type RecapMonthCalendarProps = {
  days: RecapMonthDays;
  language: string;
  /** The room it may take; it centres itself in it. */
  width: number;
  height: number;
};

export const RecapMonthCalendar = memo(function RecapMonthCalendar({
  days,
  language,
  width,
  height,
}: RecapMonthCalendarProps) {
  const [year, monthNumber] = days.month.split('-').map(Number);
  const firstWeekday = firstWeekdayOfLanguage(language);
  const weeks = monthWeeks(year, monthNumber - 1, firstWeekday);
  const climbed = new Set(dayNumbersInMonth(days.climbedDates, days.month));
  const today = todayNumberInMonth(days.today, days.month);
  const { cell, gap } = recapCalendarCell(width, height, weeks.length);
  if (cell <= 0) {
    return null;
  }
  const numbered = cell >= NUMBERED_CELL_MIN;
  return (
    <View style={{ gap }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={[styles.row, { gap, height: WEEKDAY_ROW }]}>
        {weekdayOrder(firstWeekday).map((weekday) => (
          <Text
            key={weekday}
            variant="caption2"
            emphasized
            color={storyColors.tertiaryLabel}
            maxFontSizeMultiplier={DAY_FONT_SCALE_CAP}
            style={[styles.weekday, { width: cell }]}
          >
            {narrowWeekday(weekday, language)}
          </Text>
        ))}
      </View>
      {weeks.map((week) => (
        <View key={week[0].key} style={[styles.row, { gap }]}>
          {week.map(({ key, day }) => {
            const shape = { width: cell, height: cell, borderRadius: cell / 2 };
            if (day === null) {
              return <View key={key} style={shape} />;
            }
            const isClimbed = climbed.has(day);
            const isAhead = today !== null && day > today;
            const dayStyle = dayLook(isClimbed, isAhead, numbered);
            return (
              <View key={key} style={[styles.day, shape, dayStyle]}>
                {numbered ? (
                  <Text
                    variant={cell >= 36 ? 'footnote' : 'caption2'}
                    emphasized={isClimbed}
                    numeric
                    color={isClimbed ? storyColors.onFill : storyColors.tertiaryLabel}
                    maxFontSizeMultiplier={DAY_FONT_SCALE_CAP}
                  >
                    {day}
                  </Text>
                ) : null}
              </View>
            );
          })}
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  row: { flexDirection: 'row' },
  weekday: { textAlign: 'center' },
  day: { alignItems: 'center', justifyContent: 'center' },
  climbed: { backgroundColor: storyColors.fill },
  rest: { borderWidth: 1.5, borderColor: storyColors.quiet },
  aheadDot: { backgroundColor: storyColors.quiet, transform: [{ scale: 0.4 }] },
});
