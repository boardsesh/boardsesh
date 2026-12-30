import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import type { WeekDay, WeekSummary } from '@boardsesh/profile-stats';
import type { ActivityTick } from '../../db/queries/get-activity-ticks-local';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { track } from '../../lib/analytics';
import { hapticLight } from '../../lib/haptics';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { openClimbInPlayDrawer } from '../../lib/open-climb-in-play-drawer';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { useDrawerHost } from '../../providers/drawer-host-provider';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { CHROME_LABEL_MAX_FONT_SCALE } from '../../theme/typography';
import { Card } from '../Card';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { PressableSurface } from '../PressableSurface';
import { SHELF_SECTION_GAP } from '../ShelfHeader';
import { Text } from '../Text';
import { localDateFromDayKey } from '../you/activity-heatmap-model';
import { useWeekSummary } from './use-week-summary';

const DOT_SIZE = 30;
const TODAY_RING = 2;
/** A run of one week is just this week; the words show from the second. */
const MIN_WEEKS_SHOWN = 2;
/** From here the weeks never fit beside the title, so they have a line of their own. */
const STACKED_FONT_SCALE = 1.35;
const NARROW_WEEKDAY: Intl.DateTimeFormatOptions = { weekday: 'narrow' };
const LONG_WEEKDAY: Intl.DateTimeFormatOptions = { weekday: 'long' };

/**
 * "This week" (#7690): seven day dots for the current week, sessions and sends,
 * the hardest send, how many weeks in a row, and one record line.
 *
 * Weekly on purpose, never daily: a rest day is part of climbing, so no day
 * reads as missed, nothing compares with last week, and nothing is negative.
 * Drawn from the ticks on this phone, so it is there on a cold start and with
 * no signal. Hidden while signed out or while a first sync is still filling
 * the logbook.
 */
export const HomeWeekSection = memo(function HomeWeekSection() {
  const summary = useWeekSummary(true);
  if (!summary) {
    return null;
  }
  return (
    <View style={styles.section} testID="home-section-week">
      <HomeWeekCard summary={summary} />
    </View>
  );
});

export const HomeWeekCard = memo(function HomeWeekCard({ summary }: { summary: WeekSummary<ActivityTick> }) {
  const router = useRouter();
  const { openPlayDrawer } = useDrawerHost();
  const { record } = summary;
  const openRecord = useCallback(() => {
    if (!record) {
      return;
    }
    const { climbUuid, boardType, layoutId, angle } = record.entry;
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'week', target: 'record' });
    openClimbInPlayDrawer({ kind: 'ref', climbUuid, boardType, layoutId, angle }, { openPlayDrawer, router });
  }, [record, openPlayDrawer, router]);
  return <HomeWeekCardView summary={summary} onOpenRecord={openRecord} />;
});

/** The week card's drawing, for Home and for stories, which have no play drawer to open. */
export const HomeWeekCardView = memo(function HomeWeekCardView({
  summary,
  onOpenRecord: openRecord,
}: {
  summary: WeekSummary<ActivityTick>;
  onOpenRecord: () => void;
}) {
  const { t } = useTranslation('feed');
  const { systemColors } = useTheme();
  const { formatGradeByDifficultyId } = useGradeFormat();
  const { record, hardestSend } = summary;
  const isStacked = useWindowDimensions().fontScale >= STACKED_FONT_SCALE;

  const title = (
    <Text variant="title2" emphasized accessibilityRole="header" color={systemColors.label}>
      {t('mobile.home.sections.week.title')}
    </Text>
  );
  // Quiet, and only a start line: dots would be a row of blanks.
  if (summary.isEmpty || summary.isDormant) {
    return (
      <Card>
        <View style={styles.empty}>
          {title}
          <Text variant="body" color={systemColors.secondaryLabel} testID="home-week-start">
            {t('mobile.home.sections.week.empty')}
          </Text>
        </View>
      </Card>
    );
  }

  const totals = [
    t('mobile.home.sections.week.sessions', { count: summary.sessions }),
    t('mobile.home.sections.week.sends', { count: summary.sends }),
  ].join(' · ');
  const hardestGrade =
    hardestSend?.difficulty != null ? formatGradeByDifficultyId(hardestSend.difficulty, hardestSend.boardType) : null;
  const recordGrade =
    record?.entry.difficulty != null
      ? formatGradeByDifficultyId(record.entry.difficulty, record.entry.boardType)
      : null;
  const resolveRecordHeadline = () => {
    if (record && recordGrade) {
      if (record.kind === 'firstGrade') {
        return t('mobile.home.sections.week.recordFirstGrade', {
          grade: recordGrade,
        });
      }
      return t('mobile.home.sections.week.recordHardestFlash', {
        grade: recordGrade,
      });
    }
    return null;
  };
  const recordHeadline = resolveRecordHeadline();
  const recordText =
    recordHeadline && record?.entry.climbName
      ? t('mobile.home.sections.week.recordClimb', { record: recordHeadline, climb: record.entry.climbName })
      : recordHeadline;

  const resolveHomeWeekCard = () => {
    if (recordText && record?.entry.climbName) {
      return (
        <PressableSurface
          onPress={openRecord}
          feedback="opacity"
          rippleColor={systemColors.label as string}
          accessibilityRole="button"
          accessibilityLabel={recordText}
          accessibilityHint={t('mobile.home.sections.week.openRecord', {
            climb: record.entry.climbName,
          })}
          style={styles.record}
          testID="home-week-record"
        >
          <Icon name="star.fill" size={16} color={systemColors.accent} />
          <Text variant="subheadline" color={systemColors.label} numberOfLines={2} style={styles.recordText}>
            {recordText}
          </Text>
          <NavigationChevron size={14} />
        </PressableSurface>
      );
    }
    if (recordText) {
      return (
        // The board's catalogue is not on this phone: name the record, with nothing to open.
        <View style={styles.record} testID="home-week-record-text">
          <Icon name="star.fill" size={16} color={systemColors.accent} />
          <Text variant="subheadline" color={systemColors.label} numberOfLines={2} style={styles.recordText}>
            {recordText}
          </Text>
        </View>
      );
    }
    return null;
  };
  return (
    <Card>
      <View style={isStacked ? styles.headlineStacked : styles.headline} testID="home-week-headline">
        {title}
        {summary.weeksRunning >= MIN_WEEKS_SHOWN ? (
          <Text variant="footnote" color={systemColors.secondaryLabel} testID="home-week-running">
            {t('mobile.home.sections.week.weeksRunning', { count: summary.weeksRunning })}
          </Text>
        ) : null}
      </View>
      <WeekDots days={summary.days} />
      <View style={styles.totals}>
        {/* A week with nothing logged yet reads as a start, never as "0 sessions". */}
        {summary.sessions > 0 ? (
          <Text variant="subheadline" emphasized color={systemColors.label} testID="home-week-totals">
            {totals}
          </Text>
        ) : (
          <Text variant="subheadline" color={systemColors.secondaryLabel} testID="home-week-start">
            {t('mobile.home.sections.week.empty')}
          </Text>
        )}
        {/* Wraps rather than truncates: a V-grade is never cut. */}
        {hardestGrade ? (
          <Text variant="subheadline" color={systemColors.secondaryLabel} testID="home-week-hardest">
            {t('mobile.home.sections.week.hardest', { grade: hardestGrade })}
          </Text>
        ) : null}
      </View>
      {resolveHomeWeekCard()}
    </Card>
  );
});

const WeekDots = memo(function WeekDots({ days }: { days: readonly WeekDay[] }) {
  const { t, i18n } = useTranslation('feed');
  const { brandColors, systemColors } = useTheme();
  const locale = i18n.language;
  const labels = useMemo(() => {
    const narrow = getCachedDateTimeFormat(locale, NARROW_WEEKDAY);
    const long = getCachedDateTimeFormat(locale, LONG_WEEKDAY);
    return days.map((day) => {
      const date = localDateFromDayKey(day.date);
      const name = long.format(date);
      return {
        letter: narrow.format(date),
        accessibilityLabel: day.active ? t('mobile.home.sections.week.dayClimbed', { day: name }) : name,
      };
    });
  }, [days, locale, t]);

  const resolveInk = ({ active, isToday }: WeekDay) => {
    if (active) {
      return brandColors.onAccent;
    }
    return isToday ? systemColors.label : systemColors.secondaryLabel;
  };
  return (
    <View style={styles.dots} testID="home-week-dots">
      {days.map((day, index) => (
        <View
          key={day.date}
          style={styles.day}
          accessible
          accessibilityLabel={labels[index].accessibilityLabel}
          testID={day.active ? 'home-week-day-active' : 'home-week-day'}
        >
          <View
            style={[
              styles.dot,
              { backgroundColor: day.active ? brandColors.accent : systemColors.tertiaryFill },
              day.isToday ? { borderWidth: TODAY_RING, borderColor: systemColors.label } : null,
              day.isFuture ? styles.future : null,
            ]}
          >
            <Text
              variant="caption1"
              emphasized
              color={resolveInk(day)}
              maxFontSizeMultiplier={CHROME_LABEL_MAX_FONT_SCALE}
            >
              {labels[index].letter}
            </Text>
          </View>
        </View>
      ))}
    </View>
  );
});

const styles = StyleSheet.create({
  section: { paddingHorizontal: spacing[4], paddingBottom: SHELF_SECTION_GAP },
  empty: { gap: spacing[2] },
  headline: {
    flexDirection: 'row',
    // Many weeks go under the title before they squeeze it.
    flexWrap: 'wrap',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: spacing[3],
    rowGap: spacing[1],
  },
  headlineStacked: {
    alignItems: 'flex-start',
    gap: spacing[1],
  },
  totals: {
    paddingTop: spacing[3],
    gap: spacing[1],
  },
  dots: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingTop: spacing[4],
  },
  day: {
    alignItems: 'center',
  },
  dot: {
    width: DOT_SIZE,
    height: DOT_SIZE,
    borderRadius: DOT_SIZE / 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  future: {
    opacity: 0.5,
  },
  record: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    marginTop: spacing[4],
    paddingTop: spacing[3],
  },
  recordText: {
    flex: 1,
    minWidth: 0,
  },
});
