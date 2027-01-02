import { memo, useCallback, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { useIsFocused } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { SHARED_EVENTS } from '@boardsesh/analytics';
import { workoutMainBlocksText } from '@boardsesh/workout-summary';
import { Card } from '../Card';
import { Icon } from '../Icon';
import { NavigationChevron } from '../NavigationChevron';
import { InsetGroupedList, insetGroupedRowStyles } from '../InsetGroupedList';
import { PressableSurface } from '../PressableSurface';
import { Text } from '../Text';
import { SessionTimer } from '../session-screen/in-session/SessionTimer';
import { useScopedRouter as useRouter } from '../../lib/routing/scoped-navigation';
import { track } from '../../lib/analytics';
import { useIsAppBackgrounded } from '../../lib/app-visibility';
import { nowMs } from '../../lib/clock';
import { useLatestEndedWorkout, type EndedWorkoutRecord } from '../../lib/ended-workout-store';
import { useSessionSummary } from '../../lib/graphql/hooks';
import { getCachedDateTimeFormat } from '../../lib/intl-formatter-cache';
import { useStoredUserId } from '../../hooks/use-current-user-id';
import { useGradeFormat } from '../../hooks/use-grade-format';
import { hapticLight } from '../../lib/haptics';
import { useQueueSessionId } from '../../providers/queue-provider';
import { useTheme } from '../../providers/theme-provider';
import { spacing } from '../../theme/tokens';
import { HomeSectionFrame } from './HomeSectionFrame';
import { lastWorkoutSummary, localDaysAgo } from './last-workout';

const WEEKDAY: Intl.DateTimeFormatOptions = { weekday: 'long' };
const SHORT_DATE: Intl.DateTimeFormatOptions = { day: 'numeric', month: 'short' };

/**
 * "Session", off until the climber switches it on: the running session's timer
 * and Open session, or the last workout this phone ran (#7689). With neither it
 * draws nothing. Start a session is on Jump back in's Session tile, which always
 * shows, so it has no button here.
 *
 * The session id is local, so the card shows with no signal. The timer needs
 * the session's start time from the server and stays hidden until it loads.
 */
export const HomeSessionSection = memo(function HomeSessionSection() {
  const { t } = useTranslation('feed');
  const { t: tCommon } = useTranslation('common');
  const router = useRouter();
  const { systemColors } = useTheme();
  const { sessionId } = useQueueSessionId();
  // The Session tab's own query key, so the two share one cached answer.
  const summaryQuery = useSessionSummary(sessionId);
  const startedAt = summaryQuery.data?.startedAt ?? null;
  // The timer ticks only while Home is on screen.
  const isFocused = useIsFocused();
  const backgrounded = useIsAppBackgrounded();
  const timerTicking = isFocused && !backgrounded;

  const openRunningSession = useCallback(() => {
    hapticLight();
    track(SHARED_EVENTS.HomeSectionTapped, { section: 'session', target: 'open' });
    router.navigate('/(tabs)/record');
  }, [router]);

  const { userId } = useStoredUserId(true);
  const lastWorkout = useLatestEndedWorkout(userId);

  const recordIcon = useMemo(() => <Icon name="record" size={24} color={systemColors.accent} />, [systemColors.accent]);

  if (!sessionId && !lastWorkout) {
    return null;
  }

  return (
    <HomeSectionFrame title={tCommon('mobile.settings.homeSections.sections.session')} testID="home-section-session">
      {sessionId ? (
        <InsetGroupedList>
          <View style={insetGroupedRowStyles.row} accessible>
            <View style={insetGroupedRowStyles.leading}>{recordIcon}</View>
            <View style={insetGroupedRowStyles.text}>
              <Text variant="footnote" color={systemColors.secondaryLabel}>
                {t('mobile.home.sections.session.running')}
              </Text>
              {timerTicking ? <SessionTimer startedAt={startedAt} /> : null}
            </View>
          </View>
          <PressableSurface
            onPress={openRunningSession}
            feedback="opacity"
            rippleColor={systemColors.label as string}
            accessibilityRole="button"
            accessibilityLabel={t('mobile.home.sections.session.open')}
            style={insetGroupedRowStyles.row}
            testID="home-session-open"
          >
            <View style={insetGroupedRowStyles.leading}>
              <Icon name="play.circle" size={20} color={systemColors.secondaryLabel} />
            </View>
            <Text variant="body" color={systemColors.label} style={insetGroupedRowStyles.text}>
              {t('mobile.home.sections.session.open')}
            </Text>
            <NavigationChevron />
          </PressableSurface>
        </InsetGroupedList>
      ) : null}
      {!sessionId && lastWorkout ? <LastWorkoutCard recap={lastWorkout} /> : null}
    </HomeSectionFrame>
  );
});

/** No session running: the last workout this phone ran. */
const LastWorkoutCard = memo(function LastWorkoutCard({ recap }: { recap: EndedWorkoutRecord }) {
  const { t, i18n } = useTranslation('feed');
  const { t: tSession } = useTranslation('session');
  const { systemColors } = useTheme();
  const { formatGradeByDifficultyId } = useGradeFormat();
  const summary = useMemo(
    () => lastWorkoutSummary(recap, formatGradeByDifficultyId),
    [recap, formatGradeByDifficultyId],
  );

  const locale = i18n.language;
  const daysAgo = localDaysAgo(summary.endedAtMs, nowMs());
  const ended = new Date(summary.endedAtMs);
  const resolveWhenLabel = () => {
    if (daysAgo <= 0) {
      return t('mobile.home.sections.session.lastWorkoutToday');
    }
    if (daysAgo === 1) {
      return t('mobile.home.sections.session.lastWorkoutYesterday');
    }
    return t('mobile.home.sections.session.lastWorkoutOn', {
      day: getCachedDateTimeFormat(locale, daysAgo < 7 ? WEEKDAY : SHORT_DATE).format(ended),
    });
  };
  const whenLabel = resolveWhenLabel();
  const detail =
    [
      workoutMainBlocksText(summary.headline, tSession),
      summary.sends > 0 ? t('mobile.home.sections.session.lastWorkoutSends', { count: summary.sends }) : null,
    ]
      .filter((part): part is string => !!part)
      .join(' · ') || null;

  return (
    <Card>
      <View style={styles.lastWorkout} accessible testID="home-session-last-workout">
        <Text variant="footnote" color={systemColors.secondaryLabel}>
          {whenLabel}
        </Text>
        {detail ? (
          <Text variant="body" color={systemColors.label}>
            {detail}
          </Text>
        ) : null}
      </View>
    </Card>
  );
});

const styles = StyleSheet.create({
  lastWorkout: {
    gap: spacing[1],
  },
});
