import type { RecapPage } from '@boardsesh/profile-stats';
import { memo, useCallback, useState } from 'react';
import { StyleSheet, useWindowDimensions, View, type LayoutChangeEvent } from 'react-native';
import { useTypographyStyles, type TypographyScale } from '../../../hooks/use-typography-styles';
import { getCachedDateTimeFormat } from '../../../lib/intl-formatter-cache';
import { borderRadius, spacing } from '../../../theme/tokens';
import { Text } from '../../Text';
import { barShare } from '../bar-scale';
import { dayNumbersInMonth, firstWeekdayOfLanguage, monthWeeks, weekdayOrder } from '../calendar-grid';
import { recapColors } from './recap-palette';
import { sendsPageText, sessionsPageText, weeksPageText, type RecapFormat } from './recap-page-text';

type PageOf<Kind extends RecapPage['kind']> = Extract<RecapPage, { kind: Kind }>;

// The hero number is display type: scaled from the large title, and capped so it stays on screen.
export const HERO_FONT_SCALE_CAP = 1.3;
export const createRecapType = (scale: TypographyScale) => ({
  hero: {
    fontSize: (scale.largeTitle.fontSize ?? 34) * 2.6,
    lineHeight: (scale.largeTitle.fontSize ?? 34) * 2.8,
    fontWeight: '800' as const,
  },
});

/** The number, its noun and "over 9 days": the title page's and the closing page's lead. */
export function RecapSendsLead({ number, noun, caption }: { number: string; noun: string; caption: string }) {
  const type = useTypographyStyles(createRecapType);
  return (
    <View>
      <Text numeric color={recapColors.label} maxFontSizeMultiplier={HERO_FONT_SCALE_CAP} style={type.hero}>
        {number}
      </Text>
      <Text variant="title1" emphasized color={recapColors.label}>
        {noun}
      </Text>
      <Text variant="title3" color={recapColors.secondaryLabel} style={styles.caption}>
        {caption}
      </Text>
    </View>
  );
}

export const RecapTitlePage = memo(function RecapTitlePage({
  page,
  format,
}: {
  page: PageOf<'sends'>;
  format: RecapFormat;
}) {
  const text = sendsPageText(page, format);
  return (
    <View style={styles.page}>
      <Text variant="title3" emphasized color={recapColors.secondaryLabel} style={styles.eyebrow}>
        {text.eyebrow}
      </Text>
      <RecapSendsLead number={text.number} noun={text.noun} caption={text.caption} />
    </View>
  );
});

const CELL_GAP = spacing[2];
const CELL_MAX = 44;
// Day numbers sit inside fixed circles: they grow a little, then the circle would clip them.
const DAY_FONT_SCALE_CAP = 1.2;

/** "M", "T", "W": the narrow weekday names, from a known Sunday (7 January 2024). */
function narrowWeekday(weekday: number, language: string): string {
  return getCachedDateTimeFormat(language, { weekday: 'narrow', timeZone: 'UTC' }).format(
    new Date(Date.UTC(2024, 0, 7 + weekday)),
  );
}

/** The month as a calendar: a climbed day is a filled disc, any other an empty ring, so shape tells them apart. */
function MonthCalendar({ month, climbedDates, language }: { month: string; climbedDates: string[]; language: string }) {
  const [width, setWidth] = useState(0);
  const onLayout = useCallback((event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width), []);
  const [year, monthNumber] = month.split('-').map(Number);
  const firstWeekday = firstWeekdayOfLanguage(language);
  const climbed = new Set(dayNumbersInMonth(climbedDates, month));
  const cell = Math.min(CELL_MAX, Math.floor((width - CELL_GAP * 6) / 7));
  return (
    <View onLayout={onLayout} style={styles.calendar}>
      {cell > 0 ? (
        <>
          <View style={styles.calendarRow}>
            {weekdayOrder(firstWeekday).map((weekday) => (
              <Text
                key={weekday}
                variant="caption1"
                color={recapColors.tertiaryLabel}
                maxFontSizeMultiplier={DAY_FONT_SCALE_CAP}
                style={[styles.weekday, { width: cell }]}
              >
                {narrowWeekday(weekday, language)}
              </Text>
            ))}
          </View>
          {monthWeeks(year, monthNumber - 1, firstWeekday).map((week) => (
            <View key={week[0].key} style={styles.calendarRow}>
              {week.map(({ key, day }) => {
                const isClimbed = day !== null && climbed.has(day);
                const shape = { width: cell, height: cell, borderRadius: cell / 2 };
                if (day === null) {
                  return <View key={key} style={shape} />;
                }
                return (
                  <View key={key} style={[styles.day, shape, isClimbed ? styles.dayClimbed : styles.dayEmpty]}>
                    <Text
                      variant="caption1"
                      emphasized={isClimbed}
                      numeric
                      color={isClimbed ? recapColors.label : recapColors.tertiaryLabel}
                      maxFontSizeMultiplier={DAY_FONT_SCALE_CAP}
                    >
                      {day}
                    </Text>
                  </View>
                );
              })}
            </View>
          ))}
        </>
      ) : null}
    </View>
  );
}

export const RecapSessionsPage = memo(function RecapSessionsPage({
  page,
  format,
}: {
  page: PageOf<'sessions'>;
  format: RecapFormat;
}) {
  const text = sessionsPageText(page, format);
  return (
    <View style={styles.page}>
      <Text variant="title1" emphasized color={recapColors.label}>
        {text.headline}
      </Text>
      <Text variant="title3" color={recapColors.secondaryLabel} style={styles.caption}>
        {text.subline}
      </Text>
      <MonthCalendar month={page.month} climbedDates={page.climbedDates} language={format.language} />
    </View>
  );
});

const BAR_MAX = 168;
// At large text the labels take the room: the bars shrink before any word is cut.
const BAR_MAX_LARGE_TEXT = 104;
const LARGE_TEXT_SCALE = 1.3;
const BAR_MIN_SHARE = 0.05;
const BAR_WIDTH_MAX = 44;
// A month in progress has two or three weeks: they sit together on the left, not spread across the screen.
const WEEK_COLUMN_MAX = 64;

export const RecapWeeksPage = memo(function RecapWeeksPage({
  page,
  format,
}: {
  page: PageOf<'weeks'>;
  format: RecapFormat;
}) {
  const text = weeksPageText(page, format);
  const barMax = useWindowDimensions().fontScale >= LARGE_TEXT_SCALE ? BAR_MAX_LARGE_TEXT : BAR_MAX;
  const most = text.weeks.reduce((max, week) => Math.max(max, week.sends), 0);
  return (
    <View style={styles.page}>
      <Text variant="title1" emphasized color={recapColors.label} accessibilityRole="header">
        {text.eyebrow}
      </Text>
      <View style={styles.weeks}>
        {text.weeks.map((week) => {
          const share = barShare(week.sends, most, BAR_MIN_SHARE);
          const isBusiest = week.sends > 0 && week.sends === most;
          return (
            <View key={week.key} style={styles.week}>
              <Text variant="title3" emphasized numeric color={recapColors.label}>
                {week.sends}
              </Text>
              <View style={[styles.barSlot, { height: barMax }]}>
                <View
                  style={[
                    styles.bar,
                    share > 0
                      ? { height: share * barMax, backgroundColor: isBusiest ? recapColors.accent : recapColors.fill }
                      : styles.barEmpty,
                  ]}
                />
              </View>
              <Text variant="footnote" color={recapColors.secondaryLabel} style={styles.weekLabel}>
                {week.label}
              </Text>
            </View>
          );
        })}
      </View>
      {text.busiest ? (
        <Text variant="title3" color={recapColors.label} style={styles.busiest}>
          {text.busiest}
        </Text>
      ) : null}
    </View>
  );
});

const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', paddingHorizontal: spacing[5] },
  eyebrow: { marginBottom: spacing[2] },
  caption: { marginTop: spacing[1] },
  calendar: { marginTop: spacing[6], gap: CELL_GAP, alignSelf: 'stretch' },
  calendarRow: { flexDirection: 'row', gap: CELL_GAP },
  weekday: { textAlign: 'center' },
  day: { alignItems: 'center', justifyContent: 'center' },
  dayClimbed: { backgroundColor: recapColors.fill },
  dayEmpty: { borderWidth: 1.5, borderColor: recapColors.quiet },
  weeks: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing[3], marginTop: spacing[6] },
  week: { flex: 1, maxWidth: WEEK_COLUMN_MAX, alignItems: 'center', gap: spacing[1] },
  barSlot: { alignSelf: 'stretch', alignItems: 'center', justifyContent: 'flex-end' },
  bar: { width: '100%', maxWidth: BAR_WIDTH_MAX, borderRadius: borderRadius.md },
  barEmpty: { height: 3, backgroundColor: recapColors.quiet },
  weekLabel: { textAlign: 'center' },
  busiest: { marginTop: spacing[6] },
});
