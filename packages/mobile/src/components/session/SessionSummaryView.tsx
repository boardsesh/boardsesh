import { NudgeViewport, useNudgeViewport } from '../../lib/offline-nudges/nudge-viewport';
import { formatDurationMinutes } from '../../lib/format-duration-minutes';
import type { SessionSummary } from '@boardsesh/shared-schema';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Keyboard, Platform, ScrollView, StyleSheet, View, type ScrollViewInstance } from 'react-native';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTheme } from '../../providers/theme-provider';
import { springs, timing } from '../../theme/animations';
import { spacing } from '../../theme/tokens';
import { Avatar } from '../Avatar';
import { Card } from '../Card';
import { SectionHeader } from '../SectionHeader';
import { Separator } from '../Separator';
import { Text } from '../Text';
import { StackedBarChart } from '../you/YouCharts';
import { buildSessionGradeBars, gradeBadgeColor } from '../you/profile-chart-colors';
import { StatTile } from './session-stat-tile-views';
import { WorkoutSummarySection } from './workout/WorkoutSummarySection';
import { WorkoutSyncingNote } from './workout/WorkoutSyncingNote';
import type { SessionWorkoutView } from './workout/types';
import { workoutFeatured } from './workout/workout-summary-format';

type TFunc = (key: string, opts?: Record<string, unknown>) => string;

/** The modal's native header, which floats over the scroll surface on iOS. */
const IOS_MODAL_HEADER_HEIGHT = 64;

/** Count-based celebratory headline. Deterministic, no historical lookup. */
function heroHeadline(isParty: boolean, totalSends: number, t: TFunc): string {
  if (isParty) {
    return t('summary.heroCrewSession');
  }
  if (totalSends === 0) {
    return t('summary.heroLoggedWork');
  }
  if (totalSends >= 5) {
    return t('summary.heroCrushedIt');
  }
  return t('summary.heroNiceSession');
}

export type SessionSummaryViewProps = {
  onPresented?: () => void;
  formatGrade: (grade: string | null | undefined, boardName?: string | null) => string | null;
  sessionWhen: string;
  thumbnail?: ReactNode;
  gradeTile?: ReactNode;
  avatars?: ReactNode;
  offlineNudge?: ReactNode;
  /** The way to the videos filmed during this session. */
  videos?: ReactNode;
  integrationActions?: ReactNode;
  renderRecap?: (onEditorFocus: () => void) => ReactNode;
  summary: SessionSummary;
  /**
   * The workout this session was climbed to (#6903). With one, the hero reads
   * "Workout done", "Your workout" sits under it, the tiles drop Attempts and
   * the "Worth coming back to" card never shows. Without one, the recap is the
   * plain session summary.
   */
  workout?: SessionWorkoutView;
  /** Ticks from this phone the server doesn't have yet. */
  pendingTicks?: number;
  /** No connection to save those ticks over. */
  offline?: boolean;
  /** Opens this block's climbs on first draw (stories, screenshots). */
  initiallyExpandedStageId?: string;
};

/**
 * The loaded recap. Split from the route so the celebration animation hooks
 * mount fresh with a settled summary (no conditional hooks behind the
 * loading/error gates), and so stories can draw every state from props.
 * Mirrors the session-detail screen — hero, hardest-send card, the shared
 * stat tiles, and the same grade chart — so the post-session payoff feels like
 * the rest of the app.
 */
export function SessionSummaryView({
  summary,
  onPresented,
  formatGrade,
  sessionWhen,
  thumbnail,
  gradeTile,
  avatars,
  offlineNudge,
  videos,
  integrationActions,
  renderRecap,
  workout,
  pendingTicks = 0,
  offline = false,
  initiallyExpandedStageId,
}: SessionSummaryViewProps) {
  const { t } = useTranslation('session');
  const { systemColors } = useTheme();
  const insets = useSafeAreaInsets();
  const offlineViewport = useNudgeViewport();
  const offer = <NudgeViewport.Provider value={offlineViewport}>{offlineNudge}</NudgeViewport.Provider>;
  const scrollViewRef = useRef<ScrollViewInstance>(null);
  const recapTopRef = useRef(0);
  const recapHeadroom = Platform.OS === 'ios' ? insets.top + IOS_MODAL_HEADER_HEIGHT : spacing[4];
  const [keyboardHeight, setKeyboardHeight] = useState(0);

  // The recap itself, not the end of the scroll: an offer can sit below it, and
  // the end would push the editor off the top.
  const scrollToRecap = useCallback(() => {
    scrollViewRef.current?.scrollTo({ y: Math.max(0, recapTopRef.current - recapHeadroom), animated: true });
  }, [recapHeadroom]);

  // This screen is a modal route: on Android the dialog window ignores
  // adjustResize, so the keyboard overlays the recap editor's Save/Cancel row
  // and automaticallyAdjustKeyboardInsets is an iOS-only no-op. Track the
  // keyboard height ourselves (the listener pattern use-keyboard-height.ts
  // documents), pad the scroll content by it, and scroll the editor into view
  // on focus.
  useEffect(() => {
    if (Platform.OS !== 'android') {
      return undefined;
    }
    const onShow = Keyboard.addListener('keyboardDidShow', (event) => {
      setKeyboardHeight(event.endCoordinates?.height ?? 0);
      // Scroll after the padding from the state update has been laid out.
      setTimeout(scrollToRecap, 50);
    });
    const onHide = Keyboard.addListener('keyboardDidHide', () => setKeyboardHeight(0));
    return () => {
      onShow.remove();
      onHide.remove();
    };
  }, [scrollToRecap]);

  const handleRecapEditorFocus = useCallback(() => {
    setTimeout(scrollToRecap, 300);
  }, [scrollToRecap]);

  const participants = summary.participants;
  const isParty = participants.length > 1;
  const totalSends = summary.totalSends;
  const totalFlashes = summary.totalFlashes;
  const totalAttempts = summary.totalAttempts;
  const hasSends = totalSends > 0;

  const duration = formatDurationMinutes(summary.durationMinutes, t);
  const whenLine = [sessionWhen, duration].filter(Boolean).join(' · ');

  const isWorkout = workout !== undefined;
  // While this phone still holds ticks, the server's tiles would read short (or
  // zero): the syncing note stands in for them until the ticks land.
  const isSaving = isWorkout && pendingTicks > 0;
  const headline = isWorkout ? t('mobile.workoutRunner.done') : heroHeadline(isParty, totalSends, t);
  const resolveFeatured = () => {
    if (isWorkout) {
      return workoutFeatured(summary, workout, t);
    }
    if (hasSends) {
      return {
        value: totalSends,
        label: t('summary.featuredSendsLabel', {
          count: totalSends,
        }),
      };
    }
    return {
      value: totalAttempts,
      label: t('summary.featuredAttemptsLabel', {
        count: totalAttempts,
      }),
    };
  };
  const featured = resolveFeatured();

  const hardest = summary.hardestClimb ?? null;
  // Resolve sizeId/setIds (and boardName) from boardType + layoutId, the same
  // way the session-detail rows do. Null → no thumbnail (legacy climb / board
  // the bundled-asset path can't render), so the card falls back to grade-only.
  const gradeBars = useMemo(
    () => buildSessionGradeBars(summary.gradeDistribution, formatGrade),
    [summary.gradeDistribution, formatGrade],
  );

  // Celebration: the featured number springs in and the tiles rise in just
  // after. Reanimated only — no confetti dependency. No haptic on mount: the
  // screen appearing is not the climber's action (HIG "Playing haptics").
  const heroScale = useSharedValue(0.85);
  const heroOpacity = useSharedValue(0);
  const tilesOpacity = useSharedValue(0);
  const tilesTranslate = useSharedValue(12);

  useEffect(() => {
    heroOpacity.value = withTiming(1, { duration: timing.normal });
    heroScale.value = withSpring(1, springs.bouncy);
    tilesOpacity.value = withDelay(timing.fast, withTiming(1, { duration: timing.normal }));
    tilesTranslate.value = withDelay(
      timing.fast,
      withSpring(0, springs.gentle, (finished) => {
        if (finished && onPresented) {
          runOnJS(onPresented)();
        }
      }),
    );
  }, [heroOpacity, heroScale, tilesOpacity, tilesTranslate, onPresented]);

  const heroAnimStyle = useAnimatedStyle(() => ({
    opacity: heroOpacity.value,
    transform: [{ scale: heroScale.value }],
  }));
  const tilesAnimStyle = useAnimatedStyle(() => ({
    opacity: tilesOpacity.value,
    transform: [{ translateY: tilesTranslate.value }],
  }));

  // Stat tiles — Sends · Flashes · Attempts · Hardest, as on the detail card. A
  // workout's own rows already say its attempts, so its tiles leave them out.
  const tiles = (
    <Animated.View style={[styles.tiles, tilesAnimStyle]}>
      <StatTile value={totalSends} label={t('summary.sends')} icon="tick" />
      <StatTile value={totalFlashes} label={t('summary.flashes')} icon="flash" />
      {isWorkout ? null : <StatTile value={totalAttempts} label={t('summary.attempts')} icon="circle" />}
      {gradeTile}
    </Animated.View>
  );

  const renderSessionAchievement = () => {
    if (hardest) {
      return (
        <Card>
          <View style={styles.hardestRow}>
            {thumbnail}
            <View style={styles.hardestInfo}>
              <Text variant="caption1" color={systemColors.secondaryLabel}>
                {t('summary.hardestSendTitle')}
              </Text>
              <Text variant="title2" color={gradeBadgeColor(hardest.grade)} style={styles.hardestGrade}>
                {formatGrade(hardest.grade, hardest.boardType) ?? hardest.grade}
              </Text>
              <Text variant="body" numberOfLines={1}>
                {hardest.climbName}
              </Text>
            </View>
          </View>
        </Card>
      );
    }
    if (!hasSends) {
      return (
        <Card style={styles.effortCard}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('summary.effortTitle')}
          </Text>
          <Text variant="body">{t('summary.effortBody')}</Text>
        </Card>
      );
    }
    return null;
  };
  return (
    <ScrollView
      ref={scrollViewRef}
      onScroll={offlineViewport.onScroll}
      style={styles.container}
      contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing[6] + keyboardHeight }]}
      // The modal's native header floats over the scroll surface on iOS.
      contentInsetAdjustmentBehavior="automatic"
      // Keep the inline recap editor visible above the keyboard on iOS (no-op on
      // Android). The recap card lives near the bottom of a scroll surface.
      automaticallyAdjustKeyboardInsets
      // Let the recap editor's Save/Cancel receive their first tap while the
      // keyboard is open instead of only dismissing it.
      keyboardShouldPersistTaps="handled"
    >
      {/* Hero — the payoff moment */}
      <View style={styles.hero}>
        {whenLine ? (
          <Text variant="footnote" color={systemColors.secondaryLabel}>
            {whenLine}
          </Text>
        ) : null}
        {isParty ? avatars : null}
        <Text variant="title1" style={styles.headline}>
          {headline}
        </Text>
        <Animated.View style={[styles.featured, heroAnimStyle]}>
          <Text variant="largeTitle" style={styles.featuredValue}>
            {featured.value}
          </Text>
          <Text variant="subheadline" color={systemColors.secondaryLabel}>
            {featured.label}
          </Text>
        </Animated.View>
      </View>

      {isWorkout ? (
        <>
          {isSaving ? <WorkoutSyncingNote pendingTicks={pendingTicks} offline={offline} /> : null}
          <WorkoutSummarySection workout={workout} initiallyExpandedStageId={initiallyExpandedStageId} />
          {isSaving ? null : tiles}
          {videos}
        </>
      ) : (
        <>
          {/* Hardest send — a real achievement card with a board thumbnail */}
          {renderSessionAchievement()}

          {tiles}
          {videos}
        </>
      )}

      {/* Grade distribution — the canonical chart used on the session-detail screen */}
      {gradeBars ? (
        <View style={styles.section}>
          <SectionHeader title={t('summary.gradeDistribution')} />
          <Card>
            <StackedBarChart bars={gradeBars} colorBy="grade" gradeAxis fitYAxisToData />
          </Card>
        </View>
      ) : null}

      {/* Crew — only meaningful with more than one climber */}
      {isParty ? (
        <View style={styles.section}>
          <SectionHeader title={t('summary.crew')} />
          {participants.map((participant, index) => (
            <View key={participant.userId}>
              <View style={styles.participantRow}>
                <Avatar uri={participant.avatarUrl} name={participant.displayName} size={36} />
                <View style={styles.participantInfo}>
                  <Text variant="body" numberOfLines={1}>
                    {participant.displayName ?? t('detail.climberFallback')}
                  </Text>
                  <Text variant="caption1" color={systemColors.secondaryLabel}>
                    {t('summary.crewStatLine', {
                      sends: participant.sends,
                      flashes: participant.flashes,
                      attempts: participant.attempts,
                    })}
                  </Text>
                </View>
              </View>
              {index < participants.length - 1 ? <Separator /> : null}
            </View>
          ))}
        </View>
      ) : null}

      {/* Goal */}
      {summary.goal ? (
        <Card style={styles.goalCard}>
          <Text variant="caption1" color={systemColors.secondaryLabel}>
            {t('summary.goal')}
          </Text>
          <Text variant="body">{summary.goal}</Text>
        </Card>
      ) : null}

      {/* Recap — the ender is the session creator, so the notes are editable here. */}
      {renderRecap ? (
        <View
          onLayout={(event) => {
            recapTopRef.current = event.nativeEvent.layout.y;
          }}
        >
          {renderRecap(handleRecapEditorFocus)}
        </View>
      ) : null}

      {/* The one offer (offline download or Strava) waits until the session has had its say. */}
      {offer}
      <View style={styles.integrationActions}>{integrationActions}</View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
  },
  content: {
    padding: spacing[4],
    gap: spacing[5],
  },
  hero: {
    alignItems: 'center',
    gap: spacing[2],
  },
  headline: {
    textAlign: 'center',
  },
  featured: {
    alignItems: 'center',
    marginTop: spacing[1],
  },
  featuredValue: {
    fontWeight: '700',
  },
  offlineNudge: {
    marginBottom: spacing[4],
  },
  hardestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
  },
  hardestInfo: {
    flex: 1,
    gap: spacing[1],
  },
  hardestGrade: {
    fontWeight: '700',
  },
  effortCard: {
    gap: spacing[1],
  },
  section: {
    gap: spacing[2],
  },
  tiles: {
    flexDirection: 'row',
    gap: spacing[2],
  },
  participantRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[3],
    paddingVertical: spacing[2],
  },
  participantInfo: {
    flex: 1,
    gap: 2,
  },
  goalCard: {
    gap: spacing[1],
  },
  integrationActions: {
    gap: spacing[3],
  },
});
